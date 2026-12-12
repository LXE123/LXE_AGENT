import type { DesktopSetupInput, DesktopSetupState, LxeDesktopBridge } from "@lxe/desktop-protocol";
import {
  desktopSettingsSectionHasForm, desktopYacangCredentialsChanged,
  type DesktopIntegrationName, type DesktopSettingsFormValue, type DesktopSettingsSection,
} from "./settings-model";

export type SettingsSaveAction = "hidden" | "saving" | "credentialBusy" | "confirmDiagnostic" | "save";

export function settingsSaveAction({ section, saving, credentialBusy, form, setup }: {
  section: DesktopSettingsSection;
  saving: boolean;
  credentialBusy: boolean;
  form: DesktopSettingsFormValue;
  setup: DesktopSetupState;
}): SettingsSaveAction {
  if (!desktopSettingsSectionHasForm(section)) return "hidden";
  if (saving) return "saving";
  if (credentialBusy) return "credentialBusy";
  return form.logProfile === "diagnostic" && setup.logging.profile !== "diagnostic" ? "confirmDiagnostic" : "save";
}

const hasText = (...values: string[]): boolean => values.some((value) => value.trim().length > 0);

export function desktopSettingsInput(
  form: DesktopSettingsFormValue, setup: DesktopSetupState, platform: LxeDesktopBridge["desktop"]["platform"],
): DesktopSetupInput {
  const ziniaoTouched = hasText(
    form.ziniaoCompany,
    form.ziniaoUsername,
    form.ziniaoPassword,
    form.ziniaoAppPath,
    form.ziniaoWebDriverPath,
  ) || setup.ziniao.configured;
  const mabangTmsTouched = hasText(form.mabangTmsAccount, form.mabangTmsPassword) || setup.mabangTms.configured;
  const yacangTouched = desktopYacangCredentialsChanged(form, setup);
  const shangmanTouched = hasText(form.shangmanTenantId, form.shangmanUsername, form.shangmanPassword) || setup.shangman.configured;
  const mabangTouched = hasText(form.mabangAccount, form.mabangPassword) || setup.mabang.configured;
  const feishuTouched = hasText(form.feishuAppId, form.feishuAppSecret) || setup.feishu.configured;
  return {
    workspace_root: form.workspaceRoot,
    logging: { profile: form.logProfile, retention_days: form.logRetentionDays },
    ...(ziniaoTouched ? {
      ziniao: {
        action: "save" as const,
        company: form.ziniaoCompany,
        username: form.ziniaoUsername,
        ...(form.ziniaoPassword ? { password: form.ziniaoPassword } : {}),
        app_version: platform === "darwin" ? "v6" : form.ziniaoVersion,
        app_path: form.ziniaoAppPath,
        webdriver_path: form.ziniaoWebDriverPath,
      },
    } : {}),
    ...(mabangTmsTouched ? {
      mabangTms: { action: "save" as const, account: form.mabangTmsAccount,
        ...(form.mabangTmsPassword ? { password: form.mabangTmsPassword } : {}) },
    } : {}),
    ...(yacangTouched ? {
      yacang: { action: "save" as const, mobile: form.yacangMobile,
        ...(form.yacangPassword ? { password: form.yacangPassword } : {}) },
    } : {}),
    ...(shangmanTouched ? {
      shangman: { action: "save" as const, tenant_id: form.shangmanTenantId, username: form.shangmanUsername,
        ...(form.shangmanPassword ? { password: form.shangmanPassword } : {}),
      },
    } : {}),
    ...(mabangTouched ? {
      mabang: {
        action: "save" as const,
        account: form.mabangAccount,
        ...(form.mabangPassword ? { password: form.mabangPassword } : {}),
      },
    } : {}),
    ...(feishuTouched ? {
      feishu: {
        action: "save" as const,
        app_id: form.feishuAppId,
        ...(form.feishuAppSecret ? { app_secret: form.feishuAppSecret } : {}),
      },
    } : {}),
  };
}

// Clearing one integration must leave unrelated drafts out of the request.
export function clearIntegrationInput(
  form: DesktopSettingsFormValue, setup: DesktopSetupState, name: DesktopIntegrationName,
): DesktopSetupInput {
  return {
    workspace_root: setup.complete ? setup.workspace_root : form.workspaceRoot,
    logging: { profile: setup.logging.profile, retention_days: setup.logging.retention_days },
    [name]: { action: "clear" },
  };
}
