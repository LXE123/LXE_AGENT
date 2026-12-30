import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AgentJob, JsonObject } from "@lxe/protocol";
import { createDirectGatewayComposition } from "../../../src/orchestration/composition";
import { loadFeishuConfig } from "../../../src/channels/feishu/config";
import type { FeishuBotOptions } from "../../../src/channels/feishu/channel";
import type { FeishuMediaApi } from "../../../src/channels/feishu/media";
import type { FeishuSdkCallbacks } from "../../../src/channels/feishu/sdk";
import type { ResponseRouteRecord } from "../../../src/state/models";
import { testWorkspace } from "../../workspace";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

function bot(appId: string, secret = "s", messageGet?: FeishuMediaApi["request"]) {
  const calls: string[] = [];
  const groupNames = { oc_group: "One", oc_two: "Two" };
  let callbacks!: FeishuSdkCallbacks;
  const settings: FeishuBotOptions = {
    role: appId === "cli_b" ? "team" : "personal",
    config: loadFeishuConfig({ FEISHU_APP_ID: appId, FEISHU_APP_SECRET: secret,
      FEISHU_TOOL_USE_MODE: appId === "cli_a" ? "off" : "full" }),
    stopTimeoutMs: 5,
    imageProcessor: { process: async () => { throw new Error("unused"); } },
    sdkFactory: handlers => {
      callbacks = handlers;
      return {
        probeBotIdentity: async () => ({ openId: "ou_" + appId, name: appId }),
        connection: {
          start: async () => {
            calls.push("start");
            if (secret === "bad") throw new Error("fixture refused");
            handlers.onReady();
          },
          stop: async () => { calls.push("stop"); },
          status: () => ({ state: "connected" }),
        },
        api: {
          request: async (_method, path, options): Promise<JsonObject> => {
            calls.push(path);
            if (messageGet && _method === "GET" && path.startsWith("/im/v1/messages/")) return messageGet(_method, path, options);
            if (path === "/im/v1/chats") return { code: 0, data: options?.query?.page_token === "next"
              ? { items: [{ chat_id: "oc_two", name: groupNames.oc_two }], has_more: false }
              : { items: [{ chat_id: "oc_group", name: groupNames.oc_group }], has_more: true, page_token: "next" } };
            return { code: 0 };
          },
          upload: async () => { calls.push("upload"); return "key"; },
        },
        reactions: { add: async id => { calls.push("typing:" + id); return "reaction"; }, remove: async () => {} },
        cardkit: {
          createCardEntity: async () => ({ code: 0, data: { card_id: "card-1" } }),
          streamCardContent: async () => ({ code: 0 }),
          updateCard: async () => ({ code: 0 }),
          setStreamingMode: async () => ({ code: 0 }),
          sendCardByReference: async ({ sourceMessageId }) => {
            calls.push("card:" + sourceMessageId);
            return { code: 0, data: { message_id: "sent" } };
          },
        },
      };
    },
  };
  return { calls, settings, groupNames, get callbacks() { return callbacks; },
    send: (id: string, text: string, sender: string, group: boolean | string = false, mention = true) => callbacks.onMessage({
      app_id: appId, sender: { sender_type: "user", sender_id: { open_id: sender } },
      message: {
        message_type: "text", message_id: id, chat_type: group ? "group" : "p2p", chat_id: typeof group === "string" ? group : group ? "oc_group" : "oc_dm",
        content: JSON.stringify({ text: group ? "@_user_1 " + text : text }),
        mentions: group && mention ? [{ key: "@_user_1", id: { open_id: "ou_" + appId }, name: appId }] : [],
      },
    }),
  };
}

