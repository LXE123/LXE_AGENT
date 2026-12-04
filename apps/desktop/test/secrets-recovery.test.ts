import { afterEach, expect, mock, test } from "bun:test";
import { existsSync, fsyncSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import type { MessageBoxOptions } from "electron";
import { DesktopConfigStore, readDesktopLoggingEnvironment } from "../src/main/config-store";
import { cloneConfig, MODEL_AUTH_MIGRATION_VERSION } from "../src/main/config-store/model";
import { DesktopConfigRepository } from "../src/main/config-store/repository";
import { collectSecretsRecoveryDiagnostic, ensureStartupSecretsReady, probeDesktopSecrets } from "../src/main/config-store/secrets-recovery";
import { runMigrationCredentialProbe } from "../src/main/data/data-credentials";
import { DesktopLoggingManager } from "../src/main/logging";

const roots: string[] = [];
const managers: DesktopLoggingManager[] = [];
afterEach(async () => {
  for (const manager of managers.splice(0)) await manager.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const ciphertext = Buffer.from("v10-private-ciphertext-fixture");
const localKey = "sensitive-local-state-key";
const boundKey = "sensitive-bound-key";
const password = "privatepasswordsentinel";
const decryptError = new Error("OSCrypt decryption failed (fixture code 19)");

function fixture(...responses: number[]) {
  const root = mkdtempSync(join(tmpdir(), "lxe-secrets-recovery-"));
  roots.push(root);
  for (const directory of ["config", "workspace", "db", "electron/session-data", "migrations"]) mkdirSync(join(root, directory), { recursive: true });
  const config = cloneConfig();
  config.migration_version = MODEL_AUTH_MIGRATION_VERSION;
  config.workspace_root = join(root, "workspace");
  config.cloud = { managed: true, device_id: "id1", device_name: "测试设备", data_server_url: "http://10.88.0.1", vpn_ip: "10.88.0.3",
    tunnel_name: "keep-tunnel", switch_in_progress: true };
  Object.assign(config.integrations.ziniao, { managed: true, company: "Company" });
  Object.assign(config.integrations.mabang, { managed: true, account: "MB" });
  Object.assign(config.integrations.mabangTms, { managed: true });
  Object.assign(config.integrations.yacang, { managed: true, mobile: "YC" });
  Object.assign(config.integrations.shangman, { managed: true, tenant_id: "SM" });
  Object.assign(config.integrations.feishu, { managed: true, app_id: "app" });
  const settings = join(root, "config", "settings.json");
  const secrets = join(root, "config", "secrets.bin");
  const pending = join(root, "config", "secrets-reset.pending.json");
  const localState = join(root, "electron", "session-data", "Local State");
  const samples = ["db/sample", "workspace/sample", "config/auth.json"].map(name => join(root, name));
  for (const path of samples) writeFileSync(path, "{}");
  writeFileSync(secrets, ciphertext);
  writeFileSync(settings, JSON.stringify(config));
  writeFileSync(localState, JSON.stringify({ os_crypt: { encrypted_key: localKey, app_bound_encrypted_key: boundKey } }));
  writeFileSync(join(root, "migrations", "data-location-v1.json"), JSON.stringify({
    status: "complete", completedAt: "2026-01-01", source: "old-location", extra: password,
  }));
  const diagnosticPath = join(root, "logs", "secrets-recovery-diagnostic.json");
  const dialogs: MessageBoxOptions[] = [];
  const opened: string[] = [];
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => { if (value.equals(ciphertext)) throw decryptError; return value.toString(); },
  };
  const options = {
    dataRoot: root, platform: "win32" as const, appVersion: "fixture-app", electronVersion: "fixture-electron", packaged: true,
    llmConfigRoot: join(process.cwd(), "config", "llm"), safeStorage,
    whoami: async (scope: "user" | "groups") => scope === "user" ? '"domain\\test","S-1-5-21-123"' :
      '"本地组,""示例""","标签","S-1-16-12288","属性"',
    showMessageBox: async (dialog: MessageBoxOptions) => {
      dialogs.push(dialog);
      const response = responses.shift();
      if (response === undefined) throw new Error("Unexpected dialog: " + dialog.title);
      return { response };
    },
    openDiagnostic: async (path: string) => { opened.push(path); },
  };
  const snapshot = (paths = [secrets, settings, localState, ...samples]) => paths.map(path => ({
    hash: createHash("sha256").update(readFileSync(path)).digest("hex"), mtime: statSync(path).mtimeMs,
  }));
  const backups = () => readdirSync(join(root, "config")).filter(name => name.endsWith(".bak"));
  const diagnostic = () => JSON.parse(readFileSync(diagnosticPath, "utf8"));
  return { root, settings, secrets, pending, config, samples, localState, snapshot, backups, options, dialogs, opened, diagnosticPath, diagnostic };
}

test("missing and readable credentials continue without dialogs or diagnostics", async () => {
  const f = fixture();
  rmSync(f.secrets);
  f.options.safeStorage.isEncryptionAvailable = () => { throw new Error("Unexpected safeStorage access"); };
  expect(probeDesktopSecrets(f.root, f.options.safeStorage)).toEqual({ ok: true, status: "missing" });
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  writeFileSync(f.secrets, JSON.stringify({ mabang_password: password }));
  f.options.safeStorage.isEncryptionAvailable = () => true;
  expect(probeDesktopSecrets(f.root, f.options.safeStorage)).toEqual({ ok: true, status: "readable" });
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(f.dialogs).toBeEmpty();
  expect(existsSync(f.diagnosticPath)).toBeFalse();
});

test("probe preserves failures at each stage", () => {
  const f = fixture();
  const probe = () => probeDesktopSecrets(f.root, f.options.safeStorage);
  f.options.safeStorage.isEncryptionAvailable = () => false;
  expect(probe()).toMatchObject({ ok: false, stage: "safe_storage_unavailable", error: new Error("Secure credential storage is unavailable on this system") });
  f.options.safeStorage.isEncryptionAvailable = () => true;
  expect(probe()).toMatchObject({ ok: false, stage: "decrypt", error: decryptError });
  writeFileSync(f.secrets, "{");
  expect(probe()).toMatchObject({ ok: false, stage: "parse_json", error: expect.any(SyntaxError) });
  writeFileSync(f.secrets, '{"managed_llm_state":{}}');
  expect(probe()).toMatchObject({ ok: false, stage: "parse_schema", error: new Error("invalid managed LLM manifest") });
  rmSync(f.secrets);
  mkdirSync(f.secrets);
  expect(probe()).toMatchObject({ ok: false, stage: "read_file", error: expect.any(Error) });
});

test.each(["v10", "v11", "v20"])("both credential readers guard truncated %s ciphertext", prefix => {
  const f = fixture();
  const decryptString = mock((_encrypted: Buffer) => "{}");
  const storage = { ...f.options.safeStorage, decryptString };
  const repository = new DesktopConfigRepository(f.root, storage, f.options.platform);
  for (const length of [3, 4, 14]) {
    const encrypted = Buffer.alloc(length);
    encrypted.write(prefix);
    writeFileSync(f.secrets, encrypted);
    const error = new Error(`Truncated ${prefix} credential ciphertext (${length} bytes; minimum 15)`);
    expect(probeDesktopSecrets(f.root, storage)).toMatchObject({ ok: false, stage: "decrypt", error });
    expect(() => repository.readSecrets()).toThrow(error);
    expect(decryptString).not.toHaveBeenCalled();
  }
  const minimum = Buffer.alloc(15);
  minimum.write(prefix);
  writeFileSync(f.secrets, minimum);
  expect(probeDesktopSecrets(f.root, storage)).toEqual({ ok: true, status: "readable" });
  repository.readSecrets();
  expect(decryptString.mock.calls).toEqual([[minimum], [minimum]]);
});

test("migration rejects truncated v10 credentials before calling native decryption", async () => {
  const f = fixture();
  writeFileSync(f.secrets, ciphertext.subarray(0, 4));
  const decryptString = mock(() => "{}");
  const app = { setPath() {}, disableHardwareAcceleration() {}, whenReady: async () => {} };
  await expect(runMigrationCredentialProbe(realpathSync(f.root), app, { ...f.options.safeStorage, decryptString }))
    .rejects.toThrow("Truncated v10 credential ciphertext (4 bytes; minimum 15)");
  expect(decryptString).not.toHaveBeenCalled();
});

test("diagnostic and desktop.log preserve the actual error and allowlisted metadata", async () => {
  const f = fixture(3);
  const manager = new DesktopLoggingManager({ dataRoot: f.root, environment: () => readDesktopLoggingEnvironment(f.root) });
  managers.push(manager);
  const logPath = manager.configure().file_path;
  const original = f.snapshot();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "exit" });
  expect(f.snapshot()).toEqual(original);
  const diagnostic = f.diagnostic();
  expect(diagnostic).toMatchObject({
    timestamp: expect.any(String), platform: "win32", arch: process.arch, app_version: "fixture-app", electron_version: "fixture-electron",
    packaged: true, data_root: f.root, error_stage: "decrypt", error_message: decryptError.message, safe_storage_available: true,
    process_context: { username: userInfo().username, sid: "S-1-5-21-123", elevated: true },
    secrets_file: { path: f.secrets, size: ciphertext.length, exists: true, mtime_iso: expect.any(String), header_format: "v10" },
    local_state_file: { path: f.localState, exists: true, has_os_crypt_encrypted_key: true, has_app_bound_encrypted_key: true },
    data_location_marker: { exists: true, status: "complete", source: "old-location", completed_at: "2026-01-01" },
    settings_summary: { readable: true, cloud_managed: true, cloud_device_label: "测试设备", affected_accounts: [
      "公司设备绑定（测试设备）与受管 WireGuard 配置", "紫鸟账号（Company）", "马帮账号（MB）", "马帮 TMS 账号（已配置）",
      "雅仓账号（YC）", "上马 ERP 账号（SM）", "飞书应用（app）",
    ] },
  });
  const log = readFileSync(logPath, "utf8");
  expect(log).toContain("desktop_secrets_preflight_failed");
  expect(log).toContain("desktop_secrets_preflight_exited_by_user");
  expect(log).toContain(decryptError.message);
  expect(log).toContain("S-1-5-21-123");
  for (const sensitive of [localKey, boundKey, password, ciphertext.toString(), ciphertext.toString("hex"), ciphertext.toString("base64")]) {
    expect((log + JSON.stringify(diagnostic)).includes(sensitive)).toBeFalse();
  }
});

