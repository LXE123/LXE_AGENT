import type { DesktopFeishuSetupInput } from "@lxe/desktop-protocol";
import { isFeishuAppId } from "@lxe/desktop-protocol/feishu";
import { text, type DesktopConfig, type DesktopSecrets } from "./model";
import { INVALID_FEISHU_APP_ID, type DesktopConfigValidation } from "./validation";

type FeishuSettings = DesktopConfig["integrations"]["feishu"];

// Keep the original slot for the single-bot environment contract. Only that slot can use a dev secret.
export function feishuBots(config: FeishuSettings, secrets: DesktopSecrets, validation: DesktopConfigValidation) {
  if (!config.managed || !config.app_id) return [];
  return [config.app_id, ...(config.additional_app_ids ?? [])].map((app_id, index) => {
    const app_secret = index ? secrets.feishu_additional_secrets[app_id] ?? "" : secrets.feishu_app_secret;
    const issues = validation.feishuIssues({ app_id }, { feishu_app_secret: app_secret });
    return { app_id, app_secret, issues, configured: !issues.length, app_secret_configured: Boolean(app_secret) };
  });
}

export function updateFeishuBots(
  config: FeishuSettings, secrets: DesktopSecrets, effective: DesktopSecrets, input: DesktopFeishuSetupInput,
): FeishuSettings {
  const ids = config.app_id ? [config.app_id, ...(config.additional_app_ids ?? [])] : [];
  if (input.target_app_id === undefined && ids.length > 1) throw new Error("请选择要操作的飞书机器人");
  const target = text(input.target_app_id ?? config.app_id);
  const index = ids.indexOf(target);
  if (target && index < 0) throw new Error("机器人配置已变更，请重新打开设置");
  const saved = new Map(ids.map((id, i) => [id, i ? secrets.feishu_additional_secrets[id] ?? "" : secrets.feishu_app_secret]));
  if (input.action === "clear") {
    if (!target && ids.length) throw new Error("请选择要移除的飞书机器人");
    saved.delete(target);
    if (index >= 0) ids.splice(index, 1);
  } else {
    const id = text(input.app_id);
    if (!isFeishuAppId(id)) throw new Error(INVALID_FEISHU_APP_ID);
    if (ids.some((other, i) => i !== index && other.toLowerCase() === id.toLowerCase())) {
      throw new Error("此飞书机器人已添加");
    }
    const secret = text(input.app_secret);
    if (target && target !== id && !secret) throw new Error("切换飞书应用时，请填写新应用的 App Secret");
    const useEnvironment = (!config.managed || index === 0) && Boolean(effective.feishu_app_secret);
    if (!secret && !saved.get(id) && !useEnvironment) throw new Error("飞书 App ID 和 App Secret 必须同时填写");
    const nextSecret = secret || saved.get(id) || "";
    saved.delete(target);
    saved.set(id, nextSecret);
    if (index < 0) ids.push(id);
    else ids[index] = id;
  }
  const [first = "", ...additional] = ids;
  secrets.feishu_app_secret = saved.get(first) ?? "";
  saved.delete(first);
  secrets.feishu_additional_secrets = Object.fromEntries(saved);
  // A promoted bot must never inherit the original bot's environment fallback, even after keychain loss.
  const useEnvironment = !secrets.feishu_app_secret && Boolean(first)
    && (!config.managed || (first === config.app_id && config.allow_environment !== false));
  return {
    managed: true, app_id: first, allow_environment: useEnvironment,
    ...(additional.length ? { additional_app_ids: additional } : {}),
  };
}
