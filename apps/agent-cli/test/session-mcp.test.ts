import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMcpConfig, OfficialMcpConnector, SharedMcpConnectionPool, SqliteRuntimeStore, ToolRegistry } from "@lxe/runtime";
import { McpAccess } from "../src/mcp-access";
import { McpAuthStore } from "../src/mcp-auth-store";
import { registerMcpDiscoveryTools } from "../src/mcp-discovery";
import { SessionMcpPool, sessionMcpConfig, sharedMcpServers } from "../src/session-mcp";
import { AgentRunHandle } from "../src/run-handle";
import { legacyReply, type WireMessage } from "../../../packages/agent/runtime/test/tooling/protocol-mcp-server.fixture";

const context = (id: string, directory: string) => ({ session_id: id, turn_id: "turn", tool_call_id: "call",
  platform: "cli", handle: new AgentRunHandle(), workspace: { directory, worktree: directory },
  executionPolicy: { mode: "danger-full-access" as const, workspaceRoot: directory, sessionId: id },
});

test("session leases isolate cwd, registry, codemode and discovery; reuse one initialization and rebuild after release", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "session-mcp-")));
  const a = join(root, "a"), b = join(root, "b");
  for (const dir of [a, b]) mkdirSync(dir);
  const configPath = join(root, "mcp.json");
  writeFileSync(configPath, JSON.stringify({ servers: { local: { enabled: true, command: process.execPath,
    args: [join(import.meta.dir, "../../../packages/agent/runtime/test/tooling/session-mcp.fixture.ts")], cwd: ".", exposure: "deferred" } } }));
  const config = loadMcpConfig(configPath, {});
  config.servers.push({ ...config.servers[0]!, name: "catalog", exposure: "codemode" });
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  await store.start();
  let starts = 0;
  const pool = new SessionMcpPool(async (directory, platform) => {
    starts++;
    const scoped = sessionMcpConfig(config, directory, platform), tools = new ToolRegistry();
    const access = new McpAccess(scoped, new McpAuthStore(root), process.env);
    registerMcpDiscoveryTools(tools, scoped, store);
    return { config: scoped, tools, access };
  });
  try {
    for (const [id, directory] of [["A", a], ["B", b], ["C", a]]) await store.ensureSession({ session_id: id!, source: { platform: "cli" }, workspace: { directory: directory!, worktree: directory! } });
    const [first, duplicate, second, sameWorkspace] = await Promise.all([
      pool.acquire("A", a, "cli"), pool.acquire("A", a, "cli"), pool.acquire("B", b, "cli"), pool.acquire("C", a, "cli"),
    ]);
    expect(starts).toBe(3);
    expect(first.access).toBe(duplicate.access);
    expect(first.tools).not.toBe(second.tools);
    expect(first.access).not.toBe(sameWorkspace.access);
    expect(config.servers[0]!.cwd).toBe(".");
    const read = async (lease: typeof first, id: string, directory: string) => {
      const exposure = lease.tools.createExposureState({ platform: "cli" });
      const ctx = { ...context(id, directory), exposureState: exposure };
      const result = await lease.tools.execute("codemode", { code: 'const hits = await searchTools("workspace identity"); text(JSON.parse((await tools[hits[0].name]({})).content[0].text));' }, ctx);
      const output = JSON.parse((result.content[0] as { text: string }).text) as { cwd: string; pid: number };
      expect(output.cwd).toBe(directory);
      const hits = await lease.tools.execute("tool_search", { query: "workspace identity" }, ctx);
      expect(JSON.stringify(hits)).toContain("mcp__local__where");
      expect(exposure.schemas().some(t => t.name === "mcp__local__where")).toBe(true);
      const direct = await lease.tools.execute("mcp__local__where", {}, ctx);
      return JSON.parse((direct.content[0] as { text: string }).text) as { cwd: string; pid: number };
    };
    const left = await read(first, "A", a), right = await read(second, "B", b);
    expect(left.cwd).toBe(a); expect(right.cwd).toBe(b); expect(left.pid).not.toBe(right.pid);
    expect(first.access.manager.status("local").state).toBe("ready");
    second.release();
    await pool.dispose("B");
    expect(await read(first, "A", a)).toEqual(left);
    const rebuilt = await pool.acquire("B", b, "cli");
    expect((await read(rebuilt, "B", b)).pid).not.toBe(right.pid);
    // A configuration refresh affects only the session applying it.
    const disabled = sessionMcpConfig(config, a, "cli"); disabled.servers[0]!.enabled = false;
    await first.access.configure(disabled);
    expect(first.tools.definition("mcp__local__where")).toBeUndefined();
    expect(rebuilt.tools.definition("mcp__local__where")).toBeDefined();
    const lookup = async (lease: typeof first, id: string, directory: string) => {
      const result = await lease.tools.execute("codemode", { code: 'return await api({query: "workspace identity"})' },
        { ...context(id, directory), exposureState: lease.tools.createExposureState({ platform: "cli" }) });
      return result.content[0]?.text;
    };
    const [disabledDocs, enabledDocs] = await Promise.all([lookup(first, "A", a), lookup(rebuilt, "B", b)]);
    expect(disabledDocs).toContain("mcp__catalog__where");
    expect(disabledDocs).not.toContain("mcp__local__where");
    expect(enabledDocs).toContain("mcp__local__where");
    first.release(); duplicate.release(); sameWorkspace.release(); rebuilt.release();
  } finally { await pool.stop(); await store.stop(); rmSync(root, { recursive: true, force: true }); }
}, 20_000);

