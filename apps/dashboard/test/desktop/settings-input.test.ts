import { expect, test } from "bun:test";
import { clearIntegrationInput, desktopSettingsInput, settingsSaveAction } from "../../src/desktop/settings-input";
import { desktopSettingsForm } from "../../src/desktop/settings-model";
import { setupState } from "./settings-fixture-data";

test("settings submission follows the active section and both in-flight operations", () => {
  const setup = setupState();
  const form = desktopSettingsForm(setup);
  const input = { section: "base" as const, setup, form, saving: false, credentialBusy: false };
  expect(settingsSaveAction(input)).toBe("save");
  form.logProfile = "diagnostic";
  expect(settingsSaveAction(input)).toBe("confirmDiagnostic");
  expect(settingsSaveAction({ ...input, saving: true })).toBe("saving");
  expect(settingsSaveAction({ ...input, credentialBusy: true })).toBe("credentialBusy");
  expect(settingsSaveAction({ ...input, section: "account" })).toBe("hidden");
  setup.logging.profile = "diagnostic";
  expect(settingsSaveAction(input)).toBe("save");
});

test("saving omits untouched credentials and keeps platform-specific app selection", () => {
  const setup = setupState();
  const form = desktopSettingsForm(setup);
  expect(desktopSettingsInput(form, setup, "darwin")).toEqual({
    workspace_root: "/workspace", logging: { profile: "standard", retention_days: 7 },
    mabang: { action: "save", account: "seller" }, feishu: { action: "save", app_id: "cli_test" },
  });
  form.ziniaoVersion = "v5";
  form.ziniaoCompany = "company";
  form.feishuAppSecret = "new-secret";
  expect(desktopSettingsInput(form, setup, "darwin").ziniao).toMatchObject({ action: "save", app_version: "v6" });
  const windows = desktopSettingsInput(form, setup, "win32");
  expect(windows.ziniao).toMatchObject({ action: "save", app_version: "v5" });
  expect(windows.feishu).toMatchObject({ action: "save", app_secret: "new-secret" });
});

test("clearing an integration sends only the target and saved defaults unless a first workspace is needed", () => {
  const setup = setupState();
  const form = { ...desktopSettingsForm(setup), workspaceRoot: "/draft", logProfile: "diagnostic" as const,
    mabangPassword: "pending-password", localApiKey: "pending-key" };
  const expected = { workspace_root: "/workspace", logging: { profile: "standard", retention_days: 7 }, feishu: { action: "clear" } };
  expect(clearIntegrationInput(form, setup, "feishu")).toEqual(expected);
  expect(clearIntegrationInput(form, { ...setup, complete: false }, "feishu")).toEqual({ ...expected, workspace_root: "/draft" });
});
