import { describe, expect, test } from "bun:test";
import { setupState, cloudState } from "./settings-fixture-data";
import {
  desktopCloudBindingSwitchAvailable,
  desktopCloudShortcutAvailable,
  desktopSettingsForm,
  desktopSettingsFormAfterClear,
  shouldAutofillZiniaoApp,
  desktopYacangCredentialsChanged,
  ERP_INTEGRATIONS,
  desktopLoggingSinkView,
  desktopSettingsSectionHasForm,
  desktopSettingsSectionIsDirty,
  desktopSettingsSectionStatus,
} from "../../src/desktop/settings-model";
import { ZH_TEXT } from "../../src/shared/i18n";

const text = ZH_TEXT.desktop;

describe("desktop settings navigation model", () => {
  test("identifies the sections that edit the setup form, including every ERP tab", () => {
    for (const section of ["status", "account", "appearance", "cloud", "usage"] as const) {
      expect(desktopSettingsSectionHasForm(section)).toBe(false);
    }
    for (const section of ["base", "ziniao", "erp", "feishu", "logging", ...ERP_INTEGRATIONS] as const) {
      expect(desktopSettingsSectionHasForm(section)).toBe(true);
    }
  });

  test("shows the FBA ERP shortcut only when granted by the server", () => {
    expect(desktopCloudShortcutAvailable("erp_dashboard", cloudState({
      desktop_features: ["erp_dashboard"],
    }))).toBe(true);
    expect(desktopCloudShortcutAvailable("erp_dashboard", cloudState({
      permission_profile: "shopee",
      desktop_features: [],
    }))).toBe(false);
    expect(desktopCloudShortcutAvailable("erp_dashboard", cloudState({
      desktop_features: ["*"],
    }))).toBe(true);
  });

  test("keeps Agent access general and Admin access tied to the admin role", () => {
    expect(desktopCloudShortcutAvailable("agent_dashboard", cloudState({
      permission_profile: null,
    }))).toBe(true);
    expect(desktopCloudShortcutAvailable("admin_dashboard", cloudState({
      is_admin: false,
      native_access: { status: "connected", model_status: "ready", is_admin: true, verified_at: 100, last_error: "" },
      permission_profile: "replenishment",
      desktop_features: [],
    }))).toBe(true);
    expect(desktopCloudShortcutAvailable("admin_dashboard", cloudState({
      is_admin: false,
      permission_profile: "full_access",
      desktop_features: ["erp_dashboard"],
    }))).toBe(false);
  });

  test("offers binding switches only for configured managed devices", () => {
    expect(desktopCloudBindingSwitchAvailable(cloudState())).toBe(true);
    expect(desktopCloudBindingSwitchAvailable(cloudState({ connection: "offline" }))).toBe(true);
    expect(desktopCloudBindingSwitchAvailable(cloudState({ connection: "error" }))).toBe(true);
    expect(desktopCloudBindingSwitchAvailable(cloudState({ configured: false }))).toBe(false);
    expect(desktopCloudBindingSwitchAvailable(cloudState({ device_id: "" }))).toBe(false);
    expect(desktopCloudBindingSwitchAvailable(cloudState({ connection: "unsupported" }))).toBe(false);
  });

  test("projects saved state without returning secrets", () => {
    const form = desktopSettingsForm(setupState());

    expect(form.localProvider).toBe("kimi_coding");
    expect(form.workspaceRoot).toBe("/workspace");
    expect(form.localApiKey).toBe("");
    expect(form.mabangPassword).toBe("");
    expect(form.feishuAppSecret).toBe("");
  });

  test("reports persisted status for every editable menu section", () => {
    const setup = setupState();

    expect(desktopSettingsSectionStatus(text, "base", setup)).toBe(text.sectionStatus.complete);
    expect(desktopSettingsSectionStatus(text, "ziniao", setup)).toBe(text.sectionStatus.optional);
    expect(desktopSettingsSectionStatus(text, "mabang", setup)).toBe(text.sectionStatus.incomplete);
    expect(desktopSettingsSectionStatus(text, "feishu", setup)).toBe(text.sectionStatus.configured);
    expect(desktopSettingsSectionStatus(text, "logging", setup)).toBe(text.logProfiles.standard);
  });

  test("marks only the section containing an unsaved change", () => {
    const baseline = desktopSettingsForm(setupState());
    const form = { ...baseline, mabangPassword: "new-secret" };

    expect(desktopSettingsSectionIsDirty("status", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("usage", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("appearance", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("base", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("mabang", form, baseline)).toBe(true);
    expect(desktopSettingsSectionIsDirty("feishu", form, baseline)).toBe(false);
  });

  test("only autofills a missing ZiNiao app for an integration the user is configuring", () => {
    const setup = setupState();
    const form = desktopSettingsForm(setup);
    const saved = setup.ziniao;
    expect(shouldAutofillZiniaoApp(form, saved)).toBe(false);
    expect(shouldAutofillZiniaoApp(form, { ...saved, managed: true })).toBe(true);
    expect(shouldAutofillZiniaoApp({ ...form, ziniaoCompany: "LXE" }, saved)).toBe(true);
    expect(shouldAutofillZiniaoApp({ ...form, ziniaoUsername: "user" }, saved)).toBe(true);

    const configured = { ...saved, managed: true, company: "LXE", app_path: "/old/ziniao.app" };
    const configuredForm = desktopSettingsForm({ ...setup, ziniao: configured });
    expect(shouldAutofillZiniaoApp(configuredForm, configured)).toBe(false);
    const missing = { ...configured, app_path_missing: true };
    expect(shouldAutofillZiniaoApp(configuredForm, missing)).toBe(true);
    expect(shouldAutofillZiniaoApp({ ...configuredForm, ziniaoAppPath: "/chosen/ziniao.app" }, missing)).toBe(false);
  });

  test("keeps dirty state independent from persisted status", () => {
    const setup = setupState();
    const baseline = desktopSettingsForm(setup);
    const form = { ...baseline, feishuAppId: "cli_edited" };

    expect(desktopSettingsSectionStatus(text, "feishu", setup)).toBe(text.sectionStatus.configured);
    expect(desktopSettingsSectionIsDirty("feishu", form, baseline)).toBe(true);
  });

  test("presents logging sinks without promoting disabled logging to an error", () => {
    expect(desktopLoggingSinkView(text, undefined)).toEqual({ label: text.sinkStates.notStarted, tone: "neutral" });
    expect(desktopLoggingSinkView(text, {
      local_file_enabled: true,
      file_path: "/data/var/logs/runtime.log",
      disabled_reason: "",
      last_error: "",
      console_level: "info",
      file_level: "info",
    })).toEqual({ label: text.sinkStates.writing, tone: "ready" });
    expect(desktopLoggingSinkView(text, {
      local_file_enabled: false,
      file_path: "",
      disabled_reason: "disabled_by_config",
      last_error: "",
      console_level: "info",
      file_level: "info",
    })).toEqual({ label: text.sinkStates.disabled, tone: "neutral" });
    expect(desktopLoggingSinkView(text, {
      local_file_enabled: false,
      file_path: "",
      disabled_reason: "missing_log_file",
      last_error: "",
      console_level: "info",
      file_level: "info",
    })).toEqual({ label: text.sinkStates.missingConfig, tone: "warning" });
    expect(desktopLoggingSinkView(text, {
      local_file_enabled: false,
      file_path: "/data/var/logs/runtime.log",
      disabled_reason: "sink_failed",
      last_error: "disk full",
      console_level: "info",
      file_level: "debug",
    })).toEqual({ label: text.sinkStates.failed, tone: "error" });
  });
});


test("ERP navigation aggregates configured platforms and drafts independently", () => {
  const setup = setupState();
  for (const name of ERP_INTEGRATIONS.slice(0, 3)) setup[name].configured = true;
  const baseline = desktopSettingsForm(setup);
  expect(desktopSettingsSectionStatus(text, "erp", setup)).toBe("已配置 3/4");
  expect(desktopSettingsSectionIsDirty("erp", baseline, baseline)).toBe(false);
  for (const field of ["mabangTmsAccount", "yacangPassword", "shangmanTenantId", "mabangPassword"] as const) {
    expect(desktopSettingsSectionIsDirty("erp", { ...baseline, [field]: "draft" }, baseline)).toBe(true);
  }
});

test("clearing one platform preserves all other unsaved credentials and settings", () => {
  const next = setupState();
  const current = { ...desktopSettingsForm(next), mabangTmsAccount: "draft-tms", mabangTmsPassword: "secret-tms",
    yacangPassword: "secret-yacang", shangmanTenantId: "draft-id", mabangPassword: "secret-mabang",
    localApiKey: "draft-key", workspaceRoot: "/draft-workspace" };
  const result = desktopSettingsFormAfterClear(current, next, "mabangTms");
  expect(result).toEqual({ ...current, mabangTmsAccount: "", mabangTmsPassword: "" });
  expect(current.mabangTmsPassword).toBe("secret-tms");
});

test("ERP settings only track credentials after Vietnam parameters move to the tool page", () => {
  const setup = setupState();
  const form = desktopSettingsForm(setup);
  expect(Object.keys(form).filter(key => key.startsWith("vietnam"))).toEqual([]);
  expect(desktopYacangCredentialsChanged(form, setup)).toBe(false);
  expect(desktopYacangCredentialsChanged({ ...form, yacangPassword: "new password" }, setup)).toBe(true);
});
