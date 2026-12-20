import { IMAGE_CREDENTIAL_METHOD, IMAGE_CREDENTIAL_PIPE, IMAGE_CREDENTIAL_TOKEN } from "@lxe/desktop-protocol";
import { startDesktopPipe } from "@lxe/desktop-protocol/local-pipe-server";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { McpManager, SqliteRuntimeStore, ToolRegistry } from "@lxe/runtime";
import { generationMcpConfigs } from "../src/managed-mcps";
import { registerMcpDiscoveryTools } from "../src/mcp-discovery";
import { AgentRunHandle } from "../src/run-handle";

test.each([true, false])("Image MCP delivers originals over stdio, using desktop pipe: %s", async (desktop) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "image-mcp-")));
  const workspace = { directory: join(root, "work"), worktree: join(root, "work") };
  mkdirSync(workspace.directory);
  mkdirSync(join(root, "config"));
  if (!desktop) writeFileSync(join(root, "config/auth.json"), JSON.stringify({ openai: { type: "api_key", key: "test-oa" }, volcengine: { type: "api_key", key: "test-ark" } }));
  // Replace only the provider network in the child. Use the production MCP server, SDK, permissions and PNG delivery.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=";
  const mock = join(root, "provider-fixture.ts");
  const network = resolve(import.meta.dir, "../../../packages/agent/runtime/src/network/fetch.ts");
  writeFileSync(mock, `import { mock } from "bun:test";
    mock.module(${JSON.stringify(network)}, () => ({ harnessFetch: async (url, init) => {
      const body = JSON.parse(init.body);
      const oa = url === "https://api.openai.com/v1/images/generations";
      const ark = url === "https://ark.cn-beijing.volces.com/api/v3/images/generations";
      if (!(oa && ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"].includes(body.model) && init.headers.Authorization === "Bearer test-oa")
        && !(ark && body.model === "doubao-seedream-5-5-261028" && init.headers.Authorization === "Bearer test-ark"
          && body.image[0] === "data:image/png;base64,${png}")) throw Error("unexpected provider request");
      return Response.json({data: [{b64_json: "${png}"}]});
    }}));`);
  const pipe = desktop ? await startDesktopPipe({ token: "image-test-token", call: async (method, params) => {
    expect(method).toBe(IMAGE_CREDENTIAL_METHOD);
    const { provider, model } = params as {provider: string; model: string};
    expect(provider === "openai" ? ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"] : ["doubao-seedream-5-5-261028"]).toContain(model);
    return {apiKey: provider === "openai" ? "test-oa" : "test-ark"};
  } }) : null;
  const env = pipe ? { [IMAGE_CREDENTIAL_PIPE]: pipe.path, [IMAGE_CREDENTIAL_TOKEN]: "image-test-token" } : {};
  const configs = generationMcpConfigs(root, env);
  expect(env).toEqual({});
  expect(configs.find(item => item.name === "videogen")!.env).toEqual({});
  const server = configs.find(item => item.name === "imagegen")!;
  expect(server.shared).toBe(true);
  server.args.unshift("--preload", mock);
  const config = { servers: [server] };
  const manager = new McpManager(config);
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  const registry = new ToolRegistry();
  registerMcpDiscoveryTools(registry, config, store);
  try {
    await store.start();
    await store.ensureSession({ session_id: "s", source: {}, workspace });
    await manager.start(registry);
    expect(manager.status(server.name)).toMatchObject({ connected: true, toolCount: 2 });
    const exposure = registry.createExposureState();
    expect(exposure.schemas().map(t => t.name)).toEqual(["codemode"]);
    const run = (code: string, mode: "workspace-write" | "read-only") => registry.execute("codemode", { code }, {
      session_id: "s", turn_id: "t", workspace, exposureState: exposure, handle: new AgentRunHandle(),
      executionPolicy: { sessionId: "s", workspaceRoot: workspace.directory, mode },
    });
    const edited = await run(`
      const [oa] = await searchTools("openai_imagegen", {namespace:"imagegen", limit:1});
      const first = await tools[oa.name]({prompt:"cat", filename:"橘猫-原图"});
      if (first.isError) return first.content;
      const next = await tools.mcp__imagegen__volcengine_imagegen({prompt:"snow", filename:"橘猫-雪景", referenced_image_paths:[first.structuredContent.path]});
      if (next.isError) return next.content;
      return [first.structuredContent, next.structuredContent];
    `, "workspace-write");
    const results = JSON.parse(String(edited.content[0]?.text));
    expect(results).toMatchObject([{ model: "gpt-image-2.6-flare" }, { model: "doubao-seedream-5-5-261028" }]);
    expect(edited.files).toEqual(results.map((item: { path: string }) => item.path));
    expect(edited.files!.map(file => basename(file))).toEqual(["橘猫-原图.png", "橘猫-雪景.png"]);
    for (const file of edited.files!) {
      expect(file).toStartWith(join(workspace.directory, ".lxeagent", "artifacts"));
      expect(readFileSync(file).toString("base64")).toBe(png);
    }
    const variant = await run('return (await tools.mcp__imagegen__openai_imagegen({prompt:"cat", model:"gpt-image-2.6-sunburst", filename:"sunburst"})).structuredContent', "workspace-write");
    expect(JSON.parse(String(variant.content[0]?.text))).toMatchObject({ model: "gpt-image-2.6-sunburst" });
    const denied = await run('return (await tools.mcp__imagegen__openai_imagegen({prompt:"cat"})).content', "read-only");
    expect(denied.content[0]?.text).toContain("read-only");
    expect(denied.files).toBeUndefined();
    expect(exposure.schemas().map(t => t.name)).toEqual(["codemode"]);
  } finally {
    await manager.stop();
    await pipe?.close();
    await store.stop();
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
