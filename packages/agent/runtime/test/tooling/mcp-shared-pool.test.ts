import { expect, mock, test } from "bun:test";
import {
  McpLoginRequired, McpManager, SharedMcpConnectionPool, sharedMcpConnectionKey,
  type McpConnection, type McpConnector, type McpServerConfig,
} from "../../src/tooling/mcp";
import { ToolRegistry } from "../../src/tooling/registry";
import { policyFor, testWorkspace } from "../workspace";

const server: McpServerConfig = {
  name: "shared", enabled: true, shared: true, transport: "stdio", command: "fixture", args: [], env: {}, cwd: "",
  url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "", connectorId: "", connectorName: "", connectorDescription: "",
  startupTimeoutMs: 2_000, toolTimeoutMs: 2_000, enabledTools: new Set(), disabledTools: new Set(), exposure: "direct",
  callerMetadataKey: "test/caller",
};
const fallback: McpConnector = { connect: async () => { throw new Error("Unexpected isolated connection"); } };
const tool = "mcp__shared__echo";
function connection() {
  const listeners = new Set<() => void>();
  const disconnect = () => { for (const callback of listeners) callback(); };
  const close = mock(async () => { disconnect(); });
  const client: McpConnection = {
    tools: [{ name: "echo" }], close,
    onClose(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    callTool: async () => ({ content: [] }),
  };
  return { client, disconnect, close };
}
function session(pool: SharedMcpConnectionPool, id: string, settings = server) {
  const tools = new ToolRegistry();
  const manager = new McpManager({ servers: [structuredClone(settings)] }, pool.connectorFor(fallback));
  const call = () => tools.execute(tool, { id }, {
    session_id: id, turn_id: "turn-" + id, tool_call_id: "call-" + id, platform: "cli",
    workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
    handle: { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} },
  });
  return { start: () => manager.start(tools), tools, manager, call };
}

test("key includes connection settings, canonicalizes maps, and excludes session tool policy", () => {
  const config = { ...server, env: { A: "1", B: "2" }, oauth: { clientId: "id", clientName: "client" } };
  const key = sharedMcpConnectionKey(config);
  expect(sharedMcpConnectionKey({ ...config, env: { B: "2", A: "1" }, oauth: { clientName: "client", clientId: "id" },
    toolTimeoutMs: 5, disabledTools: new Set(["echo"]), exposure: "hidden", platforms: ["desktop"] })).toBe(key);
  for (const change of [
    { name: "other" }, { transport: "streamable-http" }, { protocolMode: "legacy" }, { command: "other" }, { args: ["other"] },
    { env: {} }, { cwd: "/other" }, { url: "https://example.com" }, { headers: { A: "1" } }, { envHeaders: { A: "B" } },
    { bearerTokenEnvVar: "TOKEN" }, { oauth: {} }, { startupTimeoutMs: 10 },
  ] satisfies Partial<McpServerConfig>[]) expect(sharedMcpConnectionKey({ ...config, ...change })).not.toBe(key);
});

test("managers multiplex out-of-order calls with their own metadata and keep the transport warm", async () => {
  const underlying = connection();
  const firstCall = Promise.withResolvers<void>(), finishFirst = Promise.withResolvers<void>();
  underlying.client.callTool = async (_name, args, _signal, meta, timeoutMs) => {
    if (args.id === "A") { firstCall.resolve(); await finishFirst.promise; }
    return { content: [{ type: "text", text: JSON.stringify({ ...meta, timeoutMs }) }] };
  };
  const connect = mock(async () => underlying.client);
  const pool = new SharedMcpConnectionPool({ connect });
  const a = session(pool, "A"), b = session(pool, "B", { ...server, toolTimeoutMs: 5_000 });
  const c = session(pool, "C");
  try {
    await Promise.all([a.start(), b.start()]);
    const pending = a.call();
    await firstCall.promise;
    const expected = (id: string, timeoutMs: number) => ({
      "test/caller": { session_id: id, turn_id: "turn-" + id, tool_call_id: "call-" + id, platform: "cli" }, timeoutMs,
    });
    expect(JSON.parse(String((await b.call()).content[0]?.text))).toEqual(expected("B", 5_000));
    finishFirst.resolve();
    expect(JSON.parse(String((await pending).content[0]?.text))).toEqual(expected("A", 2_000));
    await a.manager.stop();
    await b.call();
    await b.manager.stop();
    expect(underlying.close).not.toHaveBeenCalled();
    await c.start();
    await c.call();
    expect(connect).toHaveBeenCalledTimes(1);
  } finally {
    finishFirst.resolve();
    await Promise.all([a.manager.stop(), b.manager.stop(), c.manager.stop()]);
    await pool.stop();
  }
  expect(underlying.close).toHaveBeenCalledTimes(1);
});