function sharedSessions(definition: Record<string, unknown>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "shared-session-mcp-")));
  const path = join(root, "mcp.json");
  writeFileSync(path, JSON.stringify({ servers: { service: { enabled: true, shared: true, ...definition } } }));
  const config = loadMcpConfig(path, {}), auth = new McpAuthStore(root);
  const shared = new SharedMcpConnectionPool(new OfficialMcpConnector({}, undefined, (name, url, rejected) => auth.token(name, url, rejected)));
  const sessions = new SessionMcpPool((directory, platform) => {
    const scoped = sessionMcpConfig(config, directory, platform, root);
    return { config: scoped, tools: new ToolRegistry(), access: new McpAccess(scoped, auth, {}, undefined, shared) };
  });
  const acquire = async (id: string) => {
    const directory = join(root, id);
    mkdirSync(directory);
    const lease = await sessions.acquire(id, directory, "cli");
    expect(lease.access.manager.status("service")).toMatchObject({ state: "ready", error: "" });
    return { ...lease, call: (tool: string, args = {}) => lease.tools.execute("mcp__service__" + tool, args, context(id, directory)),
      dispose: () => { lease.release(); return sessions.dispose(id); } };
  };
  return { root, config, shared, sessions, acquire,
    reconcile: () => shared.reconcile(sharedMcpServers(config, root)),
    async close() { await sessions.stop(); await shared.stop(); rmSync(root, { recursive: true, force: true }); },
  };
}

test("shared stdio reuses one pid in the data root across workspaces until disabled", async () => {
  const f = sharedSessions({ command: process.execPath, protocol_mode: "2026-07-28",
    args: [join(import.meta.dir, "../../../packages/agent/runtime/test/tooling/session-mcp.fixture.ts")] });
  try {
    await f.reconcile();
    const [a, b] = await Promise.all([f.acquire("a"), f.acquire("b")]);
    const where = async (s: typeof a) => JSON.parse(String((await s.call("where")).content[0]?.text)) as { cwd: string; pid: number };
    const [left, right] = await Promise.all([where(a), where(b)]);
    expect(left.cwd).toBe(f.root);
    expect(left.pid).toBeGreaterThan(0);
    expect(right).toEqual(left);
    expect(a.tools).not.toBe(b.tools);
    expect(a.access.manager).not.toBe(b.access.manager);
    await Promise.all([a.dispose(), b.dispose()]);
    expect(() => process.kill(left.pid, 0)).not.toThrow();
    const c = await f.acquire("c");
    expect(await where(c)).toEqual(left);
    f.config.servers[0]!.enabled = false;
    await f.reconcile();
    expect(c.access.manager.state("service")).toBe("disconnected");
    expect(() => process.kill(left.pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
    await c.dispose();
  } finally { await f.close(); }
});

function statefulHttp(discover?: () => Promise<void>) {
  const initialized: string[] = [], active = new Set<string>(), terminated: string[] = [];
  const http = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const id = request.headers.get("mcp-session-id") ?? "";
    if (request.method === "DELETE" && active.delete(id)) {
      terminated.push(id);
      return new Response(null, { status: 204 });
    }
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const message = await request.json() as WireMessage;
    if (message.method === "initialize") {
      const sessionId = "session-" + (initialized.length + 1);
      initialized.push(sessionId);
      active.add(sessionId);
      return Response.json(legacyReply(message), { headers: { "mcp-session-id": sessionId } });
    }
    if (!active.has(id)) return new Response("Unknown MCP session", { status: 404 });
    if (message.method === "tools/list") await discover?.();
    const reply = legacyReply(message);
    return reply ? Response.json(reply) : new Response(null, { status: 202 });
  } });
  return { http, initialized, active, terminated };
}

