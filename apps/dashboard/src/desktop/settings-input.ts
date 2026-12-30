import type { DesktopHealth, DesktopPlatform, DesktopSetupInput, DesktopSetupState } from "@lxe/desktop-protocol";
import { isFeishuAppId } from "@lxe/desktop-protocol/feishu";
import {
  feishuBotList, hasSettingsDraft, selectedFeishuBot, type DesktopIntegrationName, type DesktopSettingsFormSection, type DesktopSettingsFormValue,
} from "./settings-model";

export type SettingsSaveTarget = DesktopSettingsFormSection | "credential" | "deleteCredential";
export type SettingsSaveAction = "hidden" | "saving" | "blocked" | "confirmDiagnostic" | "save";

export function feishuSettingsState(
  form: DesktopSettingsFormValue, baseline: DesktopSettingsFormValue, integration: DesktopSetupState["feishu"],
  gateway: DesktopHealth["gateway"], pending: SettingsSaveTarget | null,
) {
  const dirty = hasSettingsDraft(form, baseline, "feishu");
  const appId = form.feishuAppId.trim();
  const saved = selectedFeishuBot(integration, form.feishuRole);
  const bots = feishuBotList(integration);
  const duplicate = bots.some(bot => bot.app_id !== form.feishuTarget && bot.app_id.toLowerCase() === appId.toLowerCase());
  const switchingApp = Boolean(saved.app_id) && appId !== saved.app_id;
  const invalidAppId = Boolean(appId) && !isFeishuAppId(appId);
  const keepSecret = saved.app_secret_configured && !switchingApp && (!saved.managed || Boolean(saved.app_id));
  const retry = !dirty && saved.configured && gateway === "error";
  let action: SettingsSaveAction = "hidden";
  if (dirty || retry || !saved.configured) {
    if (pending === "feishu") action = "saving";
    else if (pending || !appId || invalidAppId || duplicate || (!keepSecret && !form.feishuAppSecret.trim())) action = "blocked";
    else action = "save";
  }
  return { dirty, switchingApp, invalidAppId, keepSecret, retry, action, saved, bots, duplicate };
}

export function settingsSaveAction({ section, pending, form, baseline }: {
  section: DesktopSettingsFormSection;
  pending: SettingsSaveTarget | null;
  form: DesktopSettingsFormValue;
  baseline: DesktopSettingsFormValue;
}): SettingsSaveAction {
  if (!hasSettingsDraft(form, baseline, section)) return "hidden";
  if (pending) return pending === section ? "saving" : "blocked";
  return section === "logging" && form.logProfile === "diagnostic" && baseline.logProfile !== "diagnostic"
    ? "confirmDiagnostic" : "save";
}

// The bridge requires a workspace even when saving an unrelated section.
export function desktopSettingsInput(
  section: DesktopSettingsFormSection, form: DesktopSettingsFormValue, setup: DesktopSetupState, platform: DesktopPlatform,
): DesktopSetupInput {
  const workspace_root = setup.workspace_root;
  switch (section) {
    case "general":
      return { workspace_root: form.workspaceRoot };
    case "logging":
      return { workspace_root, logging: { profile: form.logProfile, retention_days: form.logRetentionDays } };
    case "ziniao":
      return { workspace_root, ziniao: {
        action: "save", company: form.ziniaoCompany, username: form.ziniaoUsername,
        ...(form.ziniaoPassword && { password: form.ziniaoPassword }),
        app_version: platform === "darwin" ? "v6" : form.ziniaoVersion,
        app_path: form.ziniaoAppPath, webdriver_path: form.ziniaoWebDriverPath,
      } };
    case "mabangTms":
      return { workspace_root, mabangTms: {
        action: "save", account: form.mabangTmsAccount, ...(form.mabangTmsPassword && { password: form.mabangTmsPassword }),
      } };
    case "yacang":
      return { workspace_root, yacang: {
        action: "save", mobile: form.yacangMobile, ...(form.yacangPassword && { password: form.yacangPassword }),
      } };
    case "shangman":
      return { workspace_root, shangman: {
        action: "save", tenant_id: form.shangmanTenantId, username: form.shangmanUsername,
        ...(form.shangmanPassword && { password: form.shangmanPassword }),
      } };
    case "mabang":
      return { workspace_root, mabang: {
        action: "save", account: form.mabangAccount, ...(form.mabangPassword && { password: form.mabangPassword }),
      } };
    case "feishu":
      return { workspace_root, feishu: {
        action: "save", role: form.feishuRole, target_app_id: form.feishuTarget, app_id: form.feishuAppId, ...(form.feishuAppSecret && { app_secret: form.feishuAppSecret }),
      } };
  }
}

export function clearIntegrationInput(setup: DesktopSetupState, name: DesktopIntegrationName, targetAppId?: string, role: DesktopSettingsFormValue["feishuRole"] = "personal"): DesktopSetupInput {
  if (name === "feishu" && targetAppId) {
    return { workspace_root: setup.workspace_root, feishu: { action: "clear", role, target_app_id: targetAppId } };
  }
  return { workspace_root: setup.workspace_root, [name]: { action: "clear" } };
}
