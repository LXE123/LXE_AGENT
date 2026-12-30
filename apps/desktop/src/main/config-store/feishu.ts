import type { DesktopFeishuSetupInput } from "@lxe/desktop-protocol";
import { isFeishuAppId } from "@lxe/desktop-protocol/feishu";
import { text, type DesktopConfig, type DesktopSecrets } from "./model";
import { INVALID_FEISHU_APP_ID, type DesktopConfigValidation } from "./validation";

type FeishuSettings = DesktopConfig["integrations"]["feishu"];

export function feishuBots(config: FeishuSettings, secrets: DesktopSecrets, validation: DesktopConfigValidation) {
  if (!config.managed) return [];
  return (["personal", "team"] as const).flatMap(role => {
    const app_id = role === "team" ? config.team_app_id : config.app_id;
    if (!app_id) return [];
    const app_secret = role === "team" ? secrets.feishu_team_app_secret : secrets.feishu_app_secret;
    const issues = validation.feishuIssues({ app_id }, { feishu_app_secret: app_secret });
    return [{ role, app_id, app_secret, issues, configured: !issues.length, app_secret_configured: Boolean(app_secret) }];
  });
}

export function updateFeishuBots(
  config: FeishuSettings, secrets: DesktopSecrets, effective: DesktopSecrets, input: DesktopFeishuSetupInput,
): FeishuSettings {
  const team = input.role === "team";
  const current = (team ? config.team_app_id : config.app_id) ?? "";
  const other = team ? config.app_id : config.team_app_id;
  if (input.target_app_id !== undefined && text(input.target_app_id) !== current) {
    throw new Error("机器人配置已变更，请重新打开设置");
  }
  const key = team ? "feishu_team_app_secret" : "feishu_app_secret";
  let id = "";
  if (input.action === "clear") {
    secrets[key] = "";
  } else {
    id = text(input.app_id);
    if (!isFeishuAppId(id)) throw new Error(INVALID_FEISHU_APP_ID);
    if (other?.toLowerCase() === id.toLowerCase()) throw new Error("此飞书机器人已添加");
    const secret = text(input.app_secret);
    if (current && current !== id && !secret) throw new Error("切换飞书应用时，请填写新应用的 App Secret");
    const keepSecret = current === id && effective[key];
    const useEnvironment = !team && !config.managed && effective.feishu_app_secret;
    if (!secret && !keepSecret && !useEnvironment) {
      throw new Error("飞书 App ID 和 App Secret 必须同时填写");
    }
    if (secret) secrets[key] = secret;
  }
  if (team) return { ...config, managed: true, team_app_id: id };
  return { ...config, managed: true, app_id: id, allow_environment: Boolean(id && !secrets.feishu_app_secret) };
}
