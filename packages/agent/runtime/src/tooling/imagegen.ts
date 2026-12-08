import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { JsonObject, WorkspaceContext } from "@lxe/protocol";
import { harnessFetch } from "../network/fetch";
import type { ExecutionPaths } from "../permissions/execution-paths";
import { inspectFileWriteTarget, recheckFileWriteTarget } from "../permissions/file-write-policy";
import { detectReadImageMime } from "../providers/model-image";
import { providerErrorText, safeProviderErrorText } from "../providers/provider-error-details";
import { CodingPathPolicy } from "./coding/path-policy";
import { ToolExecutionError, type ToolDefinition } from "./registry";

const DEFAULT_MODEL = "gpt-image-2.6-flare";
const IMAGE_MODELS = [DEFAULT_MODEL, "gpt-image-2.6-sunburst"];
const IMAGE_API = "https://api.openai.com/v1/images";
const MAX_REFERENCES = 16;
const sizePattern = /^(?:auto|[1-9]\d*x[1-9]\d*)$/u;
const inputProperties = {
  prompt: { type: "string", description: "Describe the desired image or edits and the details to preserve." },
  model: { type: "string", enum: IMAGE_MODELS,
    description: "Use gpt-image-2.6-sunburst when the user asks for Sunburst. Defaults to gpt-image-2.6-flare (Flare)." },
  referenced_image_paths: { type: "array", items: { type: "string" }, minItems: 1, maxItems: MAX_REFERENCES,
    description: "For edits and references, list the source images in prompt order. Omit for text-only generation." },
  size: { type: "string", description: "Optional output size, e.g. 1024x1024, 1536x1024 or auto." },
  transparent_background: { type: "boolean", description: "Request transparency (true) or an opaque background (false). Omit for automatic selection." },
};

function parseInput(input: JsonObject) {
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(inputProperties, name)) throw new ToolExecutionError("invalid_argument", `Unknown imagegen argument: ${name}`);
  }
  if (typeof input.prompt !== "string" || !input.prompt.trim()) {
    throw new ToolExecutionError("invalid_argument", "imagegen requires a non-empty prompt");
  }
  const { model = DEFAULT_MODEL } = input;
  if (typeof model !== "string" || !IMAGE_MODELS.includes(model)) {
    throw new ToolExecutionError("invalid_argument", `imagegen model must be one of: ${IMAGE_MODELS.join(", ")}`);
  }
  const refs = input.referenced_image_paths;
  if (refs !== undefined && (!Array.isArray(refs) || refs.length === 0 || refs.length > MAX_REFERENCES
    || !refs.every((path): path is string => typeof path === "string" && !!path.trim()))) {
    throw new ToolExecutionError("invalid_argument", `referenced_image_paths must contain 1 to ${MAX_REFERENCES} file paths`);
  }
  if (input.size !== undefined && (typeof input.size !== "string" || !sizePattern.test(input.size))) {
    throw new ToolExecutionError("invalid_argument", "size must be auto or WIDTHxHEIGHT");
  }
  if (input.transparent_background !== undefined && typeof input.transparent_background !== "boolean") {
    throw new ToolExecutionError("invalid_argument", "transparent_background must be a boolean");
  }
  return {
    references: refs ?? [],
    fields: {
      model, prompt: input.prompt.trim(), output_format: "png",
      ...(input.size === undefined ? {} : { size: input.size }),
      ...(input.transparent_background === undefined ? {} : { background: input.transparent_background ? "transparent" : "opaque" }),
    },
  };
}

async function editForm(fields: Record<string, string>, references: string[], paths: CodingPathPolicy,
  workspace: WorkspaceContext, signal: AbortSignal): Promise<FormData> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  for (const reference of references) {
    signal.throwIfAborted();
    const { path } = paths.resolveReadable(workspace, reference);
    const info = await stat(path);
    if (!info.isFile() || info.size >= 50 * 1024 * 1024) {
      throw new ToolExecutionError("invalid_argument", `Expected a regular image file under 50 MiB: ${path}`);
    }
    const file = Bun.file(path);
    const mime = detectReadImageMime(await file.slice(0, 12).bytes());
    if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") {
      throw new ToolExecutionError("invalid_argument", `Expected PNG, JPEG or WebP image content: ${path}`);
    }
    form.append("image[]", file.slice(0, info.size, mime), basename(path));
  }
  return form;
}

