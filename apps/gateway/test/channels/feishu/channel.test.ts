import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AgentJob, JsonObject } from "@lxe/protocol";
import { createDirectGatewayComposition } from "../../../src/orchestration/composition";
import { loadFeishuConfig } from "../../../src/channels/feishu/config";
import type { FeishuBotOptions } from "../../../src/channels/feishu/channel";
import type { FeishuSdkCallbacks } from "../../../src/channels/feishu/sdk";
import type { ResponseRouteRecord } from "../../../src/state/models";
import { testWorkspace } from "../../workspace";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

function bot(appId: string, secret = "s") {
  const calls: string[] = [];
  let callbacks!: FeishuSdkCallbacks;
  const settings: FeishuBotOptions = {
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
          request: async (_method, path) => { calls.push(path); return { code: 0 }; },
          upload: async () => { calls.push("upload"); return "key"; },
        },
        reactions: { add: async id => { calls.push("typing:" + id); return "reaction"; }, remove: async () => {} },
        cardkit: {
          createCardEntity: async () => ({ code: 0, data: { card_id: "card-1" } }),
          streamCardContent: async () => ({ code: 0 }),
          updateCard: async () => ({ code: 0 }),
          setStreamingMode: async () => ({ code: 0 }),
          sendCardByReference: async () => ({ code: 0, data: { message_id: "sent" } }),
        },
      };
    },
  };
  return { calls, settings, get callbacks() { return callbacks; },
    send: (id: string, text: string, sender: string, group = false) => callbacks.onMessage({
      app_id: appId, sender: { sender_type: "user", sender_id: { open_id: sender } },
      message: {
        message_type: "text", message_id: id, chat_type: group ? "group" : "p2p", chat_id: group ? "oc_group" : "oc_dm",
        content: JSON.stringify({ text: group ? "@_user_1 " + text : text }),
        mentions: group ? [{ key: "@_user_1", id: { open_id: "ou_" + appId }, name: appId }] : [],
      },
    }),
  };
}

function fixture(...bots: ReturnType<typeof bot>[]) {
  const root = mkdtempSync(join(tmpdir(), "lxe-feishu-bots-"));
  const jobs: AgentJob[] = [];
  const routes = new Map<string, ResponseRouteRecord>();
  const composition = createDirectGatewayComposition({
    projectRoot: root, bindingsPath: join(root, "sessions.json"), defaultWorkspace: () => testWorkspace,
    feishu: bots.map(bot => bot.settings),
    storage: {
      ensureSession: async () => {},
      getSession: async id => ({ session_id: id, source: { platform: "feishu" }, workspace: testWorkspace }),
      upsertResponseRoute: async data => {
        const id = String(data.response_route_id);
        routes.set(id, {
          response_route_id: id, platform: "feishu", platform_message_id: null,
          owner_user_id: String(data.user_id), conversation_id: String(data.conversation_id), conversation_type: "1",
          sender_nick: null, created_at: null, updated_at: null,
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
  return { root, composition, channel, jobs, routes, deliver };
}

test("bots independently pair and share only their own DM/group history, replies, files and controls", async () => {
  const a = bot("cli_a"), b = bot("cli_b"), c = bot("cli_c");
  const { composition, jobs, routes, deliver, channel } = fixture(a, b, c);
  await composition.start();
  expect(() => channel.get()).toThrow("请选择");
  const pair = (id: string) => channel.get(id)!.owner.startPairing().code;
  const codeA = pair("cli_a"), codeB = pair("cli_b");
  await a.send("pair", codeA, "alice");
  expect(channel.get("cli_b")!.owner.status().paired).toBeFalse();
  await b.send("pair", codeB, "bob");
  await b.send("not-owner", "test", "alice");
  await c.send("not-paired", "test", "bob");
  expect(jobs).toHaveLength(0);
  await Promise.all([a.send("same", "dm", "alice"), b.send("same", "dm", "bob")]);
  await a.send("a-group", "group", "alice", true);
  await b.send("b-group", "group", "bob", true);
  expect(jobs).toHaveLength(4);
  const first = jobs.find(job => job.user_id === "alice")!;
  const second = jobs.find(job => job.user_id === "bob")!;
  expect(first.session_id).not.toBe(second.session_id);
  expect(jobs[2]!.session_id).toBe(first.session_id);
  expect(jobs[3]!.session_id).toBe(second.session_id);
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
