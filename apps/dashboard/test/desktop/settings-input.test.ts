import { expect, test } from "bun:test";
import { clearIntegrationInput, desktopSettingsInput, settingsSaveAction } from "../../src/desktop/settings-input";
import { desktopSettingsForm, resetSettingsSection, ERP_INTEGRATIONS } from "../../src/desktop/settings-model";
import { setupState } from "./settings-fixture-data";

test("only a modified section can submit and only logging can ask for diagnostic confirmation", () => {
  const baseline = desktopSettingsForm(setupState());
  const form = { ...baseline, credentialDrafts: { deepseek: { apiKey: "pending", workspaceId: "" } }, logProfile: "diagnostic" as const };
  const input = { section: "general" as const, baseline, form, pending: null };
  expect(settingsSaveAction(input)).toBe("hidden");
  expect(settingsSaveAction({ ...input, section: "logging" })).toBe("confirmDiagnostic");
  form.workspaceRoot = "/changed";
  expect(settingsSaveAction(input)).toBe("save");
  expect(settingsSaveAction({ ...input, pending: "general" })).toBe("saving");
  expect(settingsSaveAction({ ...input, pending: "logging" })).toBe("blocked");
  expect(settingsSaveAction({ ...input, pending: "credential" })).toBe("blocked");
  expect(settingsSaveAction({ ...input, section: "logging", baseline: { ...baseline, logProfile: "diagnostic" } })).toBe("hidden");
});

test("save and clear isolate every integration, even when initial setup is incomplete", () => {
  const setup = setupState({ complete: false });
  const form = {
    ...desktopSettingsForm(setup), workspaceRoot: "/draft", credentialDrafts: { deepseek: { apiKey: "fixture", workspaceId: "" } },
    logProfile: "diagnostic" as const, ziniaoVersion: "v5" as const,
    feishuAppSecret: "secret", mabangPassword: "password",
  };
  for (const name of [...ERP_INTEGRATIONS, "feishu", "ziniao"] as const) {
    const input = desktopSettingsInput(name, form, setup, "darwin");
    expect(input).toEqual({ workspace_root: "/workspace", [name]: expect.objectContaining({ action: "save" }) });
    expect(clearIntegrationInput(setup, name)).toEqual({ workspace_root: "/workspace", [name]: { action: "clear" } });
  }
  expect(desktopSettingsInput("general", form, setup, "darwin")).toEqual({ workspace_root: "/draft" });
  expect(desktopSettingsInput("logging", form, setup, "darwin")).toEqual({
    workspace_root: "/workspace", logging: { profile: "diagnostic", retention_days: 7 },
  });
  expect(desktopSettingsInput("ziniao", form, setup, "darwin").ziniao).toMatchObject({ app_version: "v6" });
  const windows = desktopSettingsInput("ziniao", form, setup, "win32");
  expect(windows.ziniao).toMatchObject({ app_version: "v5" });
  expect(windows.ziniao).not.toHaveProperty("password");
  expect(desktopSettingsInput("feishu", form, setup, "win32").feishu?.app_secret).toBe("secret");
  expect(resetSettingsSection(form, setup, "feishu")).toEqual({ ...form, feishuAppSecret: "" });
});
