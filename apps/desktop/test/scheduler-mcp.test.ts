import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { DatabaseSync } from "node:sqlite";
import type { AgentJob, PermissionMode } from "@lxe/protocol";
import { RunHandle } from "../../gateway/src/orchestration/scheduler";
import { collectManagedMcps } from "../../agent-cli/src/managed-mcps";
import { connectHost } from "../../agent-cli/test/host-mcp.fixture";
import { OfficialMcpConnector } from "../../../packages/agent/runtime/src/tooling/mcp";
import { DesktopAutomations } from "../src/main/gateway/automations";
import { NodeAutomationStore } from "../src/main/gateway/automation-store";

const desktop = { "lxe.desktop/caller": { session_id: "local", turn_id: "turn", tool_call_id: "call", platform: "desktop" } };
const feishu = { "lxe.desktop/caller": { session_id: "remote", turn_id: "turn", tool_call_id: "call", platform: "feishu" } };
const definition = {
  name: "Check", prompt: "report", timezone: "UTC", schedule: { kind: "interval", minutes: 60 },
  target: { mode: "new", workspace_id: "ws" },
} as const;

function fixture(legacyEnabled?: string) {
  const db = new Database(":memory:");
  const store = new NodeAutomationStore(db as unknown as DatabaseSync);
  if (legacyEnabled !== undefined) store.setSetting("desktop_mcp_enabled", legacyEnabled);
  const modes = new Map<string, PermissionMode>();
  const active = new Map<string, RunHandle>();
  const sent: unknown[] = [];
  for (const { "lxe.desktop/caller": caller } of [desktop, feishu]) {
    active.set(caller.session_id, new RunHandle({ session_id: caller.session_id, job_id: caller.turn_id,
      response_route_id: "route", source: { platform: caller.platform } } as AgentJob));
  }
  let onLookup: (() => void) | undefined;
  const options = {
    store, changed() {}, onError(error: unknown) { throw error; },
    runtime: { isReady: true, async dashboardCall({ operation, input }: { operation: string; input: { session_id: string } }) {
      if (operation === "sessions.workspaces") return { items: [{ workspace_id: "ws", directory: process.cwd() }] };
      if (operation === "sessions.detail") {
        onLookup?.();
        return { session: { source_summary: { platform: input.session_id === "remote" ? "feishu" : "desktop" },
          permission_mode: modes.get(input.session_id) ?? "workspace-write" } };
      }
      if (operation === "sessions.questions" || operation === "sessions.approvals") return { items: [] };
      throw new Error(`unexpected RPC ${operation}`);
    } },
    composition: { parts: {
      scheduler: { isSessionDeletionFenced: () => false, hasInflightWork: () => false },
      sessionStatus: { list: async () => ({ items: [{ state: "idle" }] }), flush: async () => {} },
      conversations: { send: async (input: unknown) => { sent.push(input); } },
    } },
  };
  const app = new DesktopAutomations(options as unknown as ConstructorParameters<typeof DesktopAutomations>[0]);
  const server = app.hostMcp(id => active.get(id));
  const host = connectHost(server);
  const config = collectManagedMcps("", {}, host.servers).find(s => s.name === "scheduler")!;
  const connector = new OfficialMcpConnector({}, undefined, undefined, undefined, host.transport);
  return {
    app, store, active, modes, sent, config, connect: () => connector.connect(config),
    duringLookup(callback: () => void) { onLookup = callback; },
    async close() { await app.service.stop(); db.close(true); },
  };
}

test("scheduler preserves the Gateway default and requires no stdio launch settings", async () => {
  for (const value of [undefined, "1", "0"]) {
    const f = fixture(value);
    try {
      expect(f.config).toMatchObject({ name: "scheduler", enabled: value !== "0", transport: "host", shared: true,
        platforms: ["desktop", "feishu"], exposure: "codemode", command: "", args: [], env: {} });
    } finally { await f.close(); }
  }
});

test("a disabled scheduler MCP still allows existing desktop schedules to fire", async () => {
  const f = fixture("0");
  try {
    expect(f.config.enabled).toBe(false);
    const task = await f.app.service.save({ definition });
    const due = Date.now() - 1;
    f.store.save({ ...task, next_nominal_at: due, next_run_at: due }, task.version);
    f.app.service.start();
    await f.app.service.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.store.runs(task.id, 1)[0]).toMatchObject({ trigger: "scheduled", dispatch_state: "accepted" });
  } finally { await f.close(); }
});

function schedulerTest(name: string, check: (f: ReturnType<typeof fixture>, client: Awaited<ReturnType<OfficialMcpConnector["connect"]>>) => Promise<void>) {
  test(name, async () => {
    const f = fixture();
    try {
      const client = await f.connect();
      try { await check(f, client); } finally { await client.close(); }
    } finally { await f.close(); }
  }, 15_000);
}