test("diagnostic redacts JSON parser input and survives unreadable metadata or failed whoami", async () => {
  const f = fixture(3);
  f.options.safeStorage.decryptString = () => password;
  f.options.whoami = async () => { throw new Error("whoami timed out"); };
  writeFileSync(f.settings, password);
  writeFileSync(f.localState, localKey);
  writeFileSync(join(f.root, "migrations/data-location-v1.json"), boundKey);
  await ensureStartupSecretsReady(f.options);
  expect(f.diagnostic()).toMatchObject({ error_stage: "parse_json",
    local_state_file: { has_app_bound_encrypted_key: "unreadable" }, data_location_marker: { exists: true, readable: false },
    settings_summary: { readable: false, affected_accounts: [] }, process_context: { sid: null, elevated: null, sid_error: "whoami timed out" } });
  expect(f.dialogs[0]?.detail).toContain("无法读取受影响的账号清单");
  for (const value of [password, localKey, boundKey]) expect(readFileSync(f.diagnosticPath, "utf8").includes(value)).toBeFalse();
  // Normal startup can encounter the same malformed settings after a confirmed backup.
  try {
    new DesktopConfigStore(f.root, f.config.workspace_root, f.options.safeStorage);
    throw new Error("Expected malformed settings to prevent startup");
  } catch (error) {
    expect(error).toBeInstanceOf(SyntaxError);
    expect((error as Error).stack?.includes(password)).toBeFalse();
  }
});

