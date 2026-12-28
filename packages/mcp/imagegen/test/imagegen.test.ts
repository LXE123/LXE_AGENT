import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { JsonObject } from "@lxe/protocol";
import { ExecutionPaths } from "@lxe/runtime/permissions/execution-paths";
import type { ExecutionPolicy } from "@lxe/runtime/permissions/policy";
import { readLocalApiKey } from "@lxe/runtime/providers/local-auth";
import { ToolExecutionError } from "@lxe/runtime/tooling/registry";
import { createImageService, type ImageUsage } from "../src/imagegen";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 19, retryDelay: 50 });
});

function setup(send: NonNullable<Parameters<typeof createImageService>[2]>) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "lxe-imagegen-")));
  roots.push(root);
  const workspace = join(root, "workspace");
  mkdirSync(workspace);
  const auth = join(root, "auth.json");
  const saveKey = (key: string, provider = "openai") => writeFileSync(auth, JSON.stringify({ [provider]: { type: "api_key", key } }));
  const generate = createImageService(new ExecutionPaths(root), provider => ({
    apiKey: readLocalApiKey(auth, provider), credential_source: "personal",
  }), send);
  const controller = new AbortController();
  const policy: ExecutionPolicy = { mode: "workspace-write", workspaceRoot: workspace, sessionId: "s1" };
  const reports: ImageUsage[] = [];
  const run = (input: JsonObject, tool = "openai_imagegen") => generate(tool, input, policy, controller.signal, usage => reports.push(usage));
  return { run, root, workspace, controller, policy, generate, saveKey, reports };
}

test("generates through the official endpoint, uploads original references in order, and edits the returned PNG", async () => {
  const requests: Request[] = [];
  const tool = setup(async (url, init) => {
    requests.push(new Request(String(url), init));
    return Response.json({ data: [{ b64_json: png }] });
  });
  tool.saveKey("first-personal-key");
  const generated = await tool.run({ prompt: "White ceramic cup", filename: "白瓷杯-透明底.PNG", size: "1024x1024", transparent_background: true });
  const original = generated.path;
  expect(original).toBe(join(tool.workspace, ".lxeagent", "artifacts", "images", "白瓷杯-透明底.png"));
  expect(readFileSync(original!).toString("base64")).toBe(png);
  expect(generated.model).toBe("gpt-image-2.6-flare");
  const generation = requests[0]!;
  expect(generation.url).toBe("https://api.openai.com/v1/images/generations");
  expect(generation.method).toBe("POST");
  expect(generation.headers.get("authorization")).toBe("Bearer first-personal-key");
  expect(await generation.json()).toEqual({ model: "gpt-image-2.6-flare", prompt: "White ceramic cup",
    output_format: "png", size: "1024x1024", background: "transparent" });

  // A desktop attachment can live outside the workspace and have a different encoding.
  const attachment = join(tool.root, "布景 1.jpg");
  const jpeg = await new Bun.Image(Buffer.from(png, "base64")).jpeg().bytes();
  writeFileSync(attachment, jpeg);
  tool.saveKey("updated-personal-key");
  const edited = await tool.run({ prompt: "Place the first image in the second scene", filename: "白瓷杯-布景", model: "gpt-image-2.6-sunburst", referenced_image_paths: [original!, attachment] });
  expect(basename(edited.path)).toBe("白瓷杯-布景.png");
  expect(edited.model).toBe("gpt-image-2.6-sunburst");
  expect(tool.reports).toEqual([
    { kind: "image", provider: "openai", credential_source: "personal", model: generated.model, input_images: 0, generated_images: 1 },
    { kind: "image", provider: "openai", credential_source: "personal", model: edited.model, input_images: 2, generated_images: 1 },
  ]);
  const request = requests[1]!;
  expect(request.url).toBe("https://api.openai.com/v1/images/edits");
  expect(request.headers.get("authorization")).toBe("Bearer updated-personal-key");
  const form = await request.formData();
  expect(form.has("filename")).toBe(false);
  expect(form.get("prompt")).toBe("Place the first image in the second scene");
  expect(form.get("model")).toBe("gpt-image-2.6-sunburst");
  expect(form.get("output_format")).toBe("png");
  const images = form.getAll("image[]") as File[];
  expect(images.map(file => file.type)).toEqual(["image/png", "image/jpeg"]);
  expect(Buffer.from(await images[0]!.arrayBuffer()).toString("base64")).toBe(png);
  expect(Buffer.from(await images[1]!.arrayBuffer())).toEqual(Buffer.from(jpeg));
  expect(edited.path).not.toBe(original);
  expect(readFileSync(edited.path).toString("base64")).toBe(png);
  expect(readFileSync(original!).toString("base64")).toBe(png);
});

