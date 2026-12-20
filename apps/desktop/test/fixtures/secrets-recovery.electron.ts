import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { app, safeStorage, session } from "electron";
import { DesktopConfigStore, readDesktopLoggingEnvironment } from "../../src/main/config-store";
import { ensureStartupSecretsReady, probeDesktopSecrets } from "../../src/main/config-store/secrets-recovery";
import { configureElectronRuntimeState, prepareDesktopRuntimeState } from "../../src/main/data/runtime-state";
import { DesktopLoggingManager } from "../../src/main/logging";
import { normalizeDesktopPlatform } from "../../src/platform";

// Refuse to launch against a caller's ordinary data root, even if invoked directly.
const root = realpathSync(process.env.LXE_DATA_ROOT!);
const parent = dirname(root);
assert.equal(dirname(parent), realpathSync(tmpdir()));
assert.match(basename(parent), /^lxe-secrets-native-[A-Za-z0-9]+$/u);
assert.match(basename(root), /^profile-[AB]$/u);
const phase = process.argv.find(arg => arg.startsWith("--phase="))?.slice(8);
const platform = normalizeDesktopPlatform(process.platform);
const paths = prepareDesktopRuntimeState(root);
configureElectronRuntimeState(app, paths);
app.setName("LXE Secrets Recovery Verification");
app.disableHardwareAcceleration();
const secretsPath = join(root, "config/secrets.bin");
const localStatePath = join(paths.sessionData, "Local State");
const llmConfigRoot = join(process.cwd(), "config/llm");
const store = () => new DesktopConfigStore(root, paths.workspace, safeStorage, { platform, llmConfigRoot });

function credentials(label: string) {
  return { apiKey: `lxe_client_fixture.${label}_native_device_credential`,
    ziniao: `ziniao-native-fixture-${label}`, mabang: `mabang-native-fixture-${label}` };
}

function bind(label: string) {
  const secrets = credentials(label);
  const config = store();
  config.saveCloudEnrollment({ deviceId: "fixture", deviceName: "测试设备", vpnIp: "10.88.0.9",
    dataServerUrl: "http://10.88.0.1", tunnelName: "fixture-tunnel", apiKey: secrets.apiKey });
  config.save({ workspace_root: paths.workspace,
    ziniao: { action: "save", company: "测试公司", username: "fixture-zn", password: secrets.ziniao,
      app_path: process.execPath, webdriver_path: paths.workspace, app_version: "v6" },
    mabang: { action: "save", account: "fixture-mb", password: secrets.mabang },
  });
}

function checkCredentials(label: string) {
  const config = store();
  const secrets = credentials(label);
  const environment = config.environment();
  assert.equal(config.cloudConfiguration().managed, true);
  assert.ok(config.cloudIdentityCredential() === secrets.apiKey, "Device credential did not round-trip");
  assert.ok(environment.ZINIAO_PASSWORD === secrets.ziniao, "Ziniao credential did not round-trip");
  assert.ok(environment.MABANG_PASSWORD === secrets.mabang, "Mabang credential did not round-trip");
}

function assertDiagnostics(logPath: string, encrypted: Buffer, expectedError: string) {
  const raw = readFileSync(join(root, "logs/secrets-recovery-diagnostic.json"), "utf8");
  const diagnostic = JSON.parse(raw);
  const log = readFileSync(logPath, "utf8");
  const records = log.trim().split("\n").map(line => JSON.parse(line));
  const event = records.filter(record => record.message === "desktop_secrets_preflight_failed").at(-1);
  assert.ok(event && event.diagnostic.error_message === expectedError, "desktop.log did not retain the actual failure");
  assert.ok(diagnostic.error_message === expectedError);
  assert.equal(diagnostic.secrets_file.size, encrypted.length);
  assert.equal(diagnostic.local_state_file.path, localStatePath);
  assert.equal(diagnostic.local_state_file.exists, existsSync(localStatePath));
  assert.equal(diagnostic.settings_summary.affected_accounts.length, 3);
  if (platform === "win32") {
    assert.match(diagnostic.process_context.sid, /^S-1-\d+(?:-\d+)+$/u);
    assert.equal(typeof diagnostic.process_context.elevated, "boolean");
    assert.equal(diagnostic.local_state_file.has_os_crypt_encrypted_key, true);
  }
  if (phase === "blocked") {
    assert.equal(diagnostic.reset_self_test_error, "Injected self-test encryption failure");
    assert.ok(records.some(record => record.message === "desktop_secrets_reset_blocked_by_self_test"));
  }
  const forbidden = ["profile-A", "profile-B", "fresh"].flatMap(label => Object.values(credentials(label)));
  if (existsSync(localStatePath)) {
    const crypt = JSON.parse(readFileSync(localStatePath, "utf8")).os_crypt ?? {};
    forbidden.push(crypt.encrypted_key, crypt.app_bound_encrypted_key);
  }
  forbidden.push(encrypted.toString("base64"), encrypted.toString("hex"), JSON.stringify(encrypted.toJSON()),
    JSON.stringify(encrypted.toString("utf8")).slice(1, -1));
  for (const value of forbidden.filter(Boolean)) assert.ok(!(raw + log).includes(value), "Sensitive material in recovery output");
}

