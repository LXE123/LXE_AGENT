import { afterEach, describe, expect, test } from "bun:test";
import { AGENT_PROTOCOL_VERSION, type AgentServerOutput, type AgentResponse } from "@lxe/desktop-protocol";
import { AgentProtocolServer, type AgentProtocolServerOptions } from "../src/server";
import { AgentRunHandle } from "../src/run-handle";
import jobFixture from "../../../packages/foundation/protocol/fixtures/valid-agent-job.json";
import type { AgentJob } from "@lxe/protocol";

const initialize = {
  protocol_version: AGENT_PROTOCOL_VERSION,
  skills_root: "/skills", user_skills_root: "/user-skills",
  llm_config_root: "/llm", data_root: process.cwd(),
  legacy_workspace: { directory: process.cwd(), worktree: process.cwd() },
};
const servers: AgentProtocolServer[] = [];
const setup = (host: Record<string, unknown> = {}) => {
  const output: AgentServerOutput[] = [];
  let creates = 0;
  const server = new AgentProtocolServer({
    write: (message) => { output.push(message); },
    environment: { LOCAL_LOGS_ENABLED: "0", LOG_LEVEL: "ERROR" },
    createHost: (() => {
      creates += 1;
      return { start: async () => {}, stop: async () => {}, health: () => ({ ready: true }), ...host };
    }) as unknown as NonNullable<AgentProtocolServerOptions["createHost"]>,
  });
  servers.push(server);
  const call = (method: string, params?: unknown, id: unknown = "request") => server.accept(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }));
  const responses = (): AgentResponse[] => output.flatMap(item => Array.isArray(item) ? item : "method" in item ? [] : [item]);
  return { server, output, call, responses, creates: () => creates };
};
afterEach(async () => { for (const server of servers.splice(0)) await server.shutdown(); });