test("reconcile is lazy and closes disabled, removed, unshared or replaced instances", async () => {
  for (const desired of [[], [{ ...server, enabled: false }], [{ ...server, shared: false }], [{ ...server, args: ["changed"] }]]) {
    const underlying = connection(), connect = mock(async () => underlying.client);
    const pool = new SharedMcpConnectionPool({ connect });
    await pool.reconcile([server]);
    expect(connect).not.toHaveBeenCalled();
    const lease = await pool.connectorFor(fallback).connect(server);
    const closed = mock(() => {});
    lease.onClose!(closed);
    await pool.reconcile([{ ...server, disabledTools: new Set(["echo"]) }]);
    expect(closed).not.toHaveBeenCalled();
    await pool.reconcile(desired);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(underlying.close).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledTimes(1);
    await pool.stop();
  }
});

for (const transport of ["host", "stdio", "streamable-http"] as const) {
  test(`idle shared ${transport} sessions rejoin once after a missed disable/enable cycle`, async () => {
    const settings = { ...server, transport };
    const connect = mock(async () => connection().client);
    const pool = new SharedMcpConnectionPool({ connect });
    const a = session(pool, "A", settings), b = session(pool, "B", settings);
    const refresh = async () => {
      await pool.reconcile([settings]);
      await Promise.all([a, b].map(s => s.manager.configure({ servers: [structuredClone(settings)] })));
    };
    try {
      await pool.reconcile([settings]);
      await Promise.all([a.start(), b.start()]);
      await refresh();
      expect(connect).toHaveBeenCalledTimes(1);
      await pool.reconcile([{ ...settings, enabled: false }]);
      expect(a.tools.definition(tool)).toBeUndefined();
      await pool.reconcile([settings]);
      expect(connect).toHaveBeenCalledTimes(1);
      await refresh();
      await Promise.all([a.call(), b.call()]);
      await refresh();
      expect(connect).toHaveBeenCalledTimes(2);
    } finally { await Promise.all([a.manager.stop(), b.manager.stop()]); await pool.stop(); }
  });
}

test("ordinary disconnects and failed reconnects stay offline until the shared configuration changes", async () => {
  const settings = { ...server, transport: "host" as const };
  const first = connection();
  const connect = mock().mockResolvedValueOnce(first.client).mockRejectedValueOnce(new Error("fixture failure"))
    .mockResolvedValue(connection().client);
  const pool = new SharedMcpConnectionPool({ connect });
  const a = session(pool, "A", settings);
  const refresh = async () => {
    for (let step = 0; step < 3; step++) {
      await pool.reconcile([settings]);
      await a.manager.configure({ servers: [structuredClone(settings)] });
    }
  };
  try {
    await pool.reconcile([settings]);
    await a.start();
    first.disconnect();
    await refresh();
    expect(a.manager.state(server.name)).toBe("disconnected");
    expect(connect).toHaveBeenCalledTimes(1);
    await pool.reconcile([]);
    await refresh();
    expect(a.manager.state(server.name)).toBe("error");
    expect(connect).toHaveBeenCalledTimes(2);
    await pool.reconcile([]);
    await refresh();
    await a.call();
    expect(connect).toHaveBeenCalledTimes(3);
  } finally { await a.manager.stop(); await pool.stop(); }
});

test("reconnect replaces a shared client and transport loss unregisters every active lease", async () => {
  const first = connection(), replacement = connection();
  const connect = mock().mockResolvedValueOnce(first.client).mockResolvedValue(replacement.client);
  const pool = new SharedMcpConnectionPool({ connect });
  const a = session(pool, "A"), b = session(pool, "B");
  try {
    await Promise.all([a.start(), b.start()]);
    await a.manager.reconnect(server.name);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(b.manager.state(server.name)).toBe("disconnected");
    expect(b.tools.definition(tool)).toBeUndefined();
    await b.manager.setEnabled(server.name, true);
    first.disconnect();
    await Promise.all([a.call(), b.call()]);
    replacement.disconnect();
    for (const s of [a, b]) {
      expect(s.manager.state(server.name)).toBe("disconnected");
      expect(s.tools.definition(tool)).toBeUndefined();
    }
    expect(connect).toHaveBeenCalledTimes(2);
    await a.manager.setEnabled(server.name, true);
    expect(connect).toHaveBeenCalledTimes(3);
  } finally { await pool.stop(); await Promise.all([a.manager.stop(), b.manager.stop()]); }
});