async function run() {
  assert.equal(app.getPath("sessionData"), paths.sessionData);
  assert.ok(safeStorage.isEncryptionAvailable(), "Electron safeStorage.isEncryptionAvailable() returned false");
  const manager = new DesktopLoggingManager({ dataRoot: root, environment: () => readDesktopLoggingEnvironment(root) });
  const logPath = manager.configure().file_path;
  try {
    if (phase === "seed") {
      bind(basename(root));
      writeFileSync(join(root, "db/sample"), "database fixture");
      writeFileSync(join(root, "workspace/sample"), "workspace fixture");
      // Initialize the real Chromium profile and allow it to flush Local State on clean quit.
      await session.defaultSession.cookies.set({ url: "https://fixture.invalid", name: "sample", value: "sample", expirationDate: Date.now() / 1000 + 600 });
      await session.defaultSession.cookies.flushStore();
      return;
    }

    const damaged = phase === "exit" || phase === "blocked" || phase === "reset";
    const responses = phase === "exit" ? [3] : phase === "blocked" ? [2, 1, 0, 3] : phase === "reset" ? [2, 1, 0] : [];
    const probe = probeDesktopSecrets(root, safeStorage);
    assert.equal(probe.ok, !damaged, "Unexpected real safeStorage probe result");
    const encrypted = damaged ? readFileSync(secretsPath) : undefined;
    // Chromium owns Local State across process launches. Check byte-for-byte around our recovery call.
    const localBefore = existsSync(localStatePath) ? readFileSync(localStatePath) : undefined;
    const result = await ensureStartupSecretsReady({
      dataRoot: root, platform, llmConfigRoot, appVersion: app.getVersion(), electronVersion: process.versions.electron,
      packaged: app.isPackaged, safeStorage: phase === "blocked" ? {
        isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
        decryptString: value => safeStorage.decryptString(value),
        encryptString: () => { throw new Error("Injected self-test encryption failure"); },
      } : safeStorage,
      showMessageBox: async () => {
        const response = responses.shift();
        assert.notEqual(response, undefined, "Unexpected native dialog");
        return { response: response! };
      },
      openDiagnostic: async () => { throw new Error("Unexpected request to open diagnostic"); },
    });
    assert.equal(responses.length, 0, "Expected dialog was not shown");
    assert.equal(result.action, phase === "exit" || phase === "blocked" ? "exit" : "continue");
    assert.equal(existsSync(localStatePath), localBefore !== undefined);
    if (localBefore) assert.ok(readFileSync(localStatePath).equals(localBefore), "Recovery changed Local State");
    if (encrypted && !probe.ok) {
      assert.equal(probe.stage, "decrypt");
      assert.ok(probe.error instanceof Error);
      assertDiagnostics(logPath, encrypted, probe.error.message);
    } else if (phase === "relaunch") {
      checkCredentials(basename(root));
    } else if (phase === "rebind") {
      assert.equal(store().cloudConfiguration().managed, false);
      bind("fresh");
      checkCredentials("fresh");
    } else if (phase === "read-fresh") {
      checkCredentials("fresh");
    } else {
      throw new Error(`Unknown fixture phase: ${phase}`);
    }
  } finally {
    await manager.close();
  }
}

app.whenReady().then(run).then(() => {
  writeFileSync(join(root, "fixture-result.json"), JSON.stringify({ ok: true, phase }));
  app.quit();
}).catch(error => {
  writeFileSync(join(root, "fixture-result.json"), JSON.stringify({ ok: false, phase, error: error instanceof Error ? error.message : String(error) }));
  app.exit(1);
});
