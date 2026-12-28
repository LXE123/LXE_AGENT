import { describe, expect, test } from "bun:test";
import type { DesktopCloudDestination } from "@lxe/desktop-protocol";
import { setupState, cloudState } from "./settings-fixture-data";
import {
  desktopCloudBindingSwitchAvailable,
  desktopCloudShortcutAvailable,
  desktopSettingsForm,
  resetSettingsSection,
  selectZiniaoAppCandidate,
  hasSettingsDraft,
  hasLocalCredentialDraft, credentialDraftFor, withCredentialDraft,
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
    for (const section of ["status", "about", "account", "appearance", "models"] as const) {
      expect(desktopSettingsSectionHasForm(section)).toBe(false);
    }
    for (const section of ["general", "ziniao", "erp", "feishu", "logging", ...ERP_INTEGRATIONS] as const) {
      expect(desktopSettingsSectionHasForm(section)).toBe(true);
    }
  });

  test.each(["account", "device"] as const)("ERP access in %s mode requires the feature or wildcard", auth_mode => {
    for (const desktop_features of [["erp_dashboard"], ["*"], [], ["agent_dashboard"]]) {
      const cloud = cloudState({ auth_mode, account_role: "admin", desktop_features });
      expect(desktopCloudShortcutAvailable("erp_dashboard", cloud)).toBe(
        desktop_features.includes("erp_dashboard") || desktop_features.includes("*"));
    }
  });

  test.each(["agent_dashboard", "admin_dashboard"] as const)("%s without a list requires an admin in the active mode", destination => {
    const device = cloudState({ account_role: "admin", is_admin: true, desktop_features: ["*"] });
    const nativeAdmin = { ...device.native_access!, is_admin: true };
    expect(desktopCloudShortcutAvailable(destination, device)).toBe(false);
    expect(desktopCloudShortcutAvailable(destination, { ...device, native_access: nativeAdmin })).toBe(true);
    const account = cloudState({ auth_mode: "account", native_access: nativeAdmin, desktop_features: ["*"] });
    expect(desktopCloudShortcutAvailable(destination, account)).toBe(false);
    expect(desktopCloudShortcutAvailable(destination, { ...account, account_role: "member" })).toBe(false);
    expect(desktopCloudShortcutAvailable(destination, { ...account, account_role: "admin", native_access: device.native_access })).toBe(true);
  });

  test("an account admin with ERP access sees exactly the server-listed shortcuts", () => {
    const destinations: DesktopCloudDestination[] = ["agent_dashboard", "erp_dashboard", "admin_dashboard"];
    const lists: (DesktopCloudDestination[] | undefined)[] = [
      ["erp_dashboard"], ["agent_dashboard", "admin_dashboard"], [], undefined,
    ];
    for (const account_web_destinations of lists) {
      const cloud = cloudState({ auth_mode: "account", account_role: "admin", desktop_features: ["erp_dashboard"],
        account_web_destinations });
      expect(destinations.filter(destination => desktopCloudShortcutAvailable(destination, cloud)))
        .toEqual(account_web_destinations ?? destinations);
    }
  });

  test("members see listed statistics while admin and ERP keep their own checks", () => {
    const destinations: DesktopCloudDestination[] = ["agent_dashboard", "erp_dashboard", "admin_dashboard"];
    const cloud = cloudState({ auth_mode: "account", account_role: "member", desktop_features: [],
      account_web_destinations: destinations });
    expect(destinations.filter(destination => desktopCloudShortcutAvailable(destination, cloud))).toEqual(["agent_dashboard"]);
  });

  test("device shortcuts ignore account web destinations", () => {
    const cloud = cloudState({ auth_mode: "device", account_web_destinations: [], desktop_features: ["erp_dashboard"] });
    cloud.native_access = { ...cloud.native_access!, is_admin: true };
    for (const destination of ["agent_dashboard", "erp_dashboard", "admin_dashboard"] as const) {
      expect(desktopCloudShortcutAvailable(destination, cloud)).toBe(true);
    }
  });

  test("expiry disables every account shortcut even with cached grants", () => {
    const cloud = cloudState({ auth_mode: "account", account_role: "admin", account_expired: true, desktop_features: ["*"],
      account_web_destinations: ["agent_dashboard", "erp_dashboard", "admin_dashboard"] });
    for (const destination of ["agent_dashboard", "admin_dashboard", "erp_dashboard"] as const) {
      expect(desktopCloudShortcutAvailable(destination, cloud)).toBe(false);
    }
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

    expect(form.credentialDrafts).toEqual({});
    expect(form.workspaceRoot).toBe("/workspace");
    expect(form.mabangPassword).toBe("");
    expect(form.feishuAppSecret).toBe("");
  });

  test("reports persisted status for every editable menu section", () => {
    const setup = setupState();

    expect(desktopSettingsSectionStatus(text, "general", setup)).toBe(text.base.workspace);
    expect(desktopSettingsSectionStatus(text, "ziniao", setup)).toBe(text.sectionStatus.optional);
    expect(desktopSettingsSectionStatus(text, "mabang", setup)).toBe(text.sectionStatus.incomplete);
    expect(desktopSettingsSectionStatus(text, "feishu", setup)).toBe(text.sectionStatus.configured);
    expect(desktopSettingsSectionStatus(text, "logging", setup)).toBe(text.logProfiles.standard);
  });

  test("marks only the section containing an unsaved change", () => {
    const baseline = desktopSettingsForm(setupState());
    const form = { ...baseline, mabangPassword: "new-secret" };

    expect(desktopSettingsSectionIsDirty("status", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("about", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("models", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("appearance", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("general", form, baseline)).toBe(false);
    expect(desktopSettingsSectionIsDirty("mabang", form, baseline)).toBe(true);
    expect(desktopSettingsSectionIsDirty("feishu", form, baseline)).toBe(false);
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

describe("ZiNiao app candidate selection", () => {
  const v6 = { path: "D:\\ZiNiao\\ziniao.exe", version: "v6" } as const;
  const v5 = { path: "D:\\ZiNiao\\5.2\\SuperBrowser.exe", version: "v5" } as const;
  const setup = setupState();
  const saved = setup.ziniao;
  const form = { ...desktopSettingsForm(setup), ziniaoVersion: "v5" as const };
  const scan = { apps: [v6, v5], saved, form, platform: "win32", manual: false } as const;
  const missing = { ...saved, managed: true, username: "user", app_path: "D:\\ZiNiao\\5.1\\SuperBrowser.exe",
    app_version: "v5" as const, app_path_missing: true };
  const repair = { ...scan, saved: missing, form: { ...form, ziniaoAppPath: missing.app_path } };

  test("leaves the path empty after clearing a managed integration", () => {
    const cleared = { ...scan, saved: { ...saved, managed: true } };
    expect(selectZiniaoAppCandidate(cleared)).toBeNull();
    expect(selectZiniaoAppCandidate({ ...cleared, form: { ...form, ziniaoCompany: "  " } })).toBeNull();
  });

  test("uses the first candidate for an empty saved path with a saved or draft company or username", () => {
    expect(selectZiniaoAppCandidate({ ...scan, saved: { ...saved, username: "user" } })).toEqual(v6);
    expect(selectZiniaoAppCandidate({ ...scan, saved: { ...saved, company: "LXE" } })).toEqual(v6);
    expect(selectZiniaoAppCandidate({ ...scan, form: { ...form, ziniaoCompany: "LXE" } })).toEqual(v6);
    expect(selectZiniaoAppCandidate({ ...scan, form: { ...form, ziniaoUsername: "user" } })).toEqual(v6);
  });

  test("repairs a missing path only with the version currently selected in the form", () => {
    expect(selectZiniaoAppCandidate({ ...repair, apps: [v6] })).toBeNull();
    expect(selectZiniaoAppCandidate(repair)).toEqual(v5);
    expect(selectZiniaoAppCandidate({ ...repair, form: { ...repair.form, ziniaoVersion: "v6" } })).toEqual(v6);
    expect(selectZiniaoAppCandidate({ ...repair, platform: "darwin" })).toEqual(v6);
  });

  test("preserves a valid saved path and a path the user already edited", () => {
    expect(selectZiniaoAppCandidate({ ...repair, saved: { ...missing, app_path_missing: false } })).toBeNull();
    expect(selectZiniaoAppCandidate({ ...repair, form: { ...repair.form, ziniaoAppPath: v5.path } })).toBeNull();
  });

  test("manual detection prefers the selected version and falls back to the first candidate", () => {
    const manual = { ...scan, manual: true };
    expect(selectZiniaoAppCandidate(manual)).toEqual(v5);
    expect(selectZiniaoAppCandidate({ ...manual, apps: [v6] })).toEqual(v6);
    expect(selectZiniaoAppCandidate({ ...manual, apps: [] })).toBeNull();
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
    credentialDrafts: { deepseek: { apiKey: "draft-key", workspaceId: "" } }, workspaceRoot: "/draft-workspace" };
  const result = resetSettingsSection(current, next, "mabangTms");
  expect(result).toEqual({ ...current, mabangTmsAccount: "", mabangTmsPassword: "" });
  expect(current.mabangTmsPassword).toBe("secret-tms");
});

test("ERP settings only track credentials after Vietnam parameters move to the tool page", () => {
  const setup = setupState();
  const form = desktopSettingsForm(setup);
  expect(Object.keys(form).filter(key => key.startsWith("vietnam"))).toEqual([]);
  expect(hasSettingsDraft(form, form, "yacang")).toBe(false);
  expect(hasSettingsDraft({ ...form, yacangPassword: "new password" }, form, "yacang")).toBe(true);
});

test("model and device credentials mark their own sections independently of workspace changes", () => {
  const setup = setupState();
  const baseline = desktopSettingsForm(setup);
  const bailian = { provider: "bailian" as const, label: "Bailian", workspace_id: "ws", configured: true };
  const kimi = setup.local_model_providers[1]!;
  let form = withCredentialDraft(baseline, bailian, { apiKey: "   " });
  expect(desktopSettingsSectionIsDirty("models", form, baseline)).toBe(false);
  form = withCredentialDraft(form, bailian, { workspaceId: "" });
  expect(desktopSettingsSectionIsDirty("models", form, baseline)).toBe(true);
  form = withCredentialDraft(form, kimi, { apiKey: "fixture" });
  expect(credentialDraftFor(form, bailian)).toEqual({ apiKey: "", workspaceId: "" });
  form = withCredentialDraft(form, bailian, { workspaceId: "ws" });
  expect(credentialDraftFor(form, kimi).apiKey).toBe("fixture");
  expect(hasLocalCredentialDraft(form)).toBe(true);
  expect(hasSettingsDraft(form, baseline)).toBe(false);
  expect(desktopSettingsSectionIsDirty("account", form, baseline)).toBe(false);
  expect(desktopSettingsSectionIsDirty("account", form, baseline, true)).toBe(true);
  form = withCredentialDraft(form, kimi, null);
  form.workspaceRoot = "/another";
  expect(hasLocalCredentialDraft(form)).toBe(false);
  expect(desktopSettingsSectionIsDirty("general", form, baseline)).toBe(true);
});
