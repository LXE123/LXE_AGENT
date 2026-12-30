import { createLogger } from "@lxe/core";
import type { AgentDashboardRpcCall, CredentialSource, FeishuOwnerPayload } from "@lxe/desktop-protocol";
import { publicDashboardChannelHealth } from "../dashboard-channel-health";
import type { DashboardHandler, DashboardHandlerContext, DashboardHandlers } from "./context";

interface RuntimeModelChoice {
  provider: string;
  model: string;
  credential_source: CredentialSource;
  thinking_state: { level: string };
}

/** agentcli applies the model choice; Desktop then remembers it as the default unless told not to. */
function rememberModelChoice<O extends "models.update" | "models.thinking.update">(): DashboardHandler<O> {
  return async (call, { runtime, config }) => {
    const result = await runtime.dashboardCall(call as AgentDashboardRpcCall<O>);
    if (call.input.remember_default !== false) {
      const model = result as unknown as RuntimeModelChoice;
      try {
        config.saveRuntimePreference(model.provider, model.model, model.thinking_state.level, model.credential_source);
      } catch (error) {
        if (!call.input.session_id) throw error;
        // The runtime has committed the conversation choice; a default-save failure cannot undo it.
        createLogger("desktop.models").warn("default_model_save_failed", { session_id: call.input.session_id, error: String(error) });
      }
    }
    return result;
  };
}

function teamGroups({ feishu }: DashboardHandlerContext["parts"], appId: string) {
  const groups = feishu?.get(appId)?.groups;
  if (!groups) throw new Error("请选择已配置的飞书团队助手");
  return groups;
}

const UNAVAILABLE_FEISHU_OWNER: FeishuOwnerPayload = {
  available: false, paired: false, owner_open_id_masked: "", paired_at: "", pairing: null,
};

async function feishuOwnerPayload({ feishu }: DashboardHandlerContext["parts"], appId?: string, startPairing = false): Promise<FeishuOwnerPayload> {
  const bot = feishu?.get(appId);
  if (!bot) {
    if (startPairing) throw new Error("飞书渠道未配置，无法绑定所有者");
    return UNAVAILABLE_FEISHU_OWNER;
  }
  const health = await bot.health();
  const identity = typeof health.bot_name === "string" && health.bot_name ? { bot_name: health.bot_name } : {};
  const feishuOwner = bot.owner;
  if (health?.ready !== true) {
    const error = health?.connection_state === "failed" && typeof health.last_error === "string" ? health.last_error : "";
    if (startPairing) throw new Error(error || "飞书长连接尚未就绪，无法生成配对码");
    const state = health?.connection_state;
    const connection_state = state === "failed" ? "failed"
      : state === "reconnecting" || state === "restarting" ? "reconnecting" : "starting";
    return { ...identity, ...feishuOwner.status(), available: false, pairing: null, connection_state, ...(error ? { connection_error: error } : {}) };
  }
  if (startPairing) feishuOwner.startPairing();
  return { ...identity, ...feishuOwner.status(), available: true };
}

export const settingsHandlers: DashboardHandlers = {
  "channels.health": async (_call, { parts }) => {
    const items = publicDashboardChannelHealth(await parts.channels.healthSnapshot());
    return { items, total: Object.keys(items).length };
  },

  "channels.feishu.groups": async (call, { parts }) => teamGroups(parts, call.input.app_id).list(),

  "channels.feishu.groups.update": async ({ input }, { parts }) => {
    await teamGroups(parts, input.app_id).update(input.chat_id, input.enabled);
    return { ok: true as const };
  },

  "channels.feishu.owner": (call, { parts }) => feishuOwnerPayload(parts, call.input.app_id),

  "channels.feishu.owner.pair": (call, { parts }) => feishuOwnerPayload(parts, call.input.app_id, true),

  "channels.feishu.reconnect": async (call, { parts }) => {
    const bot = parts.feishu?.get(call.input.app_id);
    if (!bot) throw new Error("飞书渠道未配置，无法重新连接");
    await bot.retry();
    return feishuOwnerPayload(parts, call.input.app_id);
  },

  "models.update": rememberModelChoice<"models.update">(),
  "models.thinking.update": rememberModelChoice<"models.thinking.update">(),
};
