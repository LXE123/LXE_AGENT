import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { SessionStatusStore } from "../../../../packages/agent/runtime/src/state/session-status-store";
import type { SessionStatusRequest } from "@lxe/protocol/session-status";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentJob, InboundEvent, JsonObject } from "@lxe/protocol";
import { FakeChannelAdapter } from "../fake-channel";
import { createDirectGatewayComposition } from "../../src/orchestration/composition";
import { loadFeishuConfig } from "../../src/channels/feishu/config";
import { snapshotMessageEvent } from "../../src/channels/feishu/inbound";
import { IngressClosedError } from "../../src/orchestration/lifecycle";
import { ProcessAgentRuntime } from "../../src/orchestration/process-runtime";
import { testWorkspace, workspaceFor } from "../workspace";

const roots: string[] = [];
const processRuntimes: ProcessAgentRuntime[] = [];
afterEach(async () => {
  await Promise.allSettled(processRuntimes.splice(0).map((runtime) => runtime.stop()));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const job = (): AgentJob => ({
  job_id: "j1", session_id: "s1", session_key: "key", response_route_id: "r1",
  user_id: "u1", conversation_id: "c1", is_group: false, message_id: "m1",
  user_input: "hello", job_kind: "turn", sender_nick: "Tester",
  source: { platform: "test", chat_id: "c1" }, raw_data: {}, user_content_blocks: [],
  diagnostics: [],
  workspace: testWorkspace,
});

const inboundEvent = (): InboundEvent => ({
  platform: "test",
  event_type: "message",
  user_input: "hello",
  user_id: "union-test",
  conversation_id: "chat",
  is_group: false,
  message_id: "message",
  sender_nick: "Tester",
  response_route_id: "route",
  union_id: "union-test",
  source: {},
  raw_data: {},
  user_content_blocks: [],
  diagnostics: [],
});

const storage = () => ({
  ensureSession: async () => undefined,
  upsertResponseRoute: async () => undefined,
  getSession: async () => ({ session_id: "s1", source: { platform: "test" }, workspace: testWorkspace }),
  getResponseRoute: async () => undefined,
  patchResponseRoute: async () => undefined,
});

const waitFor = async (condition: () => boolean): Promise<void> => {
  const deadline = Date.now() + 1_000;
  while (!condition() && Date.now() < deadline) await Bun.sleep(0);
};

const resourcePaths = (root: string) => ({
  skillsRoot: join(root, "skills"),
  userSkillsRoot: join(root, "user-skills"),
  llmConfigRoot: join(root, "config", "llm"),
});

describe("direct Gateway composition", () => {
  test("a configured Feishu channel gets an owner check stored beside the session bindings", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-feishu-owner-composition-"));
    roots.push(root);
    const runtime = {
      isReady: false,
      start: async () => undefined,
      stop: async () => undefined,
      runTurn: async () => { throw new Error("unused"); },
    };
    const withoutFeishu = createDirectGatewayComposition({
      projectRoot: root, defaultWorkspace: () => testWorkspace,
      bindingsPath: join(root, "db", "sessions.json"), storage: storage(), runtime,
    });
    expect(withoutFeishu.parts.feishu).toBeUndefined();

    const composition = createDirectGatewayComposition({
      projectRoot: root, defaultWorkspace: () => testWorkspace,
      bindingsPath: join(root, "db", "sessions.json"), storage: storage(), runtime,
      feishu: [{
        config: loadFeishuConfig({ FEISHU_APP_ID: "cli_test", FEISHU_APP_SECRET: "secret" }),
        imageProcessor: { process: async () => { throw new Error("unused"); } },
      }],
    });
    const owner = composition.parts.feishu!.get("cli_test")!.owner;
    const { code } = owner.startPairing();
    const pairing = snapshotMessageEvent({
      event: {
        sender: { sender_id: { open_id: "ou_owner_0001" } },
        message: { message_type: "text", content: JSON.stringify({ text: code }), chat_type: "p2p", chat_id: "oc_chat", message_id: "om_pair" },
      },
    })!;
    expect(owner.decide(pairing)).toMatchObject({ reason: "pairing_completed" });
    expect(JSON.parse(readFileSync(join(root, "db", "feishu-owner-cli_test.json"), "utf8"))).toMatchObject({
      app_id: "cli_test", open_id: "ou_owner_0001",
    });
  });

  test("execution rejection becomes one authoritative failed turn for non-desktop sources", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-status-composition-"));
    roots.push(root);
    const db = new Database(":memory:");
    SessionStatusStore.migrate(db);
    const store = new SessionStatusStore(db);
    const errors: string[] = [];
    let ready = false;
    const composition = createDirectGatewayComposition({
      projectRoot: root, defaultWorkspace: () => testWorkspace,
      bindingsPath: join(root, "sessions.json"), storage: storage(),
      onRunFailure: (_handle, error) => errors.push(error.message),
      runtime: {
        get isReady() { return ready; },
        start: async () => { ready = true; }, stop: async () => { ready = false; },
        sessionStatus: async (request: SessionStatusRequest) => store.request(request),
        runTurn: async () => { throw new Error("fixture actual execution failure"); },
      },
    });
    try {
      await composition.start();
      await composition.parts.scheduler.enqueue(job());
      await waitFor(() => !composition.parts.scheduler.hasInflightJobs());
      const snapshot = await composition.parts.sessionStatus!.list(["s1"]);
      expect(snapshot.items[0]!.state).toBe("error");
      expect(snapshot.items[0]!.result?.turn_id).toBe("j1");
      expect(errors).toEqual(["fixture actual execution failure"]);
    } finally { await composition.stop(); db.close(); }
  });
  test("runs and completes a turn in-process while preserving lifecycle ordering", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-direct-"));
    roots.push(root);
    const order: string[] = [];
    class OrderedChannel extends FakeChannelAdapter {
      override async start(): Promise<void> {
        order.push("channel:start");
        await super.start();
      }
      override async stop(): Promise<void> {
        order.push("channel:stop");
        await super.stop();
      }
    }
    const channel = new OrderedChannel("test");
    let runtimeReady = false;
    const runtime = {
      get isReady() { return runtimeReady; },
      start: async () => { runtimeReady = true; order.push("runtime:start"); },
      stop: async () => { runtimeReady = false; order.push("runtime:stop"); },
      runTurn: async () => {
        order.push("runtime:turn");
        return {
          status: "completed" as const,
          reply: "done",
          input_tokens: 1,
          output_tokens: 1,
          tool_calls: 0,
          remaining_steering: [],
        };
      },
    };
    const composition = createDirectGatewayComposition({
      projectRoot: root,
      defaultWorkspace: () => testWorkspace,
      bindingsPath: join(root, "sessions.json"),
      storage: storage(),
      runtime,
      channels: [channel],
    });

    await composition.start();
    await composition.parts.scheduler.enqueue(job());
    const deadline = Date.now() + 1_000;
    while (composition.parts.scheduler.hasInflightJobs() && Date.now() < deadline) await Bun.sleep(0);
    expect(composition.parts.scheduler.hasInflightJobs()).toBe(false);
    expect(order.slice(0, 2)).toEqual(["runtime:start", "channel:start"]);
    await composition.stop();
    expect(order).toContain("runtime:stop");
  });

  test("requeues remaining steering returned in the run outcome", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-direct-"));
    roots.push(root);
    const jobs: AgentJob[] = [];
    let runtimeReady = false;
    const runtime = {
      get isReady() { return runtimeReady; },
      start: async () => { runtimeReady = true; },
      stop: async () => { runtimeReady = false; },
      runTurn: async (value: AgentJob) => {
        jobs.push(value);
        return {
          status: "completed" as const,
          reply: "done",
          input_tokens: 1,
          output_tokens: 1,
          tool_calls: 0,
          remaining_steering: jobs.length === 1
            ? [{ text: "follow up", response_route_id: "route-2", message_id: "m-2" }]
            : [],
        };
      },
    };
    const composition = createDirectGatewayComposition({
      projectRoot: root,
      defaultWorkspace: () => testWorkspace,
      bindingsPath: join(root, "sessions.json"),
      storage: storage(),
      runtime,
    });

    await composition.start();
    await composition.parts.scheduler.enqueue(job());
    await waitFor(() => jobs.length >= 2);

    expect(jobs).toHaveLength(2);
    expect(jobs[1]?.user_input).toBe("follow up");
    expect(jobs[1]?.response_route_id).toBe("route-2");
    expect(jobs[1]?.message_id).toBe("m-2");
    await waitFor(() => !composition.parts.scheduler.hasInflightJobs());
    await composition.stop();
  });

  test("selects the current adapter's stream policy for each turn in the same session", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-channel-stream-"));
    roots.push(root);
    const received: AgentJob[] = [];
    const composition = createDirectGatewayComposition({
      projectRoot: root, defaultWorkspace: () => testWorkspace, storage: storage(),
      bindingsPath: join(root, "sessions.json"),
      channels: [
        { platform: "custom", responseStream: { tool_use_mode: "off" }, handleOutbound: async () => {} },
        new FakeChannelAdapter("plain"),
      ],
      runtime: {
        isReady: true, start: async () => {}, stop: async () => {},
        runTurn: async value => {
          received.push(value);
          return { status: "completed", reply: "ok", input_tokens: 1, output_tokens: 1, tool_calls: 0, remaining_steering: [] };
        },
      },
    });
    try {
      await composition.start();
      for (const platform of ["custom", "desktop", "plain"]) {
        await composition.parts.scheduler.enqueue({
          ...job(), job_id: platform, source: { platform }, response_stream: { tool_use_mode: "on" },
        });
        await waitFor(() => !composition.parts.scheduler.hasInflightJobs());
      }
      expect(received.map(value => value.response_stream)).toEqual([
        { tool_use_mode: "off" }, { tool_use_mode: "full" }, undefined,
      ]);
    } finally { await composition.stop(); }
  });

  test("uses the Runtime port as the live readiness source for ingress, health, and dispatch", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-direct-readiness-"));
    roots.push(root);
    const channel = new FakeChannelAdapter("test");
    const jobs: AgentJob[] = [];
    let runtimeReady = false;
    const runtime = {
      get isReady() { return runtimeReady; },
      start: async () => { runtimeReady = true; },
      stop: async () => { runtimeReady = false; },
      runTurn: async (value: AgentJob) => {
        jobs.push(value);
        return {
          status: "completed" as const,
          reply: "done",
          input_tokens: 1,
          output_tokens: 1,
          tool_calls: 0,
          remaining_steering: [],
        };
      },
    };
    const composition = createDirectGatewayComposition({
      projectRoot: root,
      defaultWorkspace: () => testWorkspace,
      bindingsPath: join(root, "sessions.json"),
      storage: storage(),
      runtime,
      channels: [channel],
    });

    await composition.start();
    runtimeReady = false;
    composition.syncRuntimeReadiness();

    expect(await composition.health()).toMatchObject({
      ready: false,
      runtime: { ready: false },
    });
    await expect(channel.inboundSink!(inboundEvent())).rejects.toBeInstanceOf(IngressClosedError);

    await composition.parts.scheduler.enqueue(job());
    await Bun.sleep(10);
    expect(jobs).toHaveLength(0);
    expect(composition.parts.scheduler.hasInflightJobs()).toBe(true);

    runtimeReady = true;
    composition.syncRuntimeReadiness();
    await waitFor(() => jobs.length === 1 && !composition.parts.scheduler.hasInflightJobs());
    expect(jobs).toHaveLength(1);
    await composition.stop();
  });

  test("fails startup when Runtime start resolves without becoming ready", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-direct-not-ready-"));
    roots.push(root);
    const runtime = {
      isReady: false,
      start: async () => undefined,
      stop: async () => undefined,
      runTurn: async () => ({
        status: "completed" as const,
        reply: "",
        input_tokens: 0,
        output_tokens: 0,
        tool_calls: 0,
        remaining_steering: [],
      }),
    };
    const composition = createDirectGatewayComposition({
      projectRoot: root,
      defaultWorkspace: () => testWorkspace,
      bindingsPath: join(root, "sessions.json"),
      storage: storage(),
      runtime,
    });

    await expect(composition.start()).rejects.toThrow("runtime is not ready");
    expect(await composition.health()).toMatchObject({
      ready: false,
      runtime: { ready: false },
    });
  });

  test("keeps composition health synchronized while the agent process crashes and recovers", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-direct-process-readiness-"));
    roots.push(root);
    const crashMarker = join(root, "crashed.once");
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const channel = new FakeChannelAdapter("test");
    let composition: ReturnType<typeof createDirectGatewayComposition> | undefined;
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: { ...process.env, FAKE_AGENT_CRASH_MARKER: crashMarker },
      ...resourcePaths(process.cwd()),
      dataRoot: root,
      legacyWorkspace: workspaceFor(root),
      requestTimeoutMs: 2_000,
      restartDelaysMs: [100],
      onStatus: () => composition?.syncRuntimeReadiness(),
    });
    processRuntimes.push(runtime);
    composition = createDirectGatewayComposition({
      projectRoot: root,
      defaultWorkspace: () => workspaceFor(root),
      bindingsPath: join(root, "sessions.json"),
      storage: storage(),
      runtime,
      channels: [channel],
    });

    await composition.start();
    expect((await composition.health()).ready).toBe(true);

    await expect(runtime.dashboardCall({ operation: "models.list", input: {} })).rejects.toThrow("exited");
    expect(await composition.health()).toMatchObject({
      ready: false,
      runtime: { ready: false },
    });
    await expect(channel.inboundSink!(inboundEvent())).rejects.toBeInstanceOf(IngressClosedError);

    await waitFor(() => runtime.isReady);
    expect(await composition.health()).toMatchObject({
      ready: true,
      runtime: { ready: true },
    });
    await composition.stop();
  });

  test("session bindings default to the data root, not to the lxeskill database location", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-bindings-composition-"));
    roots.push(root);
    const composition = createDirectGatewayComposition({
      projectRoot: join(root, "project"), defaultWorkspace: () => testWorkspace, storage: storage(),
      environment: { LXE_DATA_ROOT: root, LXE_SQLITE_DB_PATH: join(root, "elsewhere", "business.sqlite3") },
      runtime: { isReady: true, start: async () => undefined, stop: async () => undefined, runTurn: async () => { throw new Error("not started"); } },
    });
    expect(composition.parts.bindings.path).toBe(join(root, "db", "sessions.json"));
  });
});