schedulerTest("one Host MCP connection isolates callers and lets Feishu manage desktop schedules", async (f, client) => {
  expect(client.protocolVersion).toBe("2026-07-28");
  expect(client.tools.map(tool => tool.name).sort()).toEqual(["automation_list", "automation_run_now", "automation_runs", "automation_update"]);
  expect(JSON.stringify(client.tools)).not.toContain("permission_mode");
  const list = (meta?: typeof desktop) => client.callTool("automation_list", {}, undefined, meta);
  expect((await list()).isError).toBe(true);
  expect((await list({ "lxe.desktop/caller": { ...feishu["lxe.desktop/caller"], platform: "desktop" } })).isError).toBe(true);
  expect(JSON.parse(String((await list(desktop)).content[0]?.text)).current_session_id).toBe("local");
  expect(JSON.parse(String((await list(feishu)).content[0]?.text))).not.toHaveProperty("current_session_id");
  const create = (id: string, meta: typeof desktop) => client.callTool("automation_update", { mode: "create",
    definition: { ...definition, target: { mode: "reuse", session_id: id } } }, undefined, meta);
  for (const id of ["current", "remote"]) {
    const result = await create(id, feishu);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("定时任务只能绑定桌面对话");
  }
  expect((await create("current", desktop)).isError).not.toBe(true);
  expect(f.app.service.list()[0]?.target).toEqual({ mode: "reuse", session_id: "local" });
  expect((await create("local", feishu)).isError).not.toBe(true);
  expect((await client.callTool("automation_update", { mode: "create", definition }, undefined, feishu)).isError).not.toBe(true);
  const task = f.app.service.list().find(item => item.target.mode === "new")!;
  expect((await list(feishu)).content[0]?.text).toContain(task.id);
  expect((await client.callTool("automation_update", {
    mode: "delete", id: task.id, version: task.version,
  }, undefined, feishu)).isError).not.toBe(true);
  expect(f.app.service.list()).toHaveLength(2);
  f.active.delete("local");
  expect((await list(desktop)).isError).toBe(true);
});

schedulerTest("MCP edits preserve user permissions and cannot raise the effective target mode", async (f, client) => {
  const save = (target: object, extra: object = {}) => client.callTool("automation_update",
    { mode: "create", ...extra, definition: { ...definition, target, prompt: "edited" } }, undefined, feishu);
  const task = await f.app.service.save({ definition: { ...definition, target: { ...definition.target, permission_mode: "read-only" } } });
  const update = { mode: "update", id: task.id, version: task.version };
  for (const args of [{}, update]) {
    const rejected = await save({ ...definition.target, permission_mode: "danger-full-access" }, args);
    expect(rejected.isError).toBe(true);
    expect(rejected.content[0]?.text).toContain("Only the user can set");
  }
  expect((await save(definition.target, update)).isError).not.toBe(true);
  expect(f.app.service.get(task.id)).toMatchObject({ prompt: "edited", target: { permission_mode: "read-only" } });
  f.modes.set("local", "danger-full-access");
  const reuse = { mode: "reuse", session_id: "local" };
  expect((await save(reuse)).content[0]?.text).toContain("above this chat's workspace-write");
  expect((await save(reuse, { ...update, version: f.app.service.get(task.id).version })).isError).toBe(true);
  f.modes.set("remote", "read-only");
  expect((await save(definition.target)).content[0]?.text).toContain("above this chat's read-only");
  const elevated = await f.app.service.save({ definition: { ...definition, target: { ...definition.target, permission_mode: "danger-full-access" } } });
  const edit = { mode: "update", id: elevated.id, version: elevated.version };
  expect((await save(definition.target, edit)).isError).toBe(true);
  expect(f.app.service.get(elevated.id).prompt).toBe("report");
  f.modes.set("remote", "danger-full-access");
  expect((await save(definition.target, edit)).isError).not.toBe(true);
  expect(f.app.service.get(elevated.id).target).toMatchObject({ permission_mode: "danger-full-access" });
});

schedulerTest("manual runs and resume honor target permissions before claiming a run", async (f, client) => {
  f.app.service.start();
  f.modes.set("local", "danger-full-access");
  const run = (id: string) => client.callTool("automation_run_now", { id }, undefined, feishu);
  for (const target of [{ mode: "reuse", session_id: "local" }, { ...definition.target, permission_mode: "danger-full-access" }] as const) {
    const task = await f.app.service.save({ definition: { ...definition, target } });
    const paused = await f.app.service.setStatus(task.id, task.version, "paused");
    expect((await run(task.id)).content[0]?.text).toContain("above this chat's workspace-write");
    expect((await client.callTool("automation_update", { mode: "resume", id: task.id, version: paused.version }, undefined, feishu)).isError).toBe(true);
    expect(f.app.service.get(task.id).status).toBe("paused");
  }
  expect(f.sent).toEqual([]);
  const allowed = await f.app.service.save({ definition });
  expect((await run(allowed.id)).isError).not.toBe(true);
  expect(f.sent).toHaveLength(1);
});

schedulerTest("missing edit identifiers cannot silently create a schedule", async (f, client) => {
  const result = await client.callTool("automation_update", { mode: "update", definition }, undefined, desktop);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain("requires id and version");
  expect(f.app.service.list()).toEqual([]);
});

schedulerTest("run_now refuses a schedule changed during its permission check", async (f, client) => {
  f.app.service.start();
  const bound = await f.app.service.save({ definition: { ...definition, target: { mode: "reuse", session_id: "local" } } });
  f.duringLookup(() => f.app.service.pauseSession("local", "paused"));
  const result = await client.callTool("automation_run_now", { id: bound.id }, undefined, desktop);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain("Task changed");
  expect(f.sent).toEqual([]);
});

schedulerTest("a stale turn cannot save a task after an asynchronous permission lookup", async (f, client) => {
  f.duringLookup(() => f.active.delete("remote"));
  const result = await client.callTool("automation_update", { mode: "create", definition }, undefined, feishu);
  expect(result.isError).toBe(true);
  expect(f.app.service.list()).toEqual([]);
});
