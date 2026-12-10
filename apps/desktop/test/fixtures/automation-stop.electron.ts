import { app } from "electron";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { LocalConversationController, type LocalConversationControllerOptions } from "@lxe/gateway/desktop";
import type { AgentJob } from "@lxe/protocol";
import { DesktopGateway } from "../../src/main/gateway/desktop-gateway";
import { DesktopAutomations } from "../../src/main/gateway/automations";
import { NodeAutomationStore } from "../../src/main/gateway/automation-store";

async function verifyStop(state: "running" | "queued") {
  const db = new DatabaseSync(":memory:");
  const store = new NodeAutomationStore(db);
  const sent: string[] = [], stopped: Array<[string, string | undefined]> = [];
  const runtime = { isReady: true, dashboardCall: async (call: { operation: string }) => {
    if (call.operation === "sessions.detail") return { session: { source_summary: { platform: "desktop" } } };
    if (["sessions.questions", "sessions.approvals"].includes(call.operation)) return { items: [] };
    throw new Error(`Unexpected fixture RPC ${call.operation}`);
  } };
  const composition = { parts: {
    scheduler: { isSessionDeletionFenced: () => false, hasInflightWork: () => false },
    sessionStatus: { list: async () => ({ items: [{ state: "idle" }] }), flush: async () => {} },
    conversations: {
      stop: async (sessionId: string, turnId?: string) => {
        stopped.push([sessionId, turnId]);
        if (turnId === "old-turn") throw new Error("This task is no longer active");
        return { session_id: sessionId, stopped_turn_id: state === "running" ? "turn" : null,
          cleared_turn_ids: state === "queued" ? ["turn"] : [] };
      },
      send: async (_input: unknown, admission: { assertCurrent(): void; id: string }) => {
        admission.assertCurrent(); sent.push(admission.id);
      },
    },
  } };
  const automations = new DesktopAutomations({ store, environment: {}, node: process.execPath, script: "unused",
    changed() {}, onError(error) { throw error; },
    runtime: runtime as unknown as ConstructorParameters<typeof DesktopAutomations>[0]["runtime"],
    composition: composition as unknown as ConstructorParameters<typeof DesktopAutomations>[0]["composition"],
  });
  // Exercise the production RPC routing without starting external runtimes or user data.
  const gateway: DesktopGateway = Object.assign(Object.create(DesktopGateway.prototype), { runtime, composition, automations });
  try {
    automations.service.start(); await automations.service.tick();
    const definition = { name: "test", prompt: "report", timezone: "UTC", schedule: { kind: "interval" as const, minutes: 60 },
      target: { mode: "reuse" as const, session_id: "chat" } };
    const first = await automations.service.save({ definition });
    const second = await automations.service.save({ definition });
    await gateway.dashboardCall({ operation: "sessions.stop", input: { session_id: "chat", turn_id: "turn" } });
    assert.deepEqual(stopped, [["chat", "turn"]]);
    assert.deepEqual(automations.service.get(first.id), first);
    assert.deepEqual(automations.service.get(second.id), second);
    await assert.rejects(gateway.dashboardCall({ operation: "sessions.stop", input: { session_id: "chat", turn_id: "old-turn" } }), /no longer active/);
    assert.deepEqual(automations.service.get(first.id), first);
    // Simulate the next persisted deadline, with the prior turn already settled.
    store.save({ ...first, next_run_at: Date.now() - 1, next_nominal_at: Date.now() - 1 }, first.version);
    await automations.service.tick();
    assert.deepEqual(sent, [first.id]);
    assert.equal(automations.service.get(first.id).status, "active");
    assert.deepEqual(automations.service.get(second.id), second);
    const current = automations.service.get(first.id);
    await automations.service.setStatus(first.id, current.version, "paused");
    assert.equal(stopped.length, 2); // Pausing the plan does not call conversation.stop.
  } finally { await automations.close(); db.close(); }
}