function fixture(...bots: ReturnType<typeof bot>[]) {
  const root = mkdtempSync(join(tmpdir(), "lxe-feishu-bots-"));
  const jobs: AgentJob[] = [];
  const routes = new Map<string, ResponseRouteRecord>();
  const failures: string[] = [];
  const composition = createDirectGatewayComposition({
    onRunFailure: (_handle, error) => { failures.push(error.message); },
    projectRoot: root, bindingsPath: join(root, "sessions.json"), defaultWorkspace: () => testWorkspace,
    feishu: bots.map(bot => bot.settings),
    storage: {
      ensureSession: async () => {},
      getSession: async id => ({ session_id: id, source: { platform: "feishu" }, workspace: testWorkspace }),
      upsertResponseRoute: async data => {
        const id = String(data.response_route_id);
        routes.set(id, {
          response_route_id: id, platform: "feishu", platform_message_id: null,
          owner_user_id: String(data.user_id), conversation_id: String(data.conversation_id), conversation_type: String(data.conversation_type),
          sender_nick: String(data.sender_nick), created_at: null, updated_at: null,
          extra_data: { ...data.extra_data as JsonObject, source_message_id: data.message_id! },
        });
      },
      getResponseRoute: async id => routes.get(id), patchResponseRoute: async () => {},
    },
    runtime: {
      isReady: true, start: async () => {}, stop: async () => {},
      runTurn: async job => {
        jobs.push(job);
        return { status: "completed", reply: "done", input_tokens: 1, output_tokens: 1, tool_calls: 0, remaining_steering: [] };
      },
    },
  });
  cleanup.push(async () => { await composition.stop(); rmSync(root, { recursive: true, force: true }); });
  const channel = composition.parts.feishu!;
  const deliver = (job: AgentJob, action = "send_message") => channel.handleOutbound({
    platform: "feishu", response_route_id: job.response_route_id, action,
    payload: { markdown: "reply", operation: "start", path: join(root, "sessions.json") },
    event_id: "ev", turn_id: job.job_id, session_id: job.session_id,
  });
  const frame = (job: AgentJob, state: "delta" | "final", seq: number) => channel.handleOutbound({
    platform: "feishu", response_route_id: job.response_route_id, action: "stream_message",
    payload: { stream_type: "final_answer", state, seq, content: "reply" },
    event_id: "ev-" + job.job_id, turn_id: job.job_id, session_id: job.session_id,
  });
  return { root, composition, channel, jobs, routes, deliver, failures, frame };
}

test("personal history stays separate from admin DMs and group turns, deliveries and controls", async () => {
  const a = bot("cli_a"), b = bot("cli_b");
  const { composition, jobs, routes, deliver, channel } = fixture(a, b);
  await composition.start();
  expect(() => channel.get()).toThrow("请选择");
  const pair = (id: string) => channel.get(id)!.owner.startPairing().code;
  const codeA = pair("cli_a"), codeB = pair("cli_b");
  await a.send("pair", codeA, "alice");
  expect(channel.get("cli_b")!.owner.status().paired).toBeFalse();
  await b.send("pair", codeB, "bob");
  await b.send("not-owner", "test", "alice");
  await b.send("no-grant", "test", "bob", true);
  await a.send("not-owner", "test", "bob", true);
  const groups = channel.get("cli_b")!.groups!;
  await groups.update("oc_group", true);
  expect(jobs).toHaveLength(0);
  await Promise.all([a.send("same", "dm", "alice"), b.send("same", "dm", "bob")]);
  await a.send("a-group", "group", "alice", true);
  await b.send("b-group", "group", "bob", true);
  expect(jobs).toHaveLength(4);
  const first = jobs.find(job => job.user_id === "alice")!;
  const second = jobs.find(job => job.user_id === "bob")!;
  expect(first.session_id).not.toBe(second.session_id);
  expect(jobs[2]!.session_id).toBe(first.session_id);
  expect(jobs[3]!.session_id).not.toBe(second.session_id);
  expect(first.response_stream?.tool_use_mode).toBe("off");
  expect(second.response_stream?.tool_use_mode).toBe("full");
  a.calls.length = b.calls.length = 0;
  await deliver(jobs[3]!);
  await deliver(jobs[2]!, "typing_indicator");
  await deliver(jobs[2]!, "send_file");
  expect(a.calls).toEqual(["typing:a-group", "upload", "/im/v1/messages/a-group/reply"]);
  expect(b.calls).toEqual(["/im/v1/messages/b-group/reply"]);
  await a.send("clear", "/clear", "alice");
  await a.send("next", "after", "alice");
  await b.send("next", "after", "bob");
  expect(jobs[4]!.session_id).not.toBe(first.session_id);
  expect(jobs[5]!.session_id).toBe(second.session_id);
  delete routes.get(first.response_route_id)!.extra_data.bot_app_id;
  await expect(deliver(first)).rejects.toThrow("no configured bot");
});