async function readGeneratedPng(response: Response, key: string, signal: AbortSignal): Promise<Buffer> {
  const requestId = response.headers.get("x-request-id");
  const details = { http_status: response.status, request_id: requestId };
  const failure = (detail: string) => new ToolExecutionError("external_api_error",
    `OpenAI Images HTTP ${response.status}${requestId ? ` (request ${requestId})` : ""}: ${safeProviderErrorText(detail, [key])}`, details);
  signal.throwIfAborted();
  if (!response.ok) throw failure(await response.text() || response.statusText);
  try {
    const payload = await response.json() as { data?: { b64_json?: string }[]; error?: unknown } | null;
    if (payload?.error) throw failure(JSON.stringify(payload.error));
    const encoded = payload?.data?.[0]?.b64_json;
    if (typeof encoded !== "string" || !encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) {
      throw failure("Response contains no valid data[0].b64_json");
    }
    const png = Buffer.from(encoded, "base64");
    if (detectReadImageMime(png) !== "image/png") throw failure("Response contains non-PNG data");
    // Decode before publication. The delivered bytes are the full original, including alpha.
    await new Bun.Image(png).resize(1, 1).png().bytes();
    return png;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ToolExecutionError) throw error;
    throw failure(providerErrorText(error));
  }
}

export function createImagegenTool(executionPaths: ExecutionPaths, getApiKey: () => string,
  send: typeof harnessFetch = harnessFetch): ToolDefinition {
  const paths = new CodingPathPolicy();
  return {
    name: "imagegen",
    description: "Generate a PNG from a prompt or edit supplied images using OpenAI Images. For edits pass the original file paths from attachments or earlier results. Returns a new file and its path.",
    input_schema: {
      type: "object",
      properties: inputProperties,
      required: ["prompt"],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const { fields, references } = parseInput(input);
      const signal = context.signal ?? context.handle.signal;
      signal.throwIfAborted();
      const policy = context.executionPolicy;
      const output = join(executionPaths.artifactRoot(policy), "images", `${randomUUID()}.png`);
      const checked = inspectFileWriteTarget(policy, output, true, executionPaths);
      const key = getApiKey();
      if (!key) throw new ToolExecutionError("failed_precondition", "请先在「设置 → 模型设置 → 本地模型密钥」保存个人 OpenAI API Key。");
      const editing = references.length > 0;
      const body = editing ? await editForm(fields, references, paths, context.workspace, signal) : JSON.stringify(fields);
      const endpoint = editing ? "edits" : "generations";
      let response: Response;
      try {
        response = await send(`${IMAGE_API}/${endpoint}`, {
          method: "POST", redirect: "error", signal, body,
          headers: { Authorization: `Bearer ${key}`, ...(editing ? {} : { "Content-Type": "application/json" }) },
        });
      } catch (error) {
        signal.throwIfAborted();
        throw new ToolExecutionError("external_api_error", safeProviderErrorText(providerErrorText(error), [key]));
      }
      const png = await readGeneratedPng(response, key, signal);
      signal.throwIfAborted();
      const { path } = recheckFileWriteTarget(policy, output, checked, executionPaths);
      mkdirSync(dirname(path), { recursive: true });
      const fd = openSync(recheckFileWriteTarget(policy, output, checked, executionPaths).path, "wx");
      try {
        try { writeFileSync(fd, png); } finally { closeSync(fd); }
      } catch (error) {
        unlinkSync(path);
        throw error;
      }
      return { content: [{ type: "text", text: `Image model: ${fields.model}\nSaved PNG: ${path}` }], files: [path] };
    },
  };
}