test("a storage error that echoes input is preserved in the probe and redacted in both diagnostic sinks", async () => {
  const f = fixture(3);
  const manager = new DesktopLoggingManager({ dataRoot: f.root, environment: () => readDesktopLoggingEnvironment(f.root) });
  managers.push(manager);
  const logPath = manager.configure().file_path;
  const actual = new Error(`decrypt failure: ${ciphertext.toString("hex")} / ${ciphertext.toString("base64")} / ${ciphertext}; password="${password}"`);
  f.options.safeStorage.decryptString = () => { throw actual; };
  const result = probeDesktopSecrets(f.root, f.options.safeStorage);
  expect(!result.ok && result.error === actual).toBeTrue();
  await ensureStartupSecretsReady(f.options);
  expect(f.diagnostic().error_message).toContain("decrypt failure: [redacted]");
  const output = readFileSync(logPath, "utf8") + readFileSync(f.diagnosticPath, "utf8");
  for (const value of [password, ciphertext.toString(), ciphertext.toString("hex"), ciphertext.toString("base64")]) {
    expect(output.includes(value)).toBeFalse();
  }
});

test("a failed retry refreshes the diagnostic and the next prompt", async () => {
  const f = fixture(0, 3);
  let attempt = 0;
  f.options.safeStorage.decryptString = () => { throw new Error(`decrypt attempt ${++attempt}`); };
  const before = f.snapshot();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "exit" });
  expect(f.dialogs[0]?.detail).toContain("decrypt attempt 1");
  expect(f.dialogs[1]?.detail).toContain("decrypt attempt 2");
  expect(f.diagnostic().error_message).toBe("decrypt attempt 2");
  expect(f.snapshot()).toEqual(before);
});