test("team @mentions prefer Feishu names with a stable fallback and do not change routing or permissions", async () => {
  const reads: unknown[] = [];
  const messageGet: FeishuMediaApi["request"] = async (method, path, options) => {
    reads.push([method, path, options?.query]);
    if (path !== "/im/v1/messages/allowed") return { code: 0, data: { items: [] } };
    return { code: 0, data: { items: [{
      chat_id: "oc_group", message_id: "allowed",
      sender: { id_type: "open_id", id: "ou_1", sender_type: "user", sender_name: "林小雨" },
    }] } };
  };
  const a = bot("cli_a", "s", messageGet), b = bot("cli_b", "s", messageGet);
  const { composition, channel, jobs, routes } = fixture(a, b);
  await composition.start();
  const team = channel.get("cli_b")!;
  await a.send("pair", channel.get("cli_a")!.owner.startPairing().code, "ou_1");
  await a.send("personal", "hello", "ou_1", true);
  await b.send("pair", team.owner.startPairing().code, "admin");
  await b.send("dm", "hello", "admin");
  await b.send("no-grant", "hello", "ou_1", true);
  await team.groups!.update("oc_group", true);
  await b.send("no-mention", "hello", "ou_1", true, false);
  expect(reads).toEqual([]);
  expect(jobs).toHaveLength(2);
  await b.send("allowed", "hello", "ou_1", true);
  await b.send("again", "second", "ou_1", true);
  expect(reads).toEqual([["GET", "/im/v1/messages/allowed", { user_id_type: "open_id", with_sender_name: true }]]);
  const named = jobs[2]!;
  expect(named.user_input).toContain("[来自飞书群聊「One」 发送人=林小雨：");
  expect(named.user_input).not.toContain("chat_id=");
  expect(named.source.chat_id).toBe("oc_group");
  expect(jobs[0]!.user_input).toContain("[来自飞书群聊 chat_id=oc_group：");
  expect(jobs[1]!.user_input).toBe("[来自飞书私聊]\nhello");
  expect(named.user_input).not.toContain("ou_1");
  expect(named.user_id).toBe("ou_1");
  expect(named.source.user_name).toBe("林小雨");
  expect(routes.get(named.response_route_id)).toMatchObject({ owner_user_id: "ou_1", sender_nick: "林小雨" });
  expect(jobs[3]!.user_input).toContain("发送人=林小雨：");
  await b.send("unnamed", "hello", "ou_2", true);
  expect(jobs[4]!.session_id).toBe(named.session_id);
  expect(jobs[4]!.user_input).toMatch(/发送人=成员[0-9a-f]{8}：/);
  expect(team.owner.isOwner("ou_1")).toBeFalse();
});

test("team group labels reuse granted names, fall back to chat IDs and keep same-name chats separate", async () => {
  const b = bot("cli_b");
  const { composition, channel, jobs, routes } = fixture(b);
  await composition.start();
  const groups = channel.get()!.groups!;
  b.groupNames.oc_group = " \n ]「 」";
  b.groupNames.oc_two = "运营部";
  await groups.update("oc_group", true);
  await groups.update("oc_two", true);
  b.calls.length = 0;
  await b.send("first", "test", "alice", "oc_group");
  expect(jobs[0]!.user_input).toContain("[来自飞书群聊 chat_id=oc_group 发送人=成员");
  expect(b.calls.some(path => path.startsWith("/im/v1/chats"))).toBeFalse();

  b.groupNames.oc_group = "运营部";
  await groups.list();
  b.calls.length = 0;
  await b.send("renamed", "test", "alice", "oc_group");
  await b.send("other", "test", "alice", "oc_two");
  expect(b.calls.some(path => path.startsWith("/im/v1/chats"))).toBeFalse();
  for (const [index, chatId] of ["oc_group", "oc_two"].entries()) {
    const job = jobs[index + 1]!;
    expect(job.user_input).toContain("[来自飞书群聊「运营部」 发送人=成员");
    expect(job.user_input).not.toContain("chat_id=");
    expect(job.source.chat_id).toBe(chatId);
    expect(routes.get(job.response_route_id)?.conversation_id).toBe(chatId);
  }
  expect(jobs[1]!.session_id).toBe(jobs[0]!.session_id);
  expect(jobs[2]!.session_id).not.toBe(jobs[0]!.session_id);

  b.groupNames.oc_group = " 运营」]\n[「一组\u202e ";
  await groups.list();
  await b.send("safe", "test", "alice", "oc_group");
  expect(jobs[3]!.user_input).toContain("[来自飞书群聊「运营 一组」 发送人=成员");
  expect(jobs[3]!.session_id).toBe(jobs[0]!.session_id);
});

