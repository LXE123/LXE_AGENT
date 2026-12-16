import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BAILIAN_CREDENTIAL_METHOD, VIDEO_CREDENTIAL_PIPE, VIDEO_CREDENTIAL_TOKEN } from "@lxe/desktop-protocol";
import { startDesktopPipe } from "@lxe/desktop-protocol/local-pipe-server";
import { McpManager, SqliteRuntimeStore, ToolRegistry } from "@lxe/runtime";
import { generationMcpConfigs } from "../src/managed-mcps";
import { registerMcpDiscoveryTools } from "../src/mcp-discovery";
import { AgentRunHandle } from "../src/run-handle";

test("Code Mode submits and resumes through the video stdio server and delivers the resulting workspace file", async () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "video-mcp-")));
  const workspace = { directory: root, worktree: root };
  let reads = 0;
  const pipe = await startDesktopPipe({ token: "private-token", call: async method => {
    expect(method).toBe(BAILIAN_CREDENTIAL_METHOD);
    return { workspaceId: "ws-fixture", apiKey: "local-key-" + ++reads };
  } });
  const launch = { [VIDEO_CREDENTIAL_PIPE]: pipe.path, [VIDEO_CREDENTIAL_TOKEN]: "private-token" };
  const servers = generationMcpConfigs(root, launch);
  expect(Object.keys(launch)).toHaveLength(0);
  expect(servers.find(s => s.name === "imagegen")?.env).toEqual({});
  const server = servers.find(s => s.name === "videogen")!;
  expect(server.shared).toBe(true);
  const fixture = join(root, "happywan.ts");
  const network = resolve(import.meta.dir, "../../../packages/agent/runtime/src/network/fetch.ts");
  writeFileSync(fixture, `import { mock } from "bun:test";
    mock.module(${JSON.stringify(network)}, () => ({ harnessFetch: async (url, init) => {
      const headers = new Headers(init.headers);
      if (url.endsWith("video-synthesis") && headers.get("authorization") === "Bearer local-key-1") {
        return Response.json({output: {task_id: "task-a", task_status: "PENDING"}});
      }
      if (url.endsWith("/tasks/task-a") && headers.get("authorization") === "Bearer local-key-2") {
        return Response.json({output: {task_id: "task-a", task_status: "SUCCEEDED", video_url: "https://video.example/a.mp4"}});
      }
      if (url === "https://video.example/a.mp4" && !headers.has("authorization")) return new Response("0000ftypisomfixture");
      throw new Error("unexpected provider request");
    } }));`);
  server.args.unshift("--preload", fixture);
  const config = { servers: [server] };
  const manager = new McpManager(config);
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  const registry = new ToolRegistry();
  registerMcpDiscoveryTools(registry, config, store);
  try {
    await store.start();
    await store.ensureSession({ session_id: "s", source: {}, workspace });
    await manager.start(registry);
    expect(manager.status(server.name)).toMatchObject({ connected: true, toolCount: 1 });
    const exposure = registry.createExposureState();
    expect(exposure.schemas().map(schema => schema.name)).toEqual(["codemode"]);
    const run = (code: string) => registry.execute("codemode", { code }, { session_id: "s", turn_id: "t", workspace,
      exposureState: exposure, handle: new AgentRunHandle(), executionPolicy: { sessionId: "s", workspaceRoot: root, mode: "workspace-write" } });
    const submitted = await run(`
      const [tool] = await searchTools("aliyun_videogen", { namespace: "videogen" });
      const r = await tools[tool.name]({ prompt: "海浪", filename: "海浪-日落" });
      return r.isError ? r.content : r.structuredContent;
    `);
    expect(JSON.parse(String(submitted.content[0]?.text))).toEqual({ model: "happywan", task_id: "task-a", status: "PENDING" });
    expect(submitted.files).toBeUndefined();
    const finished = await run(`
      const r = await tools.mcp__videogen__aliyun_videogen({task_id: "task-a"});
      return r.isError ? r.content : r.structuredContent;
    `);
    const result = JSON.parse(String(finished.content[0]?.text));
    expect(result).toMatchObject({ model: "happywan", status: "SUCCEEDED" });
    expect(result.path).toBe(join(root, ".lxeagent", "artifacts", "videos", "海浪-日落.mp4"));
    expect(finished.files).toEqual([result.path]);
    expect(readFileSync(result.path, "utf8")).toBe("0000ftypisomfixture");
    expect(reads).toBe(2);
  } finally {
    await manager.stop();
    await store.stop();
    await pipe.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
