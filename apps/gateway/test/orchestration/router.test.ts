import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentJob, InboundEvent, JsonObject, SessionWorkspaceRequest, WorkspaceContext } from "@lxe/protocol";
import { ChannelRegistry } from "../../src/channels/registry";
import { FakeChannelAdapter } from "../fake-channel";
import {
  SessionRouter,
  type RouterSchedulerPort,
  type StoragePort,
} from "../../src/orchestration/router";
import { SessionBindingStore } from "../../src/state/session-bindings";
import { SessionRuntimeState } from "../../src/state/session-state";
import type { RunHandle, SteeringMessage } from "../../src/orchestration/scheduler";
import { testWorkspace } from "../workspace";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const event = (overrides: Partial<InboundEvent> = {}): InboundEvent => ({
  platform: "feishu",
  event_type: "agent_message",
  user_input: "hello",
  user_id: "open-alice",
  conversation_id: "chat-1",
  is_group: false,
  message_id: "message-1",
  sender_nick: "Alice",
  response_route_id: "route-1",
  union_id: "union-alice",
  source: {
    platform: "feishu",
    chat_id: "chat-1",
    chat_type: "p2p",
    user_id: "open-alice",
    user_name: "Alice",
    extra: { bot_name: "Allowed" },
  },
  raw_data: { app_id: "app-allowed", union_id: "union-alice", opaque: "keep" },
  user_content_blocks: [],
  diagnostics: [],
  ...overrides,
});

class FakeStorage implements StoragePort {
  readonly ensured: SessionWorkspaceRequest[] = [];
  readonly routes: JsonObject[] = [];
  readonly sessions = new Map<string, WorkspaceContext>();

  async ensureSession(request: SessionWorkspaceRequest): Promise<void> {
    this.ensured.push(request);
    this.sessions.set(String(request.session_id), request.workspace);
  }
  async upsertResponseRoute(request: JsonObject): Promise<void> {
    this.routes.push(request);
  }
  async getSession(sessionId: string): Promise<{ session_id: string; source: JsonObject; workspace: typeof testWorkspace } | undefined> {
    const workspace = this.sessions.get(sessionId);
    return workspace ? { session_id: sessionId, source: {}, workspace } : undefined;
  }
}

class FakeScheduler implements RouterSchedulerPort {
  readonly jobs: Array<{ job: AgentJob; front: boolean }> = [];
  readonly stopped: string[] = [];
  readonly steered: Array<{ sessionId: string; message: SteeringMessage }> = [];
  readonly active = new Set<string>();
  readonly activeConversation = new Map<string, string>();
  readonly pending = new Map<string, number>();
  readonly deletingSessions = new Set<string>();
  readonly deletingSessionKeys = new Set<string>();
  acceptSteering = true;
  beforeEnqueue?: () => void | Promise<void>;

  async enqueue(value: AgentJob, options: { front?: boolean } = {}): Promise<void> {
    await this.beforeEnqueue?.();
    this.jobs.push({ job: value, front: Boolean(options.front) });
  }
  activeRun(sessionId: string): RunHandle | undefined {
    const conversationId = this.activeConversation.get(sessionId) ?? "chat-1";
    return this.active.has(sessionId) ? ({ originJob: { conversation_id: conversationId } } as unknown as RunHandle) : undefined;
  }
  hasInflightWork(sessionId: string): boolean {
    return this.active.has(sessionId) || (this.pending.get(sessionId) ?? 0) > 0;
  }
  isSessionDeletionFenced(sessionId: string): boolean {
    return this.deletingSessions.has(sessionId);
  }
  isSessionKeyDeletionFenced(sessionKey: string): boolean {
    return this.deletingSessionKeys.has(sessionKey);
  }
  clearPending(sessionId: string): number {
    const count = this.pending.get(sessionId) ?? 0;
    this.pending.delete(sessionId);
    return count;
  }
  async requestStop(sessionId: string): Promise<boolean> {
    if (!this.active.has(sessionId)) return false;
    this.stopped.push(sessionId);
    return true;
  }
  async steerActive(sessionId: string, message: SteeringMessage): Promise<boolean> {
    if (!this.active.has(sessionId) || !this.acceptSteering) return false;
    this.steered.push({ sessionId, message });
    return true;
  }
}

