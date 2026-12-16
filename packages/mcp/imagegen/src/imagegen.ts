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

const DEFAULT_MODEL = "gpt-image-2.6-flare";
const IMAGE_MODELS = [DEFAULT_MODEL, "gpt-image-2.6-sunburst"];
const ARK_MODEL = "doubao-seedream-5-5-261028";
const QUALITY = ["auto", "low", "medium", "high", "xhigh", "max"];
const OPENAI = "openai_imagegen";
const ARK = "volcengine_imagegen";
type Provider = "openai" | "volcengine";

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
    model: { type: "string", enum: IMAGE_MODELS, description: "Default Flare; use gpt-image-2.6-sunburst when requested." },
    quality: { type: "string", enum: QUALITY, description: "Rendering quality; defaults to auto." },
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
  const model = input.model === undefined ? (openai ? DEFAULT_MODEL : ARK_MODEL) : input.model;
  if (typeof model !== "string" || (openai && !IMAGE_MODELS.includes(model))) {
    throw new ToolExecutionError("invalid_argument", `OpenAI image model must be one of: ${IMAGE_MODELS.join(", ")}`);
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
  if (quality !== undefined && (typeof quality !== "string" || !QUALITY.includes(quality))) throw new ToolExecutionError("invalid_argument", "Invalid OpenAI quality");
  if (transparent !== undefined && typeof transparent !== "boolean") throw new ToolExecutionError("invalid_argument", "transparent_background must be a boolean");
  return { model, filename, references: refs ?? [], fields: { model, prompt: input.prompt.trim(), output_format: "png",
    ...(size === undefined ? {} : { size }), ...(quality === undefined ? {} : { quality }),
    ...(transparent === undefined ? {} : { background: transparent ? "transparent" : "opaque" }),
  } };
}

async function imageRequest(provider: Provider, fields: Record<string, string>, references: string[], workspaceRoot: string, signal: AbortSignal) {
  const openai = provider === "openai";
  const limit = openai ? 50 : 30;
  const maxBytes = limit * 1024 * 1024;
  const sources: string[] = [];
  const form = openai && references.length ? new FormData() : undefined;
  if (form) {
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
  }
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
    const blob = file.slice(0, info.size, mime);
    if (form) form.append("image[]", blob, basename(path));
    else sources.push(`data:${mime};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`);
  }
  if (openai) {
    return { url: `https://api.openai.com/v1/images/${form ? "edits" : "generations"}`, body: form ?? JSON.stringify(fields) };
  }
  return { url: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
    body: JSON.stringify({ ...fields, response_format: "b64_json", watermark: false, ...(sources.length ? { image: sources } : {}) }) };
}

async function readGeneratedPng(response: Response, provider: Provider, key: string, signal: AbortSignal) {
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-tt-logid");
  const details = { http_status: response.status, request_id: requestId };
  const failure = (detail: string) => new ToolExecutionError("external_api_error",
    `${provider} Images HTTP ${response.status}${requestId ? ` (request ${requestId})` : ""}: ${safeProviderErrorText(detail, [key])}`, details);
  signal.throwIfAborted();
  if (!response.ok) throw failure(await response.text() || response.statusText);
  try {
    const payload = await response.json() as { model?: unknown; data?: { b64_json?: string; error?: unknown }[]; error?: unknown } | null;
    if (payload?.error) throw failure(JSON.stringify(payload.error));
    if (payload?.data?.[0]?.error) throw failure(JSON.stringify(payload.data[0].error));
    const encoded = payload?.data?.[0]?.b64_json;
    if (typeof encoded !== "string" || !encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) {
      throw failure("Response contains no valid data[0].b64_json");
    }
    const png = Buffer.from(encoded, "base64");
    if (detectReadImageMime(png) !== "image/png") throw failure("Response contains non-PNG data");
    // Decode before publication. The delivered bytes are the full original, including alpha.
    await new Bun.Image(png).resize(1, 1).png().bytes();
    return { png, model: typeof payload?.model === "string" ? payload.model.trim() : "" };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ToolExecutionError) throw error;
    throw failure(providerErrorText(error));
  }
}

export function createImageService(executionPaths: ExecutionPaths, getApiKey: (provider: Provider, model: string, signal: AbortSignal) => string | Promise<string>,
  send: typeof harnessFetch = harnessFetch) {
  return async (name: string, input: JsonObject, policy: ExecutionPolicy, signal: AbortSignal) => {
    const { model, filename, fields, references } = parseInput(name, input);
    const provider = name === OPENAI ? "openai" : "volcengine";
    signal.throwIfAborted();
    const temporary = join(executionPaths.artifactRoot(policy), "images", `${randomUUID()}.part`);
    const checked = inspectFileWriteTarget(policy, temporary, true, executionPaths);
    const key = await getApiKey(provider, model, signal);
    signal.throwIfAborted();
    if (!key) throw new ToolExecutionError("failed_precondition",
      `请先在「设置 → 模型设置 → 本地模型密钥」保存个人 ${provider === "openai" ? "OpenAI" : "火山方舟"} API Key。`);
    const { url, body } = await imageRequest(provider, fields, references, policy.workspaceRoot, signal);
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
    const result = await readGeneratedPng(response, provider, key, signal);
    signal.throwIfAborted();
    const path = await saveMediaFile(() => recheckFileWriteTarget(policy, temporary, checked, executionPaths).path,
      filename, "png", signal, file => file.writeFile(result.png, { signal }));
    return { model: result.model || model, path };
  };
}
