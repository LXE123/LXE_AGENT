import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { JsonObject } from "@lxe/protocol";
import { harnessFetch } from "@lxe/runtime/network/fetch";
import type { ExecutionPaths } from "@lxe/runtime/permissions/execution-paths";
import { inspectFileWriteTarget, recheckFileWriteTarget } from "@lxe/runtime/permissions/file-write-policy";
import type { ExecutionPolicy } from "@lxe/runtime/permissions/policy";
import { detectReadImageMime } from "@lxe/runtime/providers/model-image";
import { providerErrorText, safeProviderErrorText } from "@lxe/runtime/providers/provider-error-details";
import { CodingPathPolicy } from "@lxe/runtime/tooling/coding/path-policy";
import { ToolExecutionError } from "@lxe/runtime/tooling/registry";
import { saveMediaFile } from "../../shared/media-output";
import { OPENAI_DEFAULT, OPENAI_MODELS, OPENAI_QUALITY, openAIRequest, parseOpenAIResponse } from "./openai";
import type { Reference } from "./provider";
import { ARK_MODEL, arkRequest, parseArkResponse } from "./volcengine";

const OPENAI = "openai_imagegen";
const ARK = "volcengine_imagegen";
type ProviderUsage = ReturnType<typeof parseOpenAIResponse | typeof parseArkResponse>["usage"];
type ImageCredentials = { apiKey: string; credential_source: "personal" | "company" };
export type ImageUsage = ProviderUsage & Pick<ImageCredentials, "credential_source">;
type Provider = ImageUsage["provider"];

function imageTool(name: string, description: string, maxReferences: number, properties: JsonObject) {
  return {
    name, description,
    inputSchema: {
      type: "object" as const, required: ["prompt"], additionalProperties: false,
      properties: {
        prompt: { type: "string", description: "Describe the image or the edits and details to preserve." },
        filename: { type: "string", description: "Short local output name in the user's language. Omit directories and the .png extension." },
        referenced_image_paths: { type: "array", minItems: 1, maxItems: maxReferences, items: { type: "string" },
          description: "For edits, provide ordered local reference paths, including prior results. Omit for text-only generation." },
        transparent_background: { type: "boolean", description: "True for transparent PNG, false for opaque. Omit for automatic selection." },
        ...properties,
      },
    },
    outputSchema: { type: "object" as const, properties: { model: { type: "string" }, path: { type: "string" } }, required: ["model", "path"] },
  };
}
export const imageTools = [
  imageTool(OPENAI, "Generate or edit a PNG using OpenAI GPT Image 2.6 Flare or Sunburst.", 16, {
    model: { type: "string", enum: OPENAI_MODELS, description: "Default Flare; use gpt-image-2.6-sunburst when requested." },
    quality: { type: "string", enum: OPENAI_QUALITY, description: "Rendering quality; defaults to auto." },
    size: { type: "string", description: "auto or WIDTHxHEIGHT, e.g. 1536x1024." },
  }),
  imageTool(ARK, "Generate or edit a PNG using Volcengine Ark Doubao Seedream 5.5.", 10, {
    size: { type: "string", description: "1K, 1.5K, 2K (default), or WIDTHxHEIGHT." },
  }),
];

function parseInput(name: string, input: JsonObject) {
  const tool = imageTools.find(tool => tool.name === name);
  if (!tool) throw new ToolExecutionError("invalid_argument", `Unknown image tool: ${name}`);
  for (const field of Object.keys(input)) {
    if (!Object.hasOwn(tool.inputSchema.properties, field)) throw new ToolExecutionError("invalid_argument", `Unknown ${name} argument: ${field}`);
  }
  if (typeof input.prompt !== "string" || !input.prompt.trim()) throw new ToolExecutionError("invalid_argument", "Expected a non-empty prompt");
  const { filename } = input;
  if (filename !== undefined && typeof filename !== "string") throw new ToolExecutionError("invalid_argument", "filename must be a string");
  const openai = name === OPENAI;
  const model = input.model === undefined ? (openai ? OPENAI_DEFAULT : ARK_MODEL) : input.model;
  if (typeof model !== "string" || (openai && !OPENAI_MODELS.includes(model))) {
    throw new ToolExecutionError("invalid_argument", `OpenAI image model must be one of: ${OPENAI_MODELS.join(", ")}`);
  }
  const refs = input.referenced_image_paths;
  const max = tool.inputSchema.properties.referenced_image_paths.maxItems;
  if (refs !== undefined && (!Array.isArray(refs) || !refs.length || refs.length > max
    || !refs.every((path): path is string => typeof path === "string" && !!path.trim()))) {
    throw new ToolExecutionError("invalid_argument", `referenced_image_paths must contain 1 to ${max} file paths`);
  }
  const { size, quality, transparent_background: transparent } = input;
  const presets = openai ? ["auto"] : ["1K", "1.5K", "2K"];
  if (size !== undefined && (typeof size !== "string" || (!presets.includes(size) && !/^[1-9]\d*x[1-9]\d*$/u.test(size)))) {
    throw new ToolExecutionError("invalid_argument", `size must be WIDTHxHEIGHT or ${presets.join(", ")}`);
  }
  if (quality !== undefined && (typeof quality !== "string" || !OPENAI_QUALITY.includes(quality))) throw new ToolExecutionError("invalid_argument", "Invalid OpenAI quality");
  if (transparent !== undefined && typeof transparent !== "boolean") throw new ToolExecutionError("invalid_argument", "transparent_background must be a boolean");
  return { model, filename, references: refs ?? [], fields: { model, prompt: input.prompt.trim(), output_format: "png",
    ...(size === undefined ? {} : { size }), ...(quality === undefined ? {} : { quality }),
    ...(transparent === undefined ? {} : { background: transparent ? "transparent" : "opaque" }),
  } };
}