const setup = (defaultWorkspace: () => WorkspaceContext = () => testWorkspace) => {
  const root = mkdtempSync(join(tmpdir(), "lxe-router-"));
  roots.push(root);
  let idIndex = 0;
  const ids = ["session-1", "job-1", "event-1", "session-2", "job-2", "event-2"];
  const id = () => ids[idIndex++] ?? `id-${idIndex}`;
  const bindings = new SessionBindingStore(join(root, "sessions.json"), {
    id,
    now: () => "2026-01-01T00:00:00+00:00",
  });
  const storage = new FakeStorage();
  const scheduler = new FakeScheduler();
  const channel = new FakeChannelAdapter("feishu");
  const channels = new ChannelRegistry();
  channels.register(channel);
  const state = new SessionRuntimeState();
  const router = new SessionRouter({
    bindings,
    storage,
    scheduler,
    channels,
    state,
    id,
    defaultWorkspace,
  });
  return { router, bindings, storage, scheduler, channel, state };
};

describe("SessionRouter normal routes", () => {
  test("does not recreate a binding while its previous session is being deleted", async () => {
    const { router, storage, scheduler } = setup();
    scheduler.deletingSessionKeys.add("agent:main:feishu:personal");
    await expect(router.routeMessage(event())).rejects.toThrow("session binding is being deleted");
    expect(storage.ensured).toEqual([]);
    expect(scheduler.jobs).toEqual([]);
  });

  test("accepts users without a local bot or union-id allowlist", async () => {
    const open = setup();
    const decision = await open.router.routeMessage(event({
      user_id: "open-new-user",
      union_id: "union-new-user",
      raw_data: { app_id: "previously-unknown", union_id: "union-new-user" },
    }));
    expect(decision.route_kind).toBe("agent_message");
    expect(open.storage.ensured).toHaveLength(1);
    expect(open.scheduler.jobs).toHaveLength(1);
  });

  test("creates source/context, ensures a binding, and constructs the exact AgentJob", async () => {
    const { router, storage, scheduler } = setup();
    scheduler.beforeEnqueue = () => {
      expect(storage.routes).toEqual([
        expect.objectContaining({
          response_route_id: "route-1",
          conversation_id: "chat-1",
          message_id: "message-1",
          source: expect.objectContaining({ user_id: "open-alice" }),
        }),
      ]);
    };
    const decision = await router.routeMessage(event());

    expect(decision).toEqual({
      route_kind: "agent_message",
      platform: "feishu",
    });
    expect(storage.ensured).toHaveLength(1);
    expect(scheduler.jobs).toHaveLength(1);
    expect(scheduler.jobs[0]?.job).toEqual({
      job_id: "job-1",
      session_id: "session-1",
      session_key: "agent:main:feishu:personal",
      response_route_id: "route-1",
      user_id: "open-alice",
      conversation_id: "chat-1",
      is_group: false,
      message_id: "message-1",
      user_input: "[来自飞书私聊]\nhello",
      job_kind: "turn",
      sender_nick: "Alice",
      source: {
        platform: "feishu",
        chat_id: "chat-1",
        chat_type: "dm",
        user_id: "open-alice",
        user_name: "Alice",
        extra: { bot_name: "Allowed" },
      },
      raw_data: {
        app_id: "app-allowed",
        union_id: "union-alice",
        opaque: "keep",
        session_key: "agent:main:feishu:personal",
        source: {
          platform: "feishu",
          chat_id: "chat-1",
          chat_type: "dm",
          user_id: "open-alice",
          user_name: "Alice",
          extra: { bot_name: "Allowed" },
        },
      },
      user_content_blocks: [],
      diagnostics: [],
      workspace: testWorkspace,
    });
  });

  test("queues a message on its own route when steering is unavailable", async () => {
    const { router, bindings, scheduler } = setup();
    await router.routeMessage(event());
    const sessionId = bindings.get("agent:main:feishu:personal")!.session_id;
    scheduler.jobs.length = 0;
    scheduler.active.add(sessionId);
    scheduler.acceptSteering = false;

    await router.routeMessage(event({ message_id: "message-2", response_route_id: "route-2" }));

    expect(scheduler.jobs).toHaveLength(1);
    expect(scheduler.jobs[0]?.job.raw_data.system_events).toBeUndefined();
    expect(scheduler.jobs[0]?.job).toMatchObject({
      session_id: sessionId, message_id: "message-2", response_route_id: "route-2",
    });
  });

  test("refreshes an existing session on the next user message", async () => {
    const { router, storage } = setup();
    await router.routeMessage(event());
    await router.routeMessage(event({ message_id: "message-2", response_route_id: "route-2" }));
    expect(storage.ensured).toHaveLength(2);
  });

  test("keeps an existing session on its workspace while clear uses the latest default", async () => {
    let currentWorkspace: WorkspaceContext = testWorkspace;
    const setupValue = setup(() => currentWorkspace);
    await setupValue.router.routeMessage(event());
    const firstSession = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    expect(setupValue.scheduler.jobs.at(-1)?.job.workspace).toEqual(testWorkspace);

    currentWorkspace = {
      ...testWorkspace,
      directory: join(testWorkspace.worktree, "new-default"),
    };
    await setupValue.router.routeMessage(event({ message_id: "message-2", response_route_id: "route-2" }));
    expect(setupValue.scheduler.jobs.at(-1)?.job.workspace).toEqual(testWorkspace);

    await setupValue.router.routeMessage(event({ user_input: "/clear", message_id: "clear-message" }));
    const secondSession = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    expect(secondSession).not.toBe(firstSession);
    expect(setupValue.storage.ensured.at(-1)?.workspace).toEqual(currentWorkspace);
    await setupValue.router.routeMessage(event({ message_id: "message-3", response_route_id: "route-3" }));
    expect(setupValue.scheduler.jobs.at(-1)?.job.workspace).toEqual(currentWorkspace);
  });

  test("recreates a missing persisted session when a binding still exists", async () => {
    const { router, bindings, storage } = setup();
    await router.routeMessage(event());
    const sessionId = bindings.get("agent:main:feishu:personal")!.session_id;
    storage.sessions.delete(sessionId);
    await router.routeMessage(event({ message_id: "message-2", response_route_id: "route-2" }));
    expect(storage.ensured).toHaveLength(2);
  });
});