test("format classification only reads a prefix and errors have explicit truncation", async () => {
  const f = fixture();
  for (const [bytes, format] of [[Buffer.alloc(0), "empty"], [Buffer.from("v11tail"), "v11"], [Buffer.from("v20tail"), "v20"],
    [Buffer.from([1, 0, 0, 0, 0xd0, 0x8c, 0x9d, 0xdf]), "DPAPI"], [Buffer.from([0xff]), "other_binary"]] as const) {
    writeFileSync(f.secrets, bytes);
    const d = await collectSecretsRecoveryDiagnostic(f.options, { ok: false, stage: "decrypt", error: new Error("a".repeat(4001)) });
    expect(d.secrets_file.header_format).toBe(format);
    expect(d.error_message).toBe("a".repeat(4000) + " [truncated]");
  }
});

test("retry recovers on the second probe and preserves files", async () => {
  const f = fixture(0);
  let calls = 0;
  f.options.safeStorage.decryptString = () => { if (++calls === 1) throw decryptError; return "{}"; };
  const before = f.snapshot();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(calls).toBe(2);
  expect(f.snapshot()).toEqual(before);
  expect(f.dialogs).toHaveLength(1);
});

test("a diagnostic write failure leaves the native recovery choices available", async () => {
  const f = fixture(1, 3);
  writeFileSync(join(f.root, "logs"), "not a directory");
  const before = f.snapshot();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "exit" });
  expect(f.opened).toEqual([f.diagnosticPath]);
  expect(f.snapshot()).toEqual(before);
});

test("credentials that become readable during confirmation are preserved", async () => {
  const f = fixture(2, 1);
  let attempts = 0;
  f.options.safeStorage.decryptString = value => {
    if (!value.equals(ciphertext)) return value.toString();
    if (++attempts === 1) throw decryptError;
    return "{}";
  };
  const before = f.snapshot();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(f.snapshot()).toEqual(before);
  expect(f.backups()).toBeEmpty();
});

test("view diagnostic and cancel reset return to the primary dialog without changing files", async () => {
  const f = fixture(1, 2, 0, 3);
  const before = f.snapshot();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "exit" });
  expect(f.opened).toEqual([f.diagnosticPath]);
  expect(f.dialogs.map(d => d.type)).toEqual(["error", "error", "warning", "error"]);
  expect(f.dialogs[0]).toMatchObject({ title: "无法读取本地凭据", buttons: ["重试", "查看诊断", "重置本地凭据", "退出"], defaultId: 0, cancelId: 3, noLink: true });
  expect(f.dialogs[2]).toMatchObject({ buttons: ["取消", "确认备份并重置"], defaultId: 0, cancelId: 0, noLink: true });
  expect(f.snapshot()).toEqual(before);
  expect(f.backups()).toBeEmpty();
});