async function verifyTaskOptions() {
  const db = new DatabaseSync(":memory:"); const store = new NodeAutomationStore(db);
  const calls: Array<{ operation: string; input: Record<string, unknown> }> = [];
  let permissionError: Error | undefined;
  const runtime = { isReady: true, dashboardCall: async (call: typeof calls[number]) => {
    calls.push(call);
    switch (call.operation) {
      case "sessions.workspaces": return { items: [{ workspace_id: "ws", directory: process.argv[2]! }] };
      case "models.list": return { items: [{ provider: "p", credential_source: "local", selectable: true, model_options: [{ model: "m", thinking_levels: ["off", "high"] }] }] };
      case "models.current": return { thinking_levels: ["off", "high"] };
      case "sessions.permission.set":
        if (permissionError) throw permissionError;
        return { ...call.input };
      case "models.update": case "models.thinking.update": return {};
      case "titles.generate": return { title: "后台生成的名称" };
      default: throw new Error(`Unexpected task options RPC ${call.operation}`);
    }
  } };
  const conversations = new LocalConversationController({
    defaultWorkspace() { throw new Error("Expected the task workspace"); },
    storage: {
      async ensureSession({ session_id }) { calls.push({ operation: "ensureSession", input: { session_id } }); },
      async getSession() { return undefined; }, async getResponseRoute() { return undefined; }, async upsertResponseRoute() {},
    },
    scheduler: { async enqueue(job: AgentJob) {
      calls.push({ operation: "enqueue", input: { session_id: job.session_id, turn_id: job.job_id } });
    } } as LocalConversationControllerOptions["scheduler"],
  });
  const composition = { parts: { conversations, sessionStatus: { flush: async () => {} } } };
  const automation = new DesktopAutomations({ store, environment: {}, node: process.execPath, script: "unused", changed() {}, onError(error) { throw error; },
    runtime: runtime as unknown as ConstructorParameters<typeof DesktopAutomations>[0]["runtime"],
    composition: composition as unknown as ConstructorParameters<typeof DesktopAutomations>[0]["composition"] });
  try {
    automation.service.start(); await automation.service.tick();
    const definition = { name: "", prompt: "生成报告", timezone: "UTC", schedule: { kind: "interval" as const, minutes: 60 },
      target: { mode: "new" as const, workspace_id: "ws", permission_mode: "read-only" as const, effort: "high", model: { provider: "p", model: "m", credential_source: "local" as const } } };
    const task = await automation.service.save({ definition });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(automation.service.get(task.id).name, "后台生成的名称");
    assert.deepEqual(calls.find(call => call.operation === "titles.generate")?.input, { text: definition.prompt, model: definition.target.model });
    assert.equal(calls.some(call => call.operation === "ensureSession"), false);
    const run = await automation.service.runNow(task.id);
    assert.equal(run.dispatch_state, "accepted");
    assert.deepEqual(calls.slice(calls.findIndex(call => call.operation === "ensureSession")), [
      { operation: "ensureSession", input: { session_id: run.session_id } },
      { operation: "sessions.permission.set", input: { session_id: run.session_id, permission_mode: "read-only" } },
      { operation: "models.update", input: { ...definition.target.model, session_id: run.session_id, remember_default: false } },
      { operation: "models.thinking.update", input: { level: "high", session_id: run.session_id, remember_default: false } },
      { operation: "enqueue", input: { session_id: run.session_id, turn_id: run.turn_id } },
    ]);
    await assert.rejects(automation.service.save({ definition: { ...definition, target: { ...definition.target, effort: "unsupported" } } }), /思考强度/);
    calls.length = 0;
    const defaultModel = await automation.service.save({ definition: { ...definition, name: "手写名称", target: { mode: "new", workspace_id: "ws", effort: "off" } } });
    const secondRun = await automation.service.runNow(defaultModel.id);
    assert.equal(secondRun.dispatch_state, "accepted");
    assert.equal(calls.some(call => ["titles.generate", "models.update", "sessions.permission.set"].includes(call.operation)), false);
    assert.deepEqual(calls.find(call => call.operation === "models.thinking.update")?.input, { level: "off", session_id: secondRun.session_id, remember_default: false });
    calls.length = 0;
    const permissionOnly = await automation.service.save({ definition: { ...definition, name: "权限测试", target: { mode: "new", workspace_id: "ws", permission_mode: "danger-full-access" } } });
    const thirdRun = await automation.service.runNow(permissionOnly.id);
    assert.equal(thirdRun.dispatch_state, "accepted");
    assert.deepEqual(calls.find(call => call.operation === "sessions.permission.set")?.input, { session_id: thirdRun.session_id, permission_mode: "danger-full-access" });

    calls.length = 0;
    permissionError = new Error("sessions.permission.set: fixture database is read-only");
    const failed = await automation.service.runNow(task.id);
    assert.equal(failed.dispatch_state, "failed");
    assert.equal(failed.error, permissionError.message);
    assert.deepEqual(calls.slice(calls.findIndex(call => call.operation === "ensureSession")).map(call => call.operation), ["ensureSession", "sessions.permission.set"]);
  } finally { await automation.close(); db.close(); }
}