describe("SessionRouter controls and steering", () => {
  test.each([
    ["/stop", "当前没有正在执行的回复。"],
    ["/steer", "当前没有会话。发消息开始对话后再用 /steer 切换实时插话模式。"],
  ])("treats a stale binding as no session for %s", async (command: string, feedback: string) => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    const sessionId = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    setupValue.storage.sessions.delete(sessionId);
    setupValue.scheduler.active.add(sessionId);

    await setupValue.router.routeMessage(event({ user_input: command }));
    expect(setupValue.channel.outbound.at(-1)?.payload.markdown).toBe(feedback);
    expect(setupValue.scheduler.stopped).toEqual([]);
    expect(setupValue.state.isSteeringEnabled(sessionId)).toBe(false);
  });

  test("rotates a stale binding on clear", async () => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    const sessionId = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    setupValue.storage.sessions.delete(sessionId);
    setupValue.scheduler.active.add(sessionId);

    await setupValue.router.routeMessage(event({ user_input: "/clear" }));
    const rotated = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    expect(rotated).not.toBe(sessionId);
    expect(setupValue.storage.ensured).toHaveLength(2);
    expect(setupValue.channel.outbound.at(-1)?.payload.markdown).toBe("已创建新会话。");
  });

  test("accepts full-width stop and reports no bound session", async () => {
    const { router, channel } = setup();
    const decision = await router.routeMessage(event({ user_input: "／STOP now" }));
    expect(decision.route_kind).toBe("agent_control");
    expect(channel.outbound[0]?.payload).toEqual({ markdown: "当前没有正在执行的回复。" });
  });

  test("stop clears queued work and cancels the active run", async () => {
    const { router, bindings, scheduler, channel } = setup();
    await router.routeMessage(event());
    const sessionId = bindings.get("agent:main:feishu:personal")!.session_id;
    scheduler.active.add(sessionId);
    scheduler.pending.set(sessionId, 2);

    await router.routeMessage(event({ user_input: "/stop", message_id: "stop-message" }));
    expect(scheduler.stopped).toEqual([sessionId]);
    expect(scheduler.pending.has(sessionId)).toBe(false);
    expect(channel.outbound.at(-1)?.payload).toEqual({
      markdown: "已停止当前回复。",
    });
  });

  test("stop clears queued work when there is no active run", async () => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    const sessionId = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    setupValue.scheduler.pending.set(sessionId, 2);
    await expect(setupValue.router.routeMessage(event({ user_input: "/stop" }))).resolves.toBeDefined();
    expect(setupValue.channel.outbound.at(-1)?.payload.markdown).toContain("已停止当前回复");
    expect(setupValue.scheduler.stopped).toEqual([]);
    expect(setupValue.scheduler.pending.has(sessionId)).toBe(false);
  });

  test("clear refuses inflight work then rotates and ensures a new session", async () => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    const sessionId = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    setupValue.scheduler.active.add(sessionId);
    await setupValue.router.routeMessage(event({ user_input: "/clear" }));
    expect(setupValue.channel.outbound.at(-1)?.payload).toEqual({
      markdown: "当前有进行中的回复，暂不创建新会话。",
    });
    expect(setupValue.storage.ensured).toHaveLength(1);

    setupValue.scheduler.active.clear();
    await setupValue.router.routeMessage(event({ user_input: "/clear" }));
    expect(setupValue.storage.ensured).toHaveLength(2);
    expect(setupValue.bindings.get("agent:main:feishu:personal")!.session_id).not.toBe(sessionId);
    expect(setupValue.channel.outbound.at(-1)?.payload).toEqual({ markdown: "已创建新会话。" });
  });

  test("toggles steering, injects plain text into active runtime, and queues attachments", async () => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    const sessionId = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    await setupValue.router.routeMessage(event({ user_input: "/steer" }));
    expect(setupValue.state.isSteeringEnabled(sessionId)).toBe(true);
    setupValue.scheduler.active.add(sessionId);

    const steered = await setupValue.router.routeMessage(
      event({ user_input: "new direction", message_id: "steer-message" }),
    );
    expect(steered.route_kind).toBe("agent_steer");
    expect(setupValue.scheduler.steered).toEqual([
      {
        sessionId,
        message: {
          text: "[来自飞书私聊]\nnew direction",
          response_route_id: "route-1",
          message_id: "steer-message",
        },
      },
    ]);
    expect(setupValue.channel.outbound.at(-1)?.payload).toEqual({
      markdown: "收到，已插入当前任务，我会在下一步处理你的最新指令。",
    });

    const queued = await setupValue.router.routeMessage(
      event({
        user_input: "see file",
        message_id: "file-message",
        user_content_blocks: [{ type: "image", file_key: "file-1" }],
      }),
    );
    expect(queued.route_kind).toBe("agent_message");
    expect(setupValue.scheduler.jobs.at(-1)?.job.user_content_blocks).toEqual([
      { type: "text", text: "[来自飞书私聊]" },
      { type: "image", file_key: "file-1" },
    ]);

    const diagnostic = {
      type: "operation_failure" as const,
      provider: "feishu",
      operation: "quoted_message_read",
      stage: "quote_lookup",
      error_name: "Error",
      observed_error: "actual lookup failure",
      redacted: false,
      truncated: false,
      cause_known: false,
    };
    const diagnosed = await setupValue.router.routeMessage(event({
      user_input: "keep this body",
      message_id: "diagnostic-message",
      diagnostics: [diagnostic],
    }));
    expect(diagnosed.route_kind).toBe("agent_message");
    expect(setupValue.scheduler.steered).toHaveLength(1);
    expect(setupValue.scheduler.jobs.at(-1)?.job).toMatchObject({
      user_input: "[来自飞书私聊]\nkeep this body",
      diagnostics: [diagnostic],
    });
  });

  test("queues plain text when an active run closes before steering is accepted", async () => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    const sessionId = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    await setupValue.router.routeMessage(event({ user_input: "/steer" }));
    setupValue.scheduler.active.add(sessionId);
    setupValue.scheduler.acceptSteering = false;

    const result = await setupValue.router.routeMessage(
      event({ user_input: "queue instead", message_id: "closing-message" }),
    );
    expect(result.route_kind).toBe("agent_message");
    expect(setupValue.scheduler.jobs.at(-1)?.job.user_input).toBe("[来自飞书私聊]\nqueue instead");
  });

  test("never steers a run that is answering in another chat", async () => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    const sessionId = setupValue.bindings.get("agent:main:feishu:personal")!.session_id;
    await setupValue.router.routeMessage(event({ user_input: "/steer" }));
    setupValue.scheduler.active.add(sessionId);
    setupValue.scheduler.activeConversation.set(sessionId, "group-1");

    const result = await setupValue.router.routeMessage(
      event({ user_input: "from my private chat", message_id: "other-chat-message" }),
    );
    expect(result.route_kind).toBe("agent_message");
    expect(setupValue.scheduler.steered).toEqual([]);
    expect(setupValue.scheduler.jobs.at(-1)?.job.user_input).toBe("[来自飞书私聊]\nfrom my private chat");
  });
});