describe("JSON-RPC server semantics", () => {
  test("MCP preset synchronization validates inputs and preserves actual host errors", async () => {
    const received: unknown[] = [];
    const { call, responses } = setup({ syncMcpServerPresets: async (servers: unknown) => {
      received.push(servers);
      if (received.length > 1) throw new Error("MCP servers must be an object");
      return { added: ["skills"], updated: [] };
    } });
    const params = { servers: [{ name: "skills", enabled: true, transport: "streamable-http",
      url: "https://example.com/mcp", connector_description: "Find team skills." }] };
    await call("sync_mcp_server_presets", params, "early");
    expect(responses().at(-1)).toMatchObject({ error: { code: -32001 } });
    await call("initialize", initialize);
    await call("sync_mcp_server_presets", params, "sync");
    expect(responses().at(-1)).toMatchObject({ result: { added: ["skills"], updated: [] } });
    for (const invalid of [{}, { servers: {} }, { ...params, unexpected: true },
      { servers: [{ ...params.servers[0], enabled: "true" }] },
      { servers: [{ ...params.servers[0], connector_description: 42 }] },
      { servers: [{ ...params.servers[0], url: "not-a-url" }] },
      { servers: [params.servers[0], params.servers[0]] }]) {
      await call("sync_mcp_server_presets", invalid, "invalid");
      expect(responses().at(-1)).toMatchObject({ error: { code: -32602 } });
    }
    expect(received).toEqual([params.servers]);
    await call("sync_mcp_server_presets", params, "failure");
    expect(responses().at(-1)).toMatchObject({ error: { message: "MCP servers must be an object" } });
  });
  test.each([undefined, "user_stop"] as const)("cancel reason %s targets only the matching active turn", async reason => {
    const ready = Promise.withResolvers<AgentRunHandle>();
    const { call, responses } = setup({ runTurn: async (_job: AgentJob, handle: AgentRunHandle) => {
      ready.resolve(handle);
      await new Promise<void>(resolve => handle.signal.addEventListener("abort", () => resolve(), { once: true }));
      return { status: "cancelled", reply: "", input_tokens: 0, output_tokens: 0, tool_calls: 0 };
    } });
    await call("initialize", initialize);
    const turn = call("run_turn", { job: { ...jobFixture, job_id: "current" } }, "turn");
    const handle = await ready.promise;
    await call("cancel_turn", { run_id: "old", reason: "user_stop" }, "old");
    expect(responses().find(r => r.id === "old")).toMatchObject({ result: { cancelled: false } });
    expect(handle.cancelled).toBe(false);
    await call("cancel_turn", { run_id: "current", ...(reason ? { reason } : {}) }, "stop");
    await turn;
    expect(handle.cancelReason).toBe(reason);
    await call("cancel_turn", { run_id: "current", reason: "user_stop" }, "settled");
    expect(responses().find(r => r.id === "settled")).toMatchObject({ result: { cancelled: false } });
  });
  test("session status uses the Runtime host and rejects invalid acknowledgement versions", async () => {
    const requests: unknown[] = [];
    const { call, responses } = setup({ sessionStatus: (request: unknown) => {
      requests.push(request);
      return [{ session_id: "s", version: 2, state: "running" }];
    } });
    await call("initialize", initialize);
    await call("session_status", { action: "list", session_ids: ["s"] }, "status");
    expect(requests).toEqual([{ action: "list", session_ids: ["s"] }]);
    expect(responses().find(r => r.id === "status")).toMatchObject({ result: [{ session_id: "s", state: "running" }] });
    await call("session_status", { action: "ack", session_id: "s", turn_id: "t", version: -1 }, "invalid");
    expect(responses().find(r => r.id === "invalid")).toMatchObject({ error: { code: -32602 } });
    expect(requests).toHaveLength(1);
  });
  test.each(["request", "", 0, 1.5, null])("returns original ID %s", async (id) => {
    const { call, responses } = setup();
    await call("initialize", initialize, id);
    expect(responses()[0]).toMatchObject({ jsonrpc: "2.0", id, result: { protocol_version: AGENT_PROTOCOL_VERSION } });
  });

  test("returns protocol-specific codes and preserves identity after parameter validation fails", async () => {
    const { server, call, responses } = setup();
    await server.accept("{");
    await server.accept("[]");
    await server.accept(JSON.stringify({ jsonrpc: "2.0", id: false, method: "shutdown" }));
    await call("missing_method", {}, "missing");
    await call("cancel_turn", {}, "params");
    await call("cancel_turn", { run_id: "run" }, "not-ready");
    await call("initialize", { ...initialize, protocol_version: 26 }, "version");
    const { protocol_version: _version, ...missingVersion } = initialize;
    await call("initialize", missingVersion, "missing-version");
    expect(responses().map((response) => [response.id, "error" in response ? response.error.code : 0])).toEqual([
      [null, -32700], [null, -32600], [null, -32600], ["missing", -32601],
      ["params", -32602], ["not-ready", -32001], ["version", -32002], ["missing-version", -32602],
    ]);
  });

  test.each([35, 36])("rejects a v%d gateway before starting a host", async version => {
    const { call, responses, creates } = setup();
    await call("initialize", { ...initialize, protocol_version: version });
    expect(creates()).toBe(0);
    expect(responses()[0]).toMatchObject({
      error: { code: -32002, message: `Unsupported agent protocol version: expected ${AGENT_PROTOCOL_VERSION}, received ${version}` },
    });
  });

  test("initialization is shared, repeatable, and validates version before reusing a host", async () => {
    let started!: () => void;
    const startGate = new Promise<void>((resolve) => { started = resolve; });
    const { call, responses, creates } = setup({ start: () => startGate });
    const first = call("initialize", initialize, "first");
    const second = call("initialize", initialize, "second");
    expect(creates()).toBe(1);
    await call("cancel_turn", { run_id: "run" }, "early");
    started();
    await Promise.all([first, second]);
    await call("initialize", initialize, "repeat");
    await call("initialize", { ...initialize, protocol_version: 26 }, "wrong-version");
    expect(creates()).toBe(1);
    expect(responses().find((r) => r.id === "early")).toMatchObject({ error: { code: -32001 } });
    for (const id of ["first", "second", "repeat"]) expect(responses().find((r) => r.id === id)).toMatchObject({ result: { protocol_version: AGENT_PROTOCOL_VERSION } });
    expect(responses().find((r) => r.id === "wrong-version")).toMatchObject({ error: { code: -32002 } });
  });

  test("batch combines responses, excludes notifications, and continues past invalid entries", async () => {
    const { server, output, call } = setup();
    await call("initialize", initialize);
    output.length = 0;
    await server.accept(JSON.stringify([
      { jsonrpc: "2.0", id: 1, method: "cancel_turn", params: { run_id: "run" } },
      { jsonrpc: "2.0", method: "cancel_turn", params: { run_id: "run" } },
      { jsonrpc: "2.0", method: "unknown" },
      { jsonrpc: "2.0", method: "cancel_turn", params: null },
      { jsonrpc: "2.0", id: 2, method: "cancel_turn", params: [] },
      42,
    ]));
    expect(output).toEqual([[
      { jsonrpc: "2.0", id: 1, result: { cancelled: false } },
      expect.objectContaining({ id: 2, error: expect.objectContaining({ code: -32602 }) }),
      expect.objectContaining({ id: null, error: expect.objectContaining({ code: -32600 }) }),
    ]]);
    output.length = 0;
    await server.accept(JSON.stringify([{ jsonrpc: "2.0", method: "unknown" }]));
    expect(output).toEqual([]);
  });

  test("business errors retain text and code while credentials and oversized text are removed", async () => {
    const { call, responses } = setup({ dashboardCall: async () => {
      throw Object.assign(new Error(`HTTP 401: Bearer secret-value api_key=secret-key "api_key":"quoted-secret" ${"错".repeat(9_000)}`), { code: "provider_rejected" });
    } });
    await call("initialize", initialize);
    await call("dashboard_call", { operation: "models.list", input: {} }, "failure");
    const failure = responses().find((r) => r.id === "failure");
    expect(failure).toMatchObject({ error: { code: -32000, data: { code: "provider_rejected" } } });
    if (!failure || !("error" in failure)) throw new Error("Expected error response");
    expect(failure.error.message).toContain("HTTP 401");
    expect(failure.error.message).not.toContain("secret-value");
    expect(failure.error.message).not.toContain("secret-key");
    expect(failure.error.message).not.toContain("quoted-secret");
    expect(failure.error.message).toContain("[truncated]");
    expect(Buffer.byteLength(failure.error.message)).toBeLessThanOrEqual(8192);
    expect(Object.keys(failure.error.data as object)).toEqual(["code"]);
  });

  test("concurrent shutdown calls wait for the same host cleanup before responding", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let stops = 0;
    const { call, responses } = setup({ stop: async () => { stops += 1; await gate; } });
    await call("initialize", initialize);
    const first = call("shutdown", {}, "stop-1");
    const second = call("shutdown", {}, "stop-2");
    expect(responses().some((r) => r.id === "stop-1" || r.id === "stop-2")).toBe(false);
    release(); await Promise.all([first, second]);
    expect(stops).toBe(1);
    for (const id of ["stop-1", "stop-2"]) expect(responses().find((r) => r.id === id)).toMatchObject({ result: { stopped: true } });
  });

  test("shutdown waits for initializing host cleanup", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let stops = 0;
    const { call, responses } = setup({ start: () => gate, stop: async () => { stops += 1; } });
    const init = call("initialize", initialize, "init");
    const shutdown = call("shutdown", {}, "stop");
    release();
    await Promise.all([init, shutdown]);
    expect(stops).toBe(1);
    expect(responses().find((r) => r.id === "init")).toMatchObject({ error: { message: "agent-cli shut down during initialization" } });
    expect(responses().find((r) => r.id === "stop")).toMatchObject({ result: { stopped: true } });
  });
});

test("image preview RPC preserves source and routes session-scoped identity through the runtime host", async () => {
  const calls: unknown[] = [];
  const preview = { source: "history", image: { type: "image", source: { type: "base64", data: "YWJj", media_type: "image/png" } } };
  const { call, responses } = setup({ resolveImagePreview: async (session: string, kind: string, id: string) => {
    calls.push([session, kind, id]); return session === "s" ? preview : undefined;
  } });
  await call("initialize", initialize);
  await call("resolve_image_preview", { session_id: "s", kind: "attachment", id: "a" }, "image");
  await call("resolve_image_preview", { session_id: "other", kind: "image_view", id: "v" }, "other");
  await call("resolve_image_preview", { session_id: "s", kind: "path", id: "/tmp/file" }, "invalid");
  expect(calls).toEqual([["s", "attachment", "a"], ["other", "image_view", "v"]]);
  expect(responses().find(r => r.id === "image")).toMatchObject({ result: { found: true, preview } });
  expect(responses().find(r => r.id === "other")).toMatchObject({ result: { found: false } });
  expect(responses().find(r => r.id === "invalid")).toMatchObject({ error: { code: -32602 } });
});