async function verifyModelPreferenceScope() {
  const saved: unknown[][] = [];
  const model = { provider: "p", model: "m", credential_source: "local", thinking_state: { level: "high" } };
  const runtime = { isReady: true, dashboardCall: async () => model };
  const gateway: DesktopGateway = Object.assign(Object.create(DesktopGateway.prototype), {
    runtime, composition: {}, options: { config: { saveRuntimePreference: (...args: unknown[]) => saved.push(args) } },
  });
  await gateway.dashboardCall({ operation: "models.update", input: { provider: "p", model: "m", session_id: "chat", remember_default: false } });
  await gateway.dashboardCall({ operation: "models.thinking.update", input: { level: "high", session_id: "chat", remember_default: false } });
  assert.deepEqual(saved, []);
  await gateway.dashboardCall({ operation: "models.update", input: { provider: "p", model: "m", session_id: "chat" } });
  await gateway.dashboardCall({ operation: "models.thinking.update", input: { level: "high", session_id: "chat" } });
  assert.deepEqual(saved, [["p", "m", "high", "local"], ["p", "m", "high", "local"]]);
}

/** Automations work before agentcli is ready; everything else waits, and unhandled operations are forwarded. */
async function verifyReadinessOrder() {
  const forwarded: string[] = [];
  const automations = { call: async (rpc: { operation: string }) => ({ handled: rpc.operation }) };
  const runtime = { isReady: false, dashboardCall: async (rpc: { operation: string }) => { forwarded.push(rpc.operation); return {}; } };
  const gateway: DesktopGateway = Object.assign(Object.create(DesktopGateway.prototype), { automations, runtime, composition: { parts: {} } });
  assert.deepEqual(await gateway.dashboardCall({ operation: "automations.list", input: {} } as never), { handled: "automations.list" });
  await assert.rejects(gateway.dashboardCall({ operation: "sessions.rename", input: { session_id: "chat", title: "x" } }), /not ready/);
  runtime.isReady = true;
  await gateway.dashboardCall({ operation: "sessions.rename", input: { session_id: "chat", title: "x" } });
  assert.deepEqual(forwarded, ["sessions.rename"]);
}

async function verifyStopAdmissionFence() {
  const stopGate = Promise.withResolvers<void>();
  const fencedWith: boolean[] = [];
  const received: string[] = [];
  const automations = {
    service: { stop: () => stopGate.promise },
    call: async () => { received.push("automation"); return {}; },
    close: async () => {},
  };
  const runtime = {
    isReady: true,
    hasProcess: false,
    status: () => ({ state: "ready" }),
    dashboardCall: async (rpc: { operation: string }) => { received.push(rpc.operation); return {}; },
  };
  const composition = {
    parts: {
      scheduler: { beginUpdate: (allowBusy = false) => { fencedWith.push(allowBusy); return () => {}; } },
      conversations: { send: async () => { received.push("send"); } },
      lifecycle: {},
    },
    stop: async () => {},
  };
  const gateway: DesktopGateway = Object.assign(Object.create(DesktopGateway.prototype), {
    automations,
    runtime,
    composition,
    gatewayState: "ready",
    lastError: "",
    dashboardObservedRuntimeReady: true,
    options: {
      version: "test",
      paths: { resourceRoot: "", dataRoot: "" },
      config: { state: () => ({ workspace_root: "" }) },
      desktopLoggingStatus: () => ({}),
    },
  });

  const stopPromise = gateway.stop();
  assert.deepEqual(fencedWith, [true]);
  await assert.rejects(gateway.dashboardCall({ operation: "sessions.send", input: { session_id: "chat", text: "hi" } } as never),
    /Desktop Gateway is stopping/);
  await assert.rejects(gateway.dashboardCall({ operation: "automations.list", input: {} } as never),
    /Desktop Gateway is stopping/);
  assert.deepEqual(received, []);

  stopGate.resolve();
  await stopPromise;
  assert.equal(gateway.health().gateway, "stopped");
}

app.disableHardwareAcceleration();
app.setPath("userData", join(process.argv[2]!, "profile"));
app.whenReady().then(async () => {
  await verifyStop("running");
  await verifyStop("queued");
  await verifyTaskOptions();
  await verifyModelPreferenceScope();
  await verifyReadinessOrder();
  await verifyStopAdmissionFence();
  console.log("automation-stop-routing-passed");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