test("a rejected shared OAuth call preserves its challenge and disconnects peers", async () => {
  const underlying = connection();
  const config = { ...server, transport: "streamable-http" as const, url: "https://example.com/mcp" };
  const challenge = { url: config.url, scope: "reports" };
  underlying.client.callTool = async () => { throw new McpLoginRequired(challenge, new Error("fixture token rejected")); };
  const pool = new SharedMcpConnectionPool({ connect: async () => underlying.client });
  const a = session(pool, "A", config), b = session(pool, "B", config);
  try {
    await Promise.all([a.start(), b.start()]);
    await expect(a.call()).rejects.toThrow("fixture token rejected");
    expect(a.manager.state(server.name)).toBe("needs_auth");
    expect(a.manager.loginTarget(server.name)).toEqual(challenge);
    expect(b.manager.state(server.name)).toBe("disconnected");
    expect(a.tools.definition(tool)).toBeUndefined();
    expect(b.tools.definition(tool)).toBeUndefined();
    expect(underlying.close).toHaveBeenCalledTimes(1);
  } finally { await pool.stop(); await Promise.all([a.manager.stop(), b.manager.stop()]); }
});

test("startup cancellation is per waiter, and released leases unsubscribe independently", async () => {
  const starting = Promise.withResolvers<AbortSignal>(), ready = Promise.withResolvers<McpConnection>();
  const pool = new SharedMcpConnectionPool({ connect: async (_server, signal) => { starting.resolve(signal!); return ready.promise; } });
  const connector = pool.connectorFor(fallback), abort = new AbortController(), underlying = connection();
  const aborted = connector.connect(server, abort.signal);
  const waiting = connector.connect(server);
  const signal = await starting.promise;
  abort.abort(new Error("first cancelled"));
  await expect(aborted).rejects.toThrow("first cancelled");
  expect(signal.aborted).toBe(false);
  ready.resolve(underlying.client);
  const released = await waiting, active = await connector.connect(server);
  const releasedClose = mock(() => {}), activeClose = mock(() => {});
  released.onClose!(releasedClose);
  active.onClose!(activeClose);
  await released.close();
  await pool.stop();
  expect(releasedClose).not.toHaveBeenCalled();
  expect(activeClose).toHaveBeenCalledTimes(1);
  expect(underlying.close).toHaveBeenCalledTimes(1);
});

for (const action of ["cancel", "reconcile", "stop"] as const) {
  test(`${action} aborts unused startup and closes a late result`, async () => {
    const starting = Promise.withResolvers<AbortSignal>(), ready = Promise.withResolvers<McpConnection>();
    const pool = new SharedMcpConnectionPool({ connect: async (_server, signal) => { starting.resolve(signal!); return ready.promise; } });
    const a = new AbortController(), b = new AbortController(), connector = pool.connectorFor(fallback);
    const results = Promise.allSettled([connector.connect(server, a.signal), connector.connect(server, b.signal)]);
    const signal = await starting.promise;
    const closing = action === "stop" ? pool.stop() : action === "reconcile" ? pool.reconcile([]) : undefined;
    if (action === "cancel") { a.abort(); b.abort(); }
    expect(signal.aborted).toBe(true);
    expect((await results).map(result => result.status)).toEqual(["rejected", "rejected"]);
    const late = connection();
    ready.resolve(late.client);
    await closing;
    await pool.stop();
    expect(late.close).toHaveBeenCalledTimes(1);
  });
}

test("a failed startup is retried, stop closes all shared instances, isolated servers always use fallback", async () => {
  const first = connection(), second = connection(), isolated = connection();
  const connect = mock().mockRejectedValueOnce(new Error("fixture startup failed"))
    .mockResolvedValueOnce(first.client).mockResolvedValueOnce(second.client);
  const pool = new SharedMcpConnectionPool({ connect });
  const local = mock(async () => isolated.client), connector = pool.connectorFor({ connect: local });
  await expect(connector.connect(server)).rejects.toThrow("fixture startup failed");
  await connector.connect(server);
  await connector.connect({ ...server, name: "another" });
  const config = { ...server, shared: false };
  expect(await connector.connect(config)).toBe(isolated.client);
  await pool.stop();
  expect(first.close).toHaveBeenCalledTimes(1);
  expect(second.close).toHaveBeenCalledTimes(1);
  expect(isolated.close).not.toHaveBeenCalled();
  expect(await connector.connect(config)).toBe(isolated.client);
  await expect(connector.connect(server)).rejects.toThrow("stopped");
  expect(connect).toHaveBeenCalledTimes(3);
  expect(local).toHaveBeenCalledTimes(2);
});

test("stop bounds the wait for an unresponsive startup and disposes its late connection", async () => {
  const started = Promise.withResolvers<void>(), ready = Promise.withResolvers<McpConnection>(), closed = Promise.withResolvers<void>();
  const pool = new SharedMcpConnectionPool({ connect: async () => { started.resolve(); return ready.promise; } }, 10);
  const waiting = Promise.allSettled([pool.connectorFor(fallback).connect(server)]);
  await started.promise;
  await pool.stop();
  expect(await waiting).toEqual([{ status: "rejected", reason: new Error("MCP server shared closed") }]);
  ready.resolve({ ...connection().client, close: async () => { closed.resolve(); } });
  await closed.promise;
});