test("concurrent results keep distinct names and never overwrite an existing image", async () => {
  const tool = setup(async () => Response.json({ data: [{ b64_json: png }] }));
  tool.saveKey("test-key");
  const input = { prompt: "watch", filename: "手表-主图" };
  const original = await tool.run(input);
  writeFileSync(original.path, "keep me");
  const results = await Promise.all([tool.run(input), tool.run(input)]);
  expect(results.map(result => basename(result.path)).sort()).toEqual(["手表-主图-2.png", "手表-主图-3.png"]);
  expect(readFileSync(original.path, "utf8")).toBe("keep me");
  for (const result of results) expect(readFileSync(result.path).toString("base64")).toBe(png);
  expect(readdirSync(dirname(original.path))).toHaveLength(3);
});

test.skipIf(process.platform === "win32")("an existing symlink counts as a collision without following its destination", async () => {
  const tool = setup(async () => Response.json({ data: [{ b64_json: png }] }));
  tool.saveKey("test-key");
  const directory = join(tool.workspace, ".lxeagent", "artifacts", "images");
  mkdirSync(directory, { recursive: true });
  const outside = join(tool.root, "outside.png");
  symlinkSync(outside, join(directory, "手表.png"));
  const result = await tool.run({ prompt: "watch", filename: "手表" });
  expect(result.path).toBe(join(directory, "手表-2.png"));
  expect(existsSync(outside)).toBe(false);
});

test("filenames are safe single components, and absent or unusable names fall back to local time", async () => {
  const tool = setup(async () => Response.json({ data: [{ b64_json: png }] }));
  tool.saveKey("test-key");
  const directory = join(tool.workspace, ".lxeagent", "artifacts", "images");
  for (const [filename, expected] of [
    ["../../商品:细节?*.jpeg", "商品-细节.png"],
    ["C:\\temp\\CON.png", "_CON.png"],
    ["\u0000商品|包装.png.png", "商品-包装.png"],
    ["🍵".repeat(120), "🍵".repeat(60) + ".png"],
  ] as const) {
    expect((await tool.run({ prompt: "cup", filename })).path).toBe(join(directory, expected));
  }
  for (const args of [{}, { filename: " .. " }, { filename: " ?* " }]) {
    const { path } = await tool.run({ prompt: "cup", ...args });
    expect(dirname(path)).toBe(directory);
    expect(basename(path)).toMatch(/^图片-\d{8}-\d{6}(?:-\d+)?\.png$/u);
  }
});