test("team group grants are explicit, persisted, independent of pairing and scoped to each group", async () => {
  const b = bot("cli_b");
  const { composition, jobs, channel, deliver } = fixture(b);
  await composition.start();
  const groups = channel.get()!.groups!;
  expect((await groups.list()).groups.map(g => [g.chat_id, g.enabled])).toEqual([["oc_group", false], ["oc_two", false]]);
  await expect(groups.update("oc_unknown", true)).rejects.toThrow("不在该群");
  await groups.update("oc_group", true);
  await groups.update("oc_two", true);
  await b.send("dm", "hello", "alice");
  await b.send("missing-at", "hello", "alice", true, false);
  await b.send("unlisted", "hello", "alice", "oc_other");
  expect(jobs).toHaveLength(0);
  await b.send("one", "first", "alice", true);
  await b.send("two", "second", "bob", true);
  await b.send("three", "third", "alice", "oc_two");
  expect(jobs).toHaveLength(3);
  expect(jobs[0]!.session_id).toBe(jobs[1]!.session_id);
  expect(jobs[0]!.session_id).not.toBe(jobs[2]!.session_id);
  expect(jobs[0]!.session_key).toBe("agent:main:feishu:team:cli_b:group:oc_group");
  const sender = (job: AgentJob) => job.user_input.match(/成员[0-9a-f]{8}/)?.[0];
  expect(sender(jobs[0]!)).toBeDefined();
  expect(sender(jobs[0]!)).not.toBe(sender(jobs[1]!));
  expect(sender(jobs[0]!)).not.toBe(sender(jobs[2]!));
  await channel.configure([]);
  await channel.configure([b.settings]);
  const reloaded = channel.get()!;
  expect(reloaded.groups!.allows("oc_group")).toBeTrue();
  const code = reloaded.owner.startPairing().code;
  await b.send("pair", code, "admin");
  await b.send("other-dm", "test", "bob");
  await b.send("clear", "/clear", "alice", true);
  await b.send("steer", "/steer interrupt", "admin", true);
  await b.send("four", "again", "alice", true);
  expect(jobs).toHaveLength(4);
  expect(jobs[3]!.session_id).toBe(jobs[0]!.session_id);
  expect(sender(jobs[3]!)).toBe(sender(jobs[0]!));
  await b.send("reset", "/clear", "admin", true);
  await b.send("five", "after", "bob", true);
  expect(jobs[4]!.session_id).not.toBe(jobs[0]!.session_id);
  await reloaded.groups!.update("oc_group", false);
  expect(channel.canDispatch(jobs[4]!)).toBeFalse();
  await expect(deliver(jobs[4]!)).rejects.toThrow("revoked");
  await b.send("blocked", "after", "admin", true);
  await b.send("other", "after", "bob", "oc_two");
  expect(jobs).toHaveLength(6);
  expect(jobs[5]!.session_id).toBe(jobs[2]!.session_id);
  await b.send("admin-dm", "private", "admin");
  await b.send("new-pair", reloaded.owner.startPairing().code, "new-admin");
  await b.send("old-admin", "blocked", "admin");
  await b.send("new-admin", "private", "new-admin");
  expect(jobs).toHaveLength(8);
  expect(jobs[6]!.session_id).not.toBe(jobs[7]!.session_id);
  expect(channel.canDispatch(jobs[6]!)).toBeFalse();
  expect(channel.canDispatch(jobs[7]!)).toBeTrue();
});

test("group messages queue per chat and revocation blocks queued dispatch without blocking another group", async () => {
  const b = bot("cli_b");
  const { composition, channel, jobs, failures } = fixture(b);
  await composition.start();
  const scheduler = composition.parts.scheduler;
  const groups = channel.get()!.groups!;
  await groups.update("oc_group", true);
  await groups.update("oc_two", true);
  scheduler.setRuntimeReady(false);
  await b.send("one", "A", "alice", true);
  await b.send("two", "B", "bob", true);
  await b.send("three", "C", "alice", "oc_two");
  const pending = scheduler.runStatuses();
  expect(pending.map(run => run.state)).toEqual(["queued", "queued", "queued"]);
  expect(pending[0]!.session_id).toBe(pending[1]!.session_id);
  expect(pending[2]!.session_id).not.toBe(pending[0]!.session_id);
  await groups.update("oc_group", false);
  const events = spyOn(scheduler, "handleRuntimeEvent");
  scheduler.setRuntimeReady(true);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(jobs.map(job => job.message_id)).toEqual(["three"]);
  expect(failures).toEqual([]);
  expect(events.mock.calls.map(([event]) => event.payload.status).sort()).toEqual(["cancelled", "cancelled", "completed"]);
  expect(scheduler.runStatuses()).toEqual([]);
});