for (const mismatch of [false, true]) {
  test(`self-test ${mismatch ? "mismatch" : "exception"} blocks all reset mutations`, async () => {
    const f = fixture(2, 1, 0, 3);
    f.options.safeStorage.encryptString = () => { if (mismatch) return Buffer.from("wrong"); throw new Error("keychain locked (fixture)"); };
    const before = f.snapshot();
    expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "exit" });
    const detail = mismatch ? "safeStorage round-trip decrypted a different value" : "keychain locked (fixture)";
    expect(f.diagnostic().reset_self_test_error).toBe(detail);
    expect(f.dialogs[2]?.detail).toContain(detail);
    expect(f.snapshot()).toEqual(before);
    expect(f.backups()).toBeEmpty();
  });
}

test("confirmed reset backs up exact credential bytes, resets only binding and permits startup", async () => {
  const f = fixture(2, 1, 0);
  const protectedFiles = [f.localState, ...f.samples];
  const before = f.snapshot(protectedFiles);
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(f.backups()).toHaveLength(1);
  expect(f.backups()[0]).toMatch(/^secrets\.bin\.corrupt-\d{8}T\d{6}Z\.bak$/u);
  expect(readFileSync(join(f.root, "config", f.backups()[0]!)).equals(ciphertext)).toBeTrue();
  expect(existsSync(f.secrets)).toBeFalse();
  expect(existsSync(f.pending)).toBeFalse();
  expect(f.snapshot(protectedFiles)).toEqual(before);
  const reset = { ...f.config.cloud, managed: false, device_id: "", device_name: "", vpn_ip: "", data_server_url: "", switch_in_progress: false };
  expect(JSON.parse(readFileSync(f.settings, "utf8"))).toEqual({ ...f.config, cloud: reset });
  expect(new DesktopConfigStore(f.root, f.config.workspace_root, f.options.safeStorage).cloudConfiguration()).toMatchObject(reset);
});

test("startup completes an interrupted reset when credentials have already been backed up", async () => {
  const f = fixture();
  const backup = f.secrets + ".corrupt-20260101T000000Z.bak";
  writeFileSync(f.pending, JSON.stringify({ schema: 1, backup_path: backup, started_at: "2026-01-01T00:00:00.000Z" }));
  renameSync(f.secrets, backup);
  const lock = join(f.root, "config", "settings.lock");
  writeFileSync(lock, "");
  const lockTime = new Date(Date.now() - 29_900);
  utimesSync(lock, lockTime, lockTime);
  const protectedFiles = [backup, f.localState, ...f.samples];
  const before = f.snapshot(protectedFiles);
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(f.dialogs).toBeEmpty();
  expect(existsSync(f.pending)).toBeFalse();
  const reset = { ...f.config.cloud, managed: false, device_id: "", device_name: "", vpn_ip: "", data_server_url: "", switch_in_progress: false };
  expect(JSON.parse(readFileSync(f.settings, "utf8"))).toEqual({ ...f.config, cloud: reset });
  const store = new DesktopConfigStore(f.root, f.config.workspace_root, f.options.safeStorage);
  expect(store.cloudConfiguration()).toEqual({ ...reset, api_key_configured: false });
  expect(f.snapshot(protectedFiles)).toEqual(before);
});

test("startup clears a pre-rename marker and offers normal recovery with the original files", async () => {
  const f = fixture(3);
  writeFileSync(f.pending, JSON.stringify({ schema: 1, backup_path: f.secrets + ".corrupt-20260101T000000Z.bak",
    started_at: "2026-01-01T00:00:00.000Z" }));
  const before = f.snapshot();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "exit" });
  expect(f.dialogs.map(dialog => dialog.title)).toEqual(["无法读取本地凭据"]);
  expect(existsSync(f.pending)).toBeFalse();
  expect(f.snapshot()).toEqual(before);
  expect(f.backups()).toBeEmpty();
});