test("missing personal key, invalid edit inputs and read-only policy fail before any API call", async () => {
  let calls = 0;
  const tool = setup(async () => { calls++; throw new Error("unexpected API call"); });
  await expect(tool.run({ prompt: "draw" })).rejects.toThrow("设置 → 模型与额度」保存个人 OpenAI API Key");
  tool.saveKey("test-key");
  writeFileSync(join(tool.workspace, "fake.png"), "not an image");
  await expect(tool.run({ prompt: "draw", filename: 12 })).rejects.toThrow("filename");
  await expect(tool.run({ prompt: "draw", model: "unknown" })).rejects.toThrow("OpenAI image model");
  await expect(tool.run({ prompt: "draw", model: null })).rejects.toThrow("OpenAI image model");
  await expect(tool.run({ prompt: "edit", referenced_image_paths: ["fake.png"] })).rejects.toThrow("Expected PNG, JPEG or WebP");
  await expect(tool.run({ prompt: "edit", referenced_image_paths: ["missing.png"] })).rejects.toThrow("ENOENT");
  await expect(tool.run({ prompt: "edit", referenced_image_paths: [] })).rejects.toThrow("file paths");
  await expect(tool.run({ prompt: "edit", image_paths: ["fake.png"] })).rejects.toThrow("Unknown openai_imagegen argument");
  await expect(tool.generate("openai_imagegen", { prompt: "draw" }, { ...tool.policy, mode: "read-only" }, tool.controller.signal)).rejects.toThrow("read-only");
  expect(calls).toBe(0);
});

test("provider rejection preserves the redacted error and request ID without retrying", async () => {
  let calls = 0;
  const tool = setup(async () => {
    calls++;
    return Response.json({ error: { code: "invalid_api_key", message: "Rejected test-secret-key" } },
      { status: 401, headers: { "x-request-id": "req-image" } });
  });
  tool.saveKey("test-secret-key");
  const failure = await tool.run({ prompt: "draw" }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ToolExecutionError);
  const diagnostic = (failure as ToolExecutionError).modelContent();
  for (const value of ["401", "req-image", "invalid_api_key", "Rejected"]) expect(diagnostic).toContain(value);
  expect(diagnostic).not.toContain("test-secret-key");
  expect(calls).toBe(1);
  expect(tool.reports).toHaveLength(0);
  expect(existsSync(join(tool.workspace, ".lxeagent"))).toBe(false);
});

test("cancelling an in-flight call and receiving corrupt image data leave no artifact", async () => {
  const tool = setup(async (_url, init) => {
    expect(init?.signal).toBe(tool.controller.signal);
    tool.controller.abort();
    return Response.json({ data: [{ b64_json: png }] });
  });
  tool.saveKey("test-key");
  await expect(tool.run({ prompt: "draw" })).rejects.toThrow("abort");
  expect(existsSync(join(tool.workspace, ".lxeagent"))).toBe(false);

  const broken = setup(async () => Response.json({ data: [{ b64_json: "broken" }] }));
  broken.saveKey("test-key");
  await expect(broken.run({ prompt: "draw" })).rejects.toThrow("b64_json");
  expect(broken.reports).toHaveLength(0);
  expect(existsSync(join(broken.workspace, ".lxeagent"))).toBe(false);
});

test("an unexpected HTTP error shape retains actual diagnostics without exposing private response fields", async () => {
  const tool = setup(async () => Response.json({
    message: "quota exhausted", usage: { total_tokens: 15 }, data: [{ b64_json: png, encrypted_edit_state: "private" }],
  }, { status: 429 }));
  tool.saveKey("test-key");
  const error = await tool.run({ prompt: "draw" }).catch(cause => cause);
  expect(error.message).toContain("quota exhausted");
  for (const field of ["total_tokens", png, "private"]) expect(error.message).not.toContain(field);
  expect(tool.reports[0]).toMatchObject({ usage: { total_tokens: 15 } });
});