test("revoking a group releases its stream even without a final frame and leaves other groups alone", async () => {
  const team = bot("cli_b");
  const { composition, channel, jobs, frame } = fixture(team);
  await composition.start();
  const groups = channel.get()!.groups!;
  await groups.update("oc_group", true);
  await groups.update("oc_two", true);
  await team.send("first", "hello", "alice", true);
  await team.send("other", "hello", "bob", "oc_two");
  await frame(jobs[0]!, "delta", 1);
  await frame(jobs[1]!, "delta", 1);
  await groups.update("oc_group", false);
  await frame(jobs[1]!, "final", 2);
  await groups.update("oc_group", true);
  await team.send("again", "hello", "bob", true);
  expect(jobs[2]!.session_id).toBe(jobs[0]!.session_id);
  await frame(jobs[2]!, "final", 1);
  await frame(jobs[0]!, "final", 2); // A late frame cannot reopen the discarded stream.
  expect(team.calls.filter(call => call.startsWith("card:"))).toEqual(["card:first", "card:other", "card:again"]);
});

test("re-pairing a personal bot blocks old messages and files but preserves the session for its new owner", async () => {
  const personal = bot("cli_a");
  const { composition, channel, jobs, frame, deliver } = fixture(personal);
  await composition.start();
  const owner = channel.get()!.owner;
  await personal.send("pair", owner.startPairing().code, "old");
  await personal.send("old-dm", "test", "old");
  await personal.send("old-group", "test", "old", true);
  await frame(jobs[0]!, "delta", 1);
  await personal.send("pair-again", owner.startPairing().code, "new");
  personal.calls.length = 0;
  expect(channel.canDispatch(jobs[0]!)).toBeFalse();
  await expect(frame(jobs[0]!, "final", 2)).rejects.toThrow("revoked");
  await expect(deliver(jobs[0]!)).rejects.toThrow("revoked");
  await expect(deliver(jobs[1]!, "send_file")).rejects.toThrow("revoked");
  expect(personal.calls).toEqual([]);
  await personal.send("next", "test", "new");
  expect(jobs[2]!.session_id).toBe(jobs[0]!.session_id);
  await frame(jobs[2]!, "final", 1);
  expect(personal.calls).toContain("card:next");
});

test("a file uploaded during a personal re-pair is not sent to the former owner", async () => {
  const personal = bot("cli_a");
  const started = Promise.withResolvers<void>(), upload = Promise.withResolvers<string>();
  const createSdk = personal.settings.sdkFactory!;
  personal.settings.sdkFactory = callbacks => {
    const sdk = createSdk(callbacks);
    sdk.api.upload = async () => { started.resolve(); return upload.promise; };
    return sdk;
  };
  const { composition, channel, jobs, deliver } = fixture(personal);
  await composition.start();
  const owner = channel.get()!.owner;
  await personal.send("pair", owner.startPairing().code, "old");
  await personal.send("file-request", "report", "old");
  const delivery = deliver(jobs[0]!, "send_file");
  await started.promise;
  await personal.send("rebind", owner.startPairing().code, "new");
  upload.resolve("file_key");
  await expect(delivery).rejects.toThrow("revoked");
  expect(personal.calls).not.toContain("/im/v1/messages/file-request/reply");
});

test("shutdown waits for a bot already being removed and never starts its replacement", async () => {
  const old = bot("cli_a"), replacement = bot("cli_c");
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const createSdk = old.settings.sdkFactory!;
  old.settings.stopTimeoutMs = 1_000;
  old.settings.sdkFactory = callbacks => {
    const sdk = createSdk(callbacks);
    sdk.connection.stop = async () => { started.resolve(); await release.promise; };
    return sdk;
  };
  const { composition, channel } = fixture(old);
  await composition.start();
  const configuring = channel.configure([replacement.settings]);
  await started.promise;
  let stopped = false;
  const shutdown = channel.stop().then(() => { stopped = true; });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(stopped).toBeFalse();
  } finally {
    release.resolve();
    await Promise.all([configuring, shutdown]);
  }
  expect(stopped).toBeTrue();
  expect(replacement.calls).toEqual([]);
});