test("confirmed reset migrates legacy settings with the cloud binding cleared", async () => {
  const f = fixture(2, 1, 0);
  const legacyPath = join(f.root, "config", "desktop.json");
  rmSync(f.settings);
  const legacy = JSON.stringify({ ...f.config, schema_version: 3, feishu_app_id: "legacy-app",
    integrations: { ...f.config.integrations, feishu: undefined } });
  writeFileSync(legacyPath, legacy);
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(existsSync(legacyPath)).toBeFalse();
  expect(readFileSync(legacyPath + ".migrated-v3.bak", "utf8")).toBe(legacy);
  const reset = { ...f.config.cloud, managed: false, device_id: "", device_name: "", vpn_ip: "", data_server_url: "", switch_in_progress: false };
  expect(JSON.parse(readFileSync(f.settings, "utf8"))).toEqual({ ...f.config, cloud: reset,
    integrations: { ...f.config.integrations, feishu: { managed: true, app_id: "legacy-app" } } });
  const store = new DesktopConfigStore(f.root, f.config.workspace_root, f.options.safeStorage);
  expect(store.cloudConfiguration()).toEqual({ ...reset, api_key_configured: false });
});

test("a legacy archive failure restores the credentials and removes the newly published settings", async () => {
  const f = fixture(2, 1, 0, 3);
  const legacyPath = join(f.root, "config", "desktop.json");
  renameSync(f.settings, legacyPath);
  const before = f.snapshot([legacyPath, f.secrets]);
  const fileIo = { write: writeFileSync, sync: fsyncSync, rename(source: string, target: string) {
    if (source === legacyPath) throw new Error("legacy archive denied");
    renameSync(source, target);
  } };
  expect(await ensureStartupSecretsReady({ ...f.options, fileIo })).toEqual({ action: "exit" });
  expect(f.dialogs[2]?.detail).toContain("legacy archive denied");
  expect(existsSync(f.settings)).toBeFalse();
  expect(existsSync(f.pending)).toBeFalse();
  expect(f.snapshot([legacyPath, f.secrets])).toEqual(before);
  expect(f.backups()).toBeEmpty();
});

test("a failed credential rename clears the pending marker written for that backup", async () => {
  const f = fixture(2, 1, 0, 3);
  const before = f.snapshot();
  const fileIo = { write: writeFileSync, sync: fsyncSync, rename(source: string, target: string) {
    if (source === f.secrets) {
      const marker = JSON.parse(readFileSync(f.pending, "utf8"));
      expect(marker).toEqual({ schema: 1, backup_path: target, started_at: new Date(marker.started_at).toISOString() });
      throw new Error("credential rename denied");
    }
    renameSync(source, target);
  } };
  expect(await ensureStartupSecretsReady({ ...f.options, fileIo })).toEqual({ action: "exit" });
  expect(f.dialogs[2]?.detail).toContain("credential rename denied");
  expect(existsSync(f.pending)).toBeFalse();
  expect(f.snapshot()).toEqual(before);
  expect(f.backups()).toBeEmpty();
});

test("Retry finishes a pending reset after a failed credential rollback", async () => {
  const f = fixture(2, 1, 0, 0);
  let failSettingsWrite = true;
  const fileIo = { write: writeFileSync, sync: fsyncSync, rename(source: string, target: string) {
    if (target === f.settings && failSettingsWrite) {
      failSettingsWrite = false;
      throw new Error("settings rename denied");
    }
    if (target === f.secrets) throw new Error("backup restore denied");
    renameSync(source, target);
  } };
  expect(await ensureStartupSecretsReady({ ...f.options, fileIo })).toEqual({ action: "continue" });
  expect(f.dialogs[2]?.detail).toContain("backup restore denied");
  expect(existsSync(f.pending)).toBeFalse();
  expect(JSON.parse(readFileSync(f.settings, "utf8")).cloud.managed).toBeFalse();
});

function blockSettingsRead(path: string) {
  // A directory at the file path produces a real read error even on privileged Windows runners.
  const saved = path + ".saved";
  renameSync(path, saved);
  mkdirSync(path);
  return () => {
    rmdirSync(path);
    renameSync(saved, path);
  };
}