test("Ark uses its own key and endpoint for generation and ordered edits, including OpenAI output", async () => {
  const requests: Request[] = [];
  const tool = setup(async (url, init) => {
    requests.push(new Request(String(url), init));
    return Response.json({ model: requests.length === 2 ? "provider-reported-version" : undefined, data: [{ b64_json: png }] });
  });
  tool.saveKey("oa");
  const original = await tool.run({ prompt: "product", quality: "max" });
  expect(await requests[0]!.json()).toMatchObject({ quality: "max" });
  await expect(tool.run({ prompt: "scene" }, "volcengine_imagegen")).rejects.toThrow(/设置 → 模型与额度.*火山方舟/u);
  tool.saveKey("ark", "volcengine");
  const scene = await tool.run({ prompt: "scene", filename: "桌面场景", size: "2K" }, "volcengine_imagegen");
  expect(basename(scene.path)).toBe("桌面场景.png");
  expect(scene.model).toBe("provider-reported-version");
  const result = await tool.run({ prompt: "composite", referenced_image_paths: [original.path, scene.path], transparent_background: true }, "volcengine_imagegen");
  expect(result.model).toBe("doubao-seedream-5-5-261028");
  expect(result.path).not.toBe(scene.path);
  expect(readFileSync(result.path).toString("base64")).toBe(png);
  for (const request of requests.slice(1)) {
    expect(request.url).toBe("https://ark.cn-beijing.volces.com/api/v3/images/generations");
    expect(request.headers.get("authorization")).toBe("Bearer ark");
  }
  const fields = { model: result.model, output_format: "png", response_format: "b64_json", watermark: false };
  expect(await requests[1]!.json()).toEqual({ ...fields, prompt: "scene", size: "2K" });
  expect(await requests[2]!.json()).toEqual({ ...fields, prompt: "composite", background: "transparent", image: Array(2).fill("data:image/png;base64," + png) });
  await expect(tool.run({ prompt: "x", quality: "max" }, "volcengine_imagegen")).rejects.toThrow("Unknown volcengine_imagegen argument");
  await expect(tool.run({ prompt: "x", referenced_image_paths: Array(11).fill(scene.path) }, "volcengine_imagegen")).rejects.toThrow("1 to 10");
  expect(requests).toHaveLength(3);
});

test("Ark surfaces per-image errors on HTTP 200 with a redacted diagnostic", async () => {
  const tool = setup(async () => Response.json({ data: [{ error: { code: "ImageRejected", message: "Rejected secret-test" } }] },
    { headers: { "x-tt-logid": "ark-log" } }));
  tool.saveKey("secret-test", "volcengine");
  const error = await tool.run({ prompt: "x" }, "volcengine_imagegen").catch(cause => cause);
  expect(error.message).toContain("ImageRejected");
  expect(error.message).toContain("ark-log");
  expect(error.message).not.toContain("secret-test");
});

test("Ark delivers the first successful PNG after a failed item, using the provider's actual model and counts", async () => {
  const usage = { input_images: 0, generated_images: 1, total_tokens: 15, output_tokens: 15 };
  const tool = setup(async () => Response.json({
    model: "seedream-version", data: [{ error: { code: "Rejected" } }, { b64_json: png }], usage,
  }));
  tool.saveKey("test-key", "volcengine");
  const result = await tool.run({ prompt: "cat" }, "volcengine_imagegen");
  expect(readFileSync(result.path).toString("base64")).toBe(png);
  expect(tool.reports).toEqual([{
    kind: "image", provider: "volcengine", credential_source: "personal", model: "seedream-version", input_images: 0, generated_images: 1, usage,
  }]);
});

test.each([200, 400])("failed Ark calls keep provider usage and redacted diagnostics on HTTP %i", async status => {
  const usage = { generated_images: 0, input_images: 1, total_tokens: 0 };
  const tool = setup(async () => Response.json({ usage, error: { code: "Rejected", message: "Rejected secret-test" } },
    { status, headers: { "x-tt-logid": "ark-log" } }));
  tool.saveKey("secret-test", "volcengine");
  const error = await tool.run({ prompt: "cat" }, "volcengine_imagegen").catch(cause => cause);
  expect(error.message).toContain("ark-log");
  expect(error.message).toContain("Rejected");
  expect(error.message).not.toContain("secret-test");
  expect(error.message).not.toContain("usage");
  expect(tool.reports).toEqual([{
    kind: "image", provider: "volcengine", credential_source: "personal", model: "doubao-seedream-5-5-261028", input_images: 1, generated_images: 0, usage,
  }]);
  expect(existsSync(join(tool.workspace, ".lxeagent"))).toBe(false);
});