test("a replacement team app cannot inherit group, admin or personal access", async () => {
  const b = bot("cli_b");
  const { composition, channel, jobs } = fixture(b);
  await composition.start();
  const team = channel.get()!;
  await team.groups!.update("oc_group", true);
  await b.send("pair", team.owner.startPairing().code, "admin");
  await b.send("a", "hello", "admin");
  await channel.configure([{ ...b.settings, role: "personal" }]);
  expect(channel.get()!.owner.status().paired).toBeFalse();
  expect(channel.get()!.groups).toBeUndefined();
  expect(channel.canDispatch(jobs[0]!)).toBeFalse();
  const c = bot("cli_c");
  await channel.configure([{ ...c.settings, role: "team" }]);
  expect(channel.get()!.groups!.allows("oc_group")).toBeFalse();
  expect(channel.get()!.owner.status().paired).toBeFalse();
  await c.send("b", "hello", "admin", true);
  expect(jobs).toHaveLength(1);
  expect(() => channel.configure([b.settings, { ...b.settings, role: "personal" }])).toThrow("duplicate Feishu App ID");
  expect(() => channel.configure([b.settings, { ...c.settings, role: "team" }])).toThrow("duplicate Feishu role");
});

test("an empty bot list keeps desktop ready and supports the first connection without restarting", async () => {
  const { composition, channel } = fixture();
  await composition.start();
  expect(await composition.parts.channels.healthSnapshot()).not.toHaveProperty("feishu");
  expect((await composition.health()).ready).toBeTrue();
  const a = bot("cli_a");
  await channel.configure([a.settings]);
  expect((await composition.parts.channels.healthSnapshot()).feishu?.ready).toBeTrue();
  await channel.configure([]);
  expect(a.calls).toEqual(["start", "stop"]);
  expect(await composition.parts.channels.healthSnapshot()).not.toHaveProperty("feishu");
  expect((await composition.health()).ready).toBeTrue();
});

test("a bot failing startup, reconnecting, being removed or added leaves healthy sockets alone", async () => {
  const a = bot("cli_a"), b = bot("cli_b", "bad"), fixed = bot("cli_b", "fixed");
  const { composition, channel } = fixture(a, b);
  await composition.start();
  expect(await channel.get("cli_b")!.health()).toMatchObject({ connection_state: "failed", last_error: "fixture refused" });
  const owner = channel.get("cli_a")!.owner;
  owner.startPairing();
  await channel.configure([a.settings, fixed.settings]);
  expect((await channel.get("cli_b")!.health()).ready).toBeTrue();
  fixed.callbacks.onError(new Error("handshake expired"));
  await channel.get("cli_b")!.retry();
  expect(fixed.calls).toEqual(["start", "stop", "start"]);
  await channel.configure([a.settings]);
  expect(channel.get("cli_b")).toBeUndefined();
  expect(a.calls).toEqual(["start"]);
  expect(channel.get("cli_a")!.owner).toBe(owner);
  expect(owner.status().pairing).not.toBeNull();
  expect(() => channel.configure([a.settings, a.settings])).toThrow("duplicate");
});

test("legacy personal history migrates once to its recorded app even when another bot starts first", async () => {
  const a = bot("cli_a"), b = bot("cli_b");
  const { root, composition, channel, jobs, deliver } = fixture(b, a);
  writeFileSync(join(root, "feishu-owner.json"), JSON.stringify({ app_id: "cli_a", open_id: "alice", paired_at: "date" }));
  writeFileSync(join(root, "sessions.json"), JSON.stringify({ "agent:main:feishu:personal": { session_id: "legacy" } }));
  await composition.start();
  await a.send("original", "test", "alice");
  expect(jobs[0]?.session_id).toBe("legacy");
  expect(channel.get("cli_b")!.owner.status().paired).toBeFalse();
  expect(composition.parts.bindings.get("agent:main:feishu:personal")).toBeUndefined();
  await channel.configure([b.settings]);
  await expect(deliver(jobs[0]!)).rejects.toThrow("no configured bot");
  await channel.configure([b.settings, a.settings]);
  await a.send("reloaded", "again", "alice");
  expect(jobs[1]?.session_id).toBe("legacy");
});