test("team attachments use the same named group label in both text and content blocks", async () => {
  const { router, scheduler } = setup();
  await router.routeMessage(event({
    conversation_id: "oc_ops", is_group: true, sender_nick: "小林",
    user_content_blocks: [{ type: "image", file_key: "img" }],
    source: { platform: "feishu", chat_id: "oc_ops", chat_type: "group", user_id: "ou_sender",
      extra: { bot_app_id: "cli_team", feishu_role: "team", chat_name: "运营部" } },
  }));
  const job = scheduler.jobs[0]!.job;
  const label = "[来自飞书群聊「运营部」 发送人=小林：群成员都能看到回复，不要透露私聊或其他聊天中的内容]";
  expect(job.user_input).toBe(label + "\nhello");
  expect(job.user_content_blocks).toEqual([{ type: "text", text: label }, { type: "image", file_key: "img" }]);
  expect(job.session_key).toBe("agent:main:feishu:team:cli_team:group:oc_ops");
});

describe("SessionRouter personal session", () => {
  test("puts private chats, groups and threads into one session and labels each source", async () => {
    const setupValue = setup();
    await setupValue.router.routeMessage(event());
    await setupValue.router.routeMessage(event({
      conversation_id: "group-1",
      is_group: true,
      message_id: "group-message",
      response_route_id: "route-2",
      user_input: "in the group",
      user_content_blocks: [{ type: "text", text: "in the group" }, { type: "image", file_key: "file-2" }],
      source: { platform: "feishu", chat_id: "group-1", chat_type: "group", user_id: "open-alice", thread_id: "thread-1" },
    }));

    expect(Object.keys(setupValue.bindings.loadAll())).toEqual(["agent:main:feishu:personal"]);
    const [first, second] = setupValue.scheduler.jobs.map(({ job }) => job);
    expect(second?.session_id).toBe(first?.session_id);
    expect(second?.response_route_id).toBe("route-2");
    const groupLabel = "[来自飞书群聊 chat_id=group-1：群成员都能看到回复，不要透露私聊或其他聊天中的内容]";
    expect(second?.user_input).toBe(`${groupLabel}\nin the group`);
    expect(second?.user_content_blocks).toEqual([
      { type: "text", text: `${groupLabel}\nin the group` },
      { type: "image", file_key: "file-2" },
    ]);
    expect(setupValue.storage.ensured).toHaveLength(2);
    expect(setupValue.storage.ensured[1]).toMatchObject({ session_id: first?.session_id });
  });
});