test("a settings read error rolls back the confirmed reset and allows a later retry", async () => {
  const f = fixture(2, 1, 0, 3, 2, 1, 0);
  const restore = blockSettingsRead(f.settings);
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "exit" });
  expect(f.dialogs[2]?.detail).toMatch(/EISDIR|EACCES|EPERM/u);
  expect(readFileSync(f.secrets)).toEqual(ciphertext);
  expect(f.backups()).toBeEmpty();
  expect(existsSync(f.pending)).toBeFalse();

  restore();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(new DesktopConfigStore(f.root, f.config.workspace_root, f.options.safeStorage).cloudConfiguration())
    .toMatchObject({ managed: false, api_key_configured: false });
});

test("an interrupted reset keeps its marker until legacy settings can be read on restart", async () => {
  const f = fixture();
  const legacy = join(f.root, "config", "desktop.json");
  renameSync(f.settings, legacy);
  const restore = blockSettingsRead(legacy);
  const backup = f.secrets + ".corrupt-20260101T000000Z.bak";
  writeFileSync(f.pending, JSON.stringify({ schema: 1, backup_path: backup, started_at: "2026-01-01T00:00:00.000Z" }));
  renameSync(f.secrets, backup);
  const before = f.snapshot([backup, f.pending]);

  await expect(ensureStartupSecretsReady(f.options)).rejects.toThrow(/EISDIR|EACCES|EPERM/u);
  expect(f.snapshot([backup, f.pending])).toEqual(before);
  restore();
  expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
  expect(existsSync(f.pending)).toBeFalse();
  expect(readFileSync(backup)).toEqual(ciphertext);
  expect(new DesktopConfigStore(f.root, f.config.workspace_root, f.options.safeStorage).cloudConfiguration())
    .toMatchObject({ managed: false, api_key_configured: false });
});

for (const corrupt of [true, false]) {
  test(`reset skips ${corrupt ? "malformed" : "missing"} settings`, async () => {
    const f = fixture(2, 1, 0);
    if (corrupt) writeFileSync(f.settings, "{");
    else rmSync(f.settings);
    expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
    expect(f.backups()).toHaveLength(1);
    expect(f.dialogs.at(-1)?.detail).toContain(corrupt ? "设置无法读取" : "未找到 settings.json");
    expect(existsSync(f.settings)).toBe(corrupt);
    if (corrupt) expect(readFileSync(f.settings, "utf8")).toBe("{");
  });
}

for (const failRollback of [false, true]) {
  test(`settings publication failure ${failRollback ? "reports both errors" : "rolls back the credential backup"}`, async () => {
    const f = fixture(2, 1, 0, 3);
    const before = f.snapshot();
    const fileIo = { write: writeFileSync, sync: fsyncSync, rename(source: string, target: string) {
      expect(existsSync(join(f.root, "config/settings.lock"))).toBeTrue();
      if (target === f.settings) throw new Error("settings rename denied");
      if (failRollback && target === f.secrets) throw new Error("backup restore denied");
      renameSync(source, target);
    } };
    expect(await ensureStartupSecretsReady({ ...f.options, fileIo })).toEqual({ action: "exit" });
    expect(f.dialogs[2]?.detail).toContain("settings rename denied");
    expect(existsSync(f.pending)).toBe(failRollback);
    if (failRollback) {
      expect(f.dialogs[2]?.detail).toContain("backup restore denied");
      expect(f.backups()).toHaveLength(1);
      await expect(ensureStartupSecretsReady({ ...f.options, fileIo })).rejects.toThrow("settings rename denied");
      expect(existsSync(f.pending)).toBeTrue();
      expect(await ensureStartupSecretsReady(f.options)).toEqual({ action: "continue" });
      expect(existsSync(f.pending)).toBeFalse();
      expect(JSON.parse(readFileSync(f.settings, "utf8")).cloud.managed).toBeFalse();
    } else {
      expect(f.snapshot()).toEqual(before);
      expect(f.backups()).toBeEmpty();
    }
  });
}
