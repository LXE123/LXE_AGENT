import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonObject } from "@lxe/protocol";
import { ExecutionPaths } from "../../src/permissions/execution-paths";
import { readLocalApiKey } from "../../src/providers/provider";
import { createImagegenTool } from "../../src/tooling/imagegen";
import { ToolExecutionError, ToolRegistry } from "../../src/tooling/registry";
import { removeTemporaryRoot } from "../temp-directory";
import { policyFor, workspaceFor } from "../workspace";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await removeTemporaryRoot(root);
});

function setup(send: NonNullable<Parameters<typeof createImagegenTool>[2]>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lxe-imagegen-")));
  roots.push(root);
  const workspace = join(root, "workspace");
  mkdirSync(workspace);
  const auth = join(root, "auth.json");
  const saveKey = (key: string) => writeFileSync(auth, JSON.stringify({ openai: { type: "api_key", key } }));
  const registry = new ToolRegistry();
  registry.register(createImagegenTool(new ExecutionPaths(root), () => readLocalApiKey(auth, "openai"), send));
  const controller = new AbortController();
  const context = {
    executionPolicy: { ...policyFor(workspace), mode: "workspace-write" as const },
    handle: { signal: controller.signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} },
    session_id: "s1", workspace: workspaceFor(workspace), exposureState: registry.createExposureState(),
  };
  const run = (input: JsonObject) => registry.execute("imagegen", input, context);
  return { run, root, workspace, controller, context, saveKey, registry };
}

test("generates through the official endpoint, uploads original references in order, and edits the returned PNG", async () => {
  const requests: Request[] = [];
  const tool = setup(async (url, init) => {
    requests.push(new Request(String(url), init));
    return Response.json({ data: [{ b64_json: png }] });
  });
  expect(tool.context.exposureState.isExposed("imagegen")).toBe(true);
  tool.saveKey("first-personal-key");
  const generated = await tool.run({ prompt: "White ceramic cup", size: "1024x1024", transparent_background: true });
  const [original] = generated.files!;
  expect(original).toStartWith(join(tool.workspace, ".lxeagent", "artifacts", "images"));
  expect(readFileSync(original!).toString("base64")).toBe(png);
  expect(generated.content).toEqual([{ type: "text", text: `Image model: gpt-image-2.6-flare\nSaved PNG: ${original}` }]);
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
  const edited = await tool.run({ prompt: "Place the first image in the second scene", model: "gpt-image-2.6-sunburst", referenced_image_paths: [original!, attachment] });
  expect(edited.content).toEqual([{ type: "text", text: `Image model: gpt-image-2.6-sunburst\nSaved PNG: ${edited.files![0]}` }]);
  const request = requests[1]!;
  expect(request.url).toBe("https://api.openai.com/v1/images/edits");
  expect(request.headers.get("authorization")).toBe("Bearer updated-personal-key");
  const form = await request.formData();
  expect(form.get("prompt")).toBe("Place the first image in the second scene");
  expect(form.get("model")).toBe("gpt-image-2.6-sunburst");
  expect(form.get("output_format")).toBe("png");
  const images = form.getAll("image[]") as File[];
  expect(images.map(file => file.type)).toEqual(["image/png", "image/jpeg"]);
  expect(Buffer.from(await images[0]!.arrayBuffer()).toString("base64")).toBe(png);
  expect(Buffer.from(await images[1]!.arrayBuffer())).toEqual(Buffer.from(jpeg));
  expect(edited.files![0]).not.toBe(original);
  expect(readFileSync(edited.files![0]!).toString("base64")).toBe(png);
  expect(readFileSync(original!).toString("base64")).toBe(png);
});

test("missing personal key, invalid edit inputs and read-only policy fail before any API call", async () => {
  let calls = 0;
  const tool = setup(async () => { calls++; throw new Error("unexpected API call"); });
  await expect(tool.run({ prompt: "draw" })).rejects.toThrow("个人 OpenAI API Key");
  tool.saveKey("test-key");
  writeFileSync(join(tool.workspace, "fake.png"), "not an image");
  await expect(tool.run({ prompt: "draw", model: "unknown" })).rejects.toThrow("imagegen model");
  await expect(tool.run({ prompt: "draw", model: null })).rejects.toThrow("imagegen model");
  await expect(tool.run({ prompt: "edit", referenced_image_paths: ["fake.png"] })).rejects.toThrow("Expected PNG, JPEG or WebP");
  await expect(tool.run({ prompt: "edit", referenced_image_paths: ["missing.png"] })).rejects.toThrow("ENOENT");
  await expect(tool.run({ prompt: "edit", referenced_image_paths: [] })).rejects.toThrow("file paths");
  await expect(tool.run({ prompt: "edit", image_paths: ["fake.png"] })).rejects.toThrow("Unknown imagegen argument");
  await expect(tool.registry.execute("imagegen", { prompt: "draw" }, { ...tool.context,
    executionPolicy: { ...tool.context.executionPolicy, mode: "read-only" } })).rejects.toThrow("read-only");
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
  expect(existsSync(join(broken.workspace, ".lxeagent"))).toBe(false);
});