async function readReferences(provider: Provider, references: string[], workspaceRoot: string, signal: AbortSignal) {
  const openai = provider === "openai";
  const limit = openai ? 50 : 30;
  const maxBytes = limit * 1024 * 1024;
  const sources: Reference[] = [];
  const paths = new CodingPathPolicy();
  for (const reference of references) {
    signal.throwIfAborted();
    const { path } = paths.resolveReadable({ directory: workspaceRoot, worktree: workspaceRoot }, reference);
    const info = await stat(path);
    if (!info.isFile() || (openai ? info.size >= maxBytes : info.size > maxBytes)) {
      throw new ToolExecutionError("invalid_argument", `Invalid image file or size for ${provider} (${limit} MiB limit): ${path}`);
    }
    const file = Bun.file(path);
    const mime = detectReadImageMime(await file.slice(0, 12).bytes());
    if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") {
      throw new ToolExecutionError("invalid_argument", `Expected PNG, JPEG or WebP image content: ${path}`);
    }
    sources.push({ blob: file.slice(0, info.size, mime), name: basename(path) });
  }
  return sources;
}

type ImageCall = {
  provider: Provider;
  model: string;
  references: number;
  reportUsage: (usage: ProviderUsage) => void;
};

function errorDetails(value: unknown) {
  const privateFields = new Set(["usage", "svg_usage", "b64_json", "encrypted_edit_state"]);
  return JSON.stringify(value, (field, entry) => privateFields.has(field) ? undefined : entry);
}

async function readGeneratedPng(response: Response, key: string, signal: AbortSignal, call: ImageCall) {
  const { provider, model, references, reportUsage } = call;
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-tt-logid");
  const details = { http_status: response.status, request_id: requestId };
  const failure = (detail: string) => new ToolExecutionError("external_api_error",
    `${provider} Images HTTP ${response.status}${requestId ? ` (request ${requestId})` : ""}: ${safeProviderErrorText(detail, [key])}`, details);
  signal.throwIfAborted();
  try {
    const errorBody = response.ok ? undefined : await response.text();
    let raw: unknown;
    if (errorBody !== undefined) {
      try { raw = JSON.parse(errorBody); } catch { throw failure(errorBody || response.statusText); }
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw failure(errorBody);
    } else {
      raw = await response.json();
    }
    const parse = provider === "openai" ? parseOpenAIResponse : parseArkResponse;
    const { response: payload, images, usage, hasReportedUsage } = parse(raw, model, references);
    // A provider may have charged for the request even if local PNG delivery fails.
    if (hasReportedUsage) reportUsage(usage);
    if (payload.error) throw failure(errorDetails(payload.error));
    const encoded = images.find(image => image.b64_json)?.b64_json;
    if (!response.ok || !encoded) {
      const errors = payload.data.flatMap(item => item.error ? [item.error] : []);
      if (errors.length) throw failure(errorDetails(errors));
      if (!response.ok) throw failure(errorDetails(raw));
      throw failure("Response contains no valid data[].b64_json");
    }
    const png = Buffer.from(encoded, "base64");
    if (detectReadImageMime(png) !== "image/png") throw failure("Response contains non-PNG data");
    // Decode before publication. The delivered bytes are the full original, including alpha.
    await new Bun.Image(png).resize(1, 1).png().bytes();
    if (!hasReportedUsage) reportUsage(usage);
    return { png, model: usage.model };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ToolExecutionError) throw error;
    throw failure(providerErrorText(error));
  }
}

export function createImageService(executionPaths: ExecutionPaths,
  resolveCredentials: (provider: Provider, model: string, signal: AbortSignal) => ImageCredentials | Promise<ImageCredentials>,
  send: typeof harnessFetch = harnessFetch) {
  return async (name: string, input: JsonObject, policy: ExecutionPolicy, signal: AbortSignal, reportUsage?: (usage: ImageUsage) => void) => {
    const { model, filename, fields, references } = parseInput(name, input);
    const provider = name === OPENAI ? "openai" : "volcengine";
    signal.throwIfAborted();
    const temporary = join(executionPaths.artifactRoot(policy), "images", `${randomUUID()}.part`);
    const checked = inspectFileWriteTarget(policy, temporary, true, executionPaths);
    const { apiKey: key, credential_source } = await resolveCredentials(provider, model, signal);
    signal.throwIfAborted();
    if (!key) throw new ToolExecutionError("failed_precondition",
      `请先在「设置 → 模型与额度」保存个人 ${provider === "openai" ? "OpenAI" : "火山方舟"} API Key。`);
    const sources = await readReferences(provider, references, policy.workspaceRoot, signal);
    const { url, body } = provider === "openai" ? openAIRequest(fields, sources) : await arkRequest(fields, sources, signal);
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await send(url, {
        method: "POST", redirect: "error", signal, body,
        headers: { Authorization: `Bearer ${key}`, ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}) },
      });
    } catch (error) {
      signal.throwIfAborted();
      throw new ToolExecutionError("external_api_error", safeProviderErrorText(providerErrorText(error), [key]));
    }
    const result = await readGeneratedPng(response, key, signal, {
      provider, model, references: sources.length,
      reportUsage: usage => reportUsage?.({ ...usage, credential_source }),
    });
    signal.throwIfAborted();
    const path = await saveMediaFile(() => recheckFileWriteTarget(policy, temporary, checked, executionPaths).path,
      filename, "png", signal, file => file.writeFile(result.png, { signal }));
    return { model: result.model, path };
  };
}
