import { IMAGE_CREDENTIAL_METHOD, IMAGE_CREDENTIAL_PIPE, IMAGE_CREDENTIAL_TOKEN } from "@lxe/desktop-protocol";
import { startDesktopPipe } from "@lxe/desktop-protocol/local-pipe-server";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { McpManager, OfficialMcpConnector, SqliteRuntimeStore, ToolRegistry, type McpCallResult } from "@lxe/runtime";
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
      const usage = oa
        ? {input_tokens: 5, input_tokens_details: {text_tokens: 5, image_tokens: 0}, output_tokens: 50, total_tokens: 55}
        : {input_images: 1, generated_images: 1, output_tokens: 99, total_tokens: 99};
      if (body.prompt === "broken") return Response.json({data: [{b64_json: "bm90LXBuZw=="}], usage});
      return Response.json({data: [{b64_json: "${png}"}], usage: {...usage, debug: "private"}});
    }}));`);
  const pipe = desktop ? await startDesktopPipe({ token: "image-test-token", call: async (method, params) => {
    expect(method).toBe(IMAGE_CREDENTIAL_METHOD);
    const { provider, model } = params as {provider: string; model: string};
    expect(provider === "openai" ? ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"] : ["doubao-seedream-5-5-261028"]).toContain(model);
    return { apiKey: provider === "openai" ? "test-oa" : "test-ark", source: provider === "openai" ? "cloud" : "local" };
  } }) : null;
  const env = pipe ? { [IMAGE_CREDENTIAL_PIPE]: pipe.path, [IMAGE_CREDENTIAL_TOKEN]: "image-test-token" } : {};
  const configs = generationMcpConfigs(root, env);
  expect(env).toEqual({});
  expect(configs.find(item => item.name === "videogen")!.env).toEqual({});
  const server = configs.find(item => item.name === "imagegen")!;
  expect(server.shared).toBe(true);
  server.args.unshift("--preload", mock);
  const config = { servers: [server] };
  // Observe the stdio results before the tool adapter removes host metadata.
  const calls: McpCallResult[] = [];
  const connector = new OfficialMcpConnector();
  const manager = new McpManager(config, { async connect(server, signal) {
    const connection = await connector.connect(server, signal);
    return { ...connection, async callTool(...args) {
      const result = await connection.callTool(...args);
      calls.push(result);
      return result;
    } };
  } });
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
    let callIndex = 0;
    const source = desktop ? "company" : "personal";
    const run = (code: string, mode: "workspace-write" | "read-only") => registry.execute("codemode", { code }, {
      session_id: "s", turn_id: "t", tool_call_id: `code-${++callIndex}`, workspace, exposureState: exposure, handle: new AgentRunHandle(),
      recordMediaUsage: record => store.recordMediaUsage(record),
      executionPolicy: { sessionId: "s", workspaceRoot: workspace.directory, mode },
    });
    const edited = await run(`
      const [oa] = await searchTools("openai_imagegen", {namespace:"imagegen", limit:1});
      const first = await tools[oa.name]({prompt:"cat", filename:"橘猫-原图"});
      if (first.isError) return first.content;
      const next = await tools.mcp__imagegen__volcengine_imagegen({prompt:"snow", filename:"橘猫-雪景", referenced_image_paths:[first.structuredContent.path]});
      if (next.isError) return next.content;
      return [first, next];
    `, "workspace-write");
    const scriptResults = JSON.parse(String(edited.content[0]?.text));
    const results = scriptResults.map((item: McpCallResult) => item.structuredContent);
    expect(results).toMatchObject([{ model: "gpt-image-2.6-flare" }, { model: "doubao-seedream-5-5-261028" }]);
    expect(calls.map(({ meta }) => ({ files: meta?.files, "lxe/usage": meta?.["lxe/usage"] }))).toEqual([
      { files: [results[0].path], "lxe/usage": {
        kind: "image", provider: "openai", credential_source: source, model: results[0].model, input_images: 0, generated_images: 1,
        usage: { input_tokens: 5, input_tokens_details: { text_tokens: 5, image_tokens: 0 }, output_tokens: 50, total_tokens: 55 },
      } },
      { files: [results[1].path], "lxe/usage": {
        kind: "image", provider: "volcengine", credential_source: "personal", model: results[1].model, input_images: 1, generated_images: 1,
        usage: { input_images: 1, generated_images: 1, output_tokens: 99, total_tokens: 99 },
      } },
    ]);
    for (const item of scriptResults) {
      expect(item.meta).toBeUndefined();
      expect(item._meta).toBeUndefined();
      expect(Object.keys(item.structuredContent).sort()).toEqual(["model", "path"]);
      expect(item.content).toEqual([{ type: "text", text: JSON.stringify(item.structuredContent) }]);
    }
    expect(edited.files).toEqual(results.map((item: { path: string }) => item.path));
    expect(edited.files!.map(file => basename(file))).toEqual(["橘猫-原图.png", "橘猫-雪景.png"]);
    for (const file of edited.files!) {
      expect(file).toStartWith(join(workspace.directory, ".lxeagent", "artifacts"));
      expect(readFileSync(file).toString("base64")).toBe(png);
    }
    const variant = await run('return (await tools.mcp__imagegen__openai_imagegen({prompt:"cat", model:"gpt-image-2.6-sunburst", filename:"sunburst"})).structuredContent', "workspace-write");
    expect(JSON.parse(String(variant.content[0]?.text))).toMatchObject({ model: "gpt-image-2.6-sunburst" });
    expect(calls.at(-1)?.meta?.["lxe/usage"]).toMatchObject({ model: "gpt-image-2.6-sunburst" });
    const broken = await run('return await tools.mcp__imagegen__openai_imagegen({prompt:"broken"})', "workspace-write");
    expect(broken.content[0]?.text).toContain("non-PNG");
    expect(broken.content[0]?.text).not.toContain("usage");
    expect(calls.at(-1)?.meta?.["lxe/usage"]).toMatchObject({ usage: { total_tokens: 55 } });
    expect(calls.at(-1)?.meta?.files).toBeUndefined();
    const denied = await run('return (await tools.mcp__imagegen__openai_imagegen({prompt:"cat"})).content', "read-only");
    expect(denied.content[0]?.text).toContain("read-only");
    expect(calls.at(-1)?.meta?.["lxe/usage"]).toBeUndefined();
    expect(denied.files).toBeUndefined();
    expect(store.usageOverview(7)).toMatchObject({
      totals: { turns: 0, generated_images: 4, input_tokens: 0, output_tokens: 0 },
      images: [
        { provider: "openai", model: "gpt-image-2.6-flare", credential_source: source, calls: 2, errors: 1,
          total_tokens: 110, input_text_tokens: 10, input_image_tokens: 0, output_image_tokens: null },
        { provider: "openai", model: "gpt-image-2.6-sunburst", credential_source: source, calls: 1 },
        { provider: "volcengine", credential_source: "personal", calls: 1, input_images: 1, input_tokens: null, total_tokens: 99 },
      ],
    });
    await expect(run(`
      const draw = tools.mcp__imagegen__openai_imagegen;
      await Promise.all([draw({prompt:"first"}), draw({prompt:"second"})]);
      throw Error("script stopped after paid calls");
    `, "workspace-write")).rejects.toThrow("script stopped after paid calls");
    expect(store.usageOverview(7)).toMatchObject({ totals: { generated_images: 6 } });
    expect(exposure.schemas().map(t => t.name)).toEqual(["codemode"]);
  } finally {
    await manager.stop();
    await pipe?.close();
    await store.stop();
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