test("shared HTTP multiplexes calls in one MCP session and terminates it on host shutdown", async () => {
  const { http, initialized, active, terminated } = statefulHttp();
  const f = sharedSessions({ transport: "streamable-http", protocol_mode: "legacy", url: http.url.href });
  try {
    await f.reconcile();
    const [a, b] = await Promise.all([f.acquire("a"), f.acquire("b")]);
    expect(initialized).toEqual(["session-1"]);
    const [left, right] = await Promise.all([a.call("echo", { value: { id: "left" } }), b.call("echo", { value: { id: "right" } })]);
    expect(left.content.at(-1)?.text).toContain('"id":"left"');
    expect(right.content.at(-1)?.text).toContain('"id":"right"');
    await Promise.all([a.dispose(), b.dispose()]);
    expect([...active]).toEqual(["session-1"]);
    const c = await f.acquire("c");
    await c.call("echo");
    expect(initialized).toEqual(["session-1"]);
    await f.shared.stop();
    expect(c.access.manager.state("service")).toBe("disconnected");
    expect(terminated).toEqual(["session-1"]);
    expect(active.size).toBe(0);
    await c.dispose();
  } finally { await f.close(); await http.stop(true); }
});

test("disabling shared HTTP during tool discovery terminates the negotiated session", async () => {
  const listing = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  const { http, active, terminated } = statefulHttp(async () => { listing.resolve(); await finish.promise; });
  const f = sharedSessions({ transport: "streamable-http", protocol_mode: "legacy", url: http.url.href });
  try {
    const pending = f.sessions.acquire("a", f.root, "cli");
    await listing.promise;
    expect([...active]).toEqual(["session-1"]);
    f.config.servers[0]!.enabled = false;
    await f.reconcile();
    const lease = await pending;
    expect(lease.access.manager.status("service").connected).toBe(false);
    lease.release();
    expect(terminated).toEqual(["session-1"]);
  } finally { finish.resolve(); await f.close(); await http.stop(true); }
});

test("idle recycling waits for every turn/login lease and cancels its timer on reuse", async () => {
  let starts = 0, stops = 0;
  const errors: unknown[] = [];
  const pool = new SessionMcpPool(async () => {
    starts++;
    return { tools: new ToolRegistry(), config: { servers: [] }, access: {
      stop() {}, manager: { async start() {}, async stop() { stops++; } },
    } as unknown as McpAccess };
  }, 40, error => errors.push(error));
  try {
    const turn = await pool.acquire("A", "/workspace", "cli");
    const login = await pool.acquire("A", "/workspace", "cli");
    turn.release(); turn.release();
    await Bun.sleep(70);
    expect(stops).toBe(0);
    login.release();
    const reused = await pool.acquire("A", "/workspace", "cli");
    await Bun.sleep(70);
    expect(starts).toBe(1); expect(stops).toBe(0);
    reused.release();
    await Bun.sleep(70);
    expect(stops).toBe(1);
    const rebuilt = await pool.acquire("A", "/workspace", "cli");
    expect(starts).toBe(2);
    await pool.stop();
    expect(stops).toBe(2);
    rebuilt.release();
    expect(errors).toEqual([]);
  } finally { await pool.stop(); }
});

test("cwd resolution is local to stdio sessions and platform-only services stay out of other chats", () => {
  const project = join(tmpdir(), "project"), fixed = join(tmpdir(), "fixed");
  const config = { servers: [
    { name: "default", transport: "stdio", cwd: "" }, { name: "relative", transport: "stdio", cwd: "sub" },
    { name: "absolute", transport: "stdio", cwd: fixed }, { name: "remote", transport: "streamable-http", cwd: "" },
    { name: "desktop", transport: "stdio", cwd: "", platforms: ["desktop"] },
    { name: "shared", transport: "stdio", cwd: "sub", shared: true },
    { name: "shared-remote", transport: "streamable-http", cwd: "keep", shared: true },
  ] } as unknown as Parameters<typeof sessionMcpConfig>[0];
  const scoped = sessionMcpConfig(config, project, "cli", fixed);
  expect(scoped.servers.map(s => [s.name, s.cwd])).toEqual([
    ["default", project], ["relative", join(project, "sub")], ["absolute", fixed], ["remote", ""],
    ["shared", join(fixed, "sub")], ["shared-remote", "keep"],
  ]);
  expect(sharedMcpServers(config, fixed)).toEqual(scoped.servers.filter(s => s.shared));
  expect(config.servers[0]!.cwd).toBe("");
});

test("shutdown cancels initialization instead of waiting for its timeout", async () => {
  const starting = Promise.withResolvers<void>(), ended = Promise.withResolvers<void>();
  let stopped = false;
  const pool = new SessionMcpPool(() => ({ tools: new ToolRegistry(), config: { servers: [] }, access: {
    stop() {}, manager: {
      async start() { starting.resolve(); await ended.promise; },
      async stop() { stopped = true; ended.resolve(); },
    },
  } as unknown as McpAccess }));
  const acquisition = pool.acquire("A", "/workspace", "cli").catch(error => error as Error);
  await starting.promise;
  await pool.stop();
  expect(await acquisition).toBeInstanceOf(Error);
  expect((await acquisition as Error).message).toContain("released");
  expect(stopped).toBe(true);
});
