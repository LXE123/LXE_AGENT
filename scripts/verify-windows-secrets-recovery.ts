/** Run from the worktree root with bun. All profile data and bundles live under one fresh temporary directory. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const scenarios: string[] = [];
const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

async function verify(temporary: string) {
  assert.ok(["win32", "darwin"].includes(process.platform), "This qualification requires Windows or macOS Electron");
  const root = resolve(import.meta.dirname, "..");
  const build = await Bun.build({
    entrypoints: [join(root, "apps/desktop/test/fixtures/secrets-recovery.electron.ts")],
    outdir: temporary, naming: "fixture.cjs", format: "cjs", target: "node", external: ["electron"],
  });
  if (!build.success) throw new Error(build.logs.map(String).join("\n"));
  const electron = createRequire(join(root, "apps/desktop/package.json"))("electron") as string;
  const a = join(temporary, "profile-A");
  const b = join(temporary, "profile-B");
  mkdirSync(a);
  mkdirSync(b);
  function launch(profile: string, phase: string) {
    const env: NodeJS.ProcessEnv = { ...process.env, LXE_DATA_ROOT: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    const resultFile = join(profile, "fixture-result.json");
    rmSync(resultFile, { force: true });
    const child = spawnSync(electron, [build.outputs[0]!.path, `--user-data-dir=${join(profile, "electron/user-data")}`, `--phase=${phase}`], {
      cwd: root, env, timeout: 45_000, killSignal: "SIGKILL", encoding: "utf8", windowsHide: true,
    });
    if (child.error) throw new Error(`Electron ${phase}: ${child.error.message}\n${child.stderr ?? ""}`);
    const result = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) : undefined;
    if (child.status !== 0 || result?.ok !== true || result.phase !== phase) {
      throw new Error(`Electron ${phase} exited with ${child.status ?? child.signal}: ${result?.error ?? child.stderr}`);
    }
  }

  const secrets = join(a, "config/secrets.bin");
  const settings = join(a, "config/settings.json");
  const samples = () => ["db/sample", "workspace/sample"].map(name => hash(join(a, name)));
  const backups = () => readdirSync(join(a, "config")).filter(name => /^secrets\.bin\.corrupt-\d{8}T\d{6}Z(?:-[\da-f]{8})?\.bak$/u.test(name));
  function osCrypt(profile: string) {
    const file = join(profile, "electron/session-data/Local State");
    if (!existsSync(file) && process.platform === "darwin") return undefined;
    const crypt = JSON.parse(readFileSync(file, "utf8")).os_crypt;
    if (process.platform === "win32") assert.ok(crypt?.encrypted_key, "Missing profile encryption key in real Local State");
    return crypt;
  }

  launch(a, "seed");
  const originalKey = osCrypt(a);
  const originalConfig = hash(settings);
  const originalCredentials = hash(secrets);
  const originalData = samples();
  launch(a, "relaunch");
  assert.equal(hash(secrets), originalCredentials);
  assert.equal(hash(settings), originalConfig);
  assert.deepEqual(samples(), originalData);
  assert.ok(JSON.stringify(osCrypt(a)) === JSON.stringify(originalKey), "Profile encryption state changed on relaunch");
  scenarios.push("bind_quit_relaunch");

  function verifyReset() {
    const before = JSON.parse(readFileSync(settings, "utf8"));
    assert.equal(before.cloud.managed, true);
    assert.ok(before.integrations.ziniao.managed && before.integrations.mabang.managed);
    const oldBackups = new Set(backups());
    const damaged = hash(secrets);
    launch(a, "reset");
    const added = backups().filter(name => !oldBackups.has(name));
    assert.equal(added.length, 1);
    assert.equal(hash(join(a, "config", added[0]!)), damaged);
    assert.equal(existsSync(secrets), false);
    const after = JSON.parse(readFileSync(settings, "utf8"));
    assert.deepEqual(after, { ...before, cloud: { ...before.cloud, managed: false, device_name: "", device_id: "", vpn_ip: "",
      data_server_url: "", switch_in_progress: false } });
    assert.deepEqual(samples(), originalData);
    launch(a, "rebind");
    launch(a, "read-fresh");
    assert.deepEqual(samples(), originalData);
    assert.ok(JSON.stringify(osCrypt(a)) === JSON.stringify(originalKey), "Recovery changed profile encryption keys");
  }

  // Truncate the authenticated payload, retaining its real native header.
  writeFileSync(secrets, readFileSync(secrets).subarray(0, 4));
  const damaged = hash(secrets);
  for (const phase of ["exit", "blocked"]) {
    launch(a, phase);
    assert.equal(hash(secrets), damaged);
    assert.equal(hash(settings), originalConfig);
    assert.deepEqual(samples(), originalData);
    assert.deepEqual(backups(), []);
    assert.ok(JSON.stringify(osCrypt(a)) === JSON.stringify(originalKey), "Profile encryption state changed");
    scenarios.push("corrupt_" + phase);
  }
  verifyReset();
  scenarios.push("corrupt_reset_and_rebind");

  const corrupted = readFileSync(secrets);
  corrupted[corrupted.length - 1]! ^= 0xff;
  writeFileSync(secrets, corrupted);
  verifyReset();
  scenarios.push("tampered_ciphertext_reset_and_rebind");

  if (process.platform === "win32") {
    launch(b, "seed");
    assert.ok(osCrypt(b).encrypted_key !== originalKey.encrypted_key, "Expected distinct Windows Local State keys");
    copyFileSync(join(b, "config/secrets.bin"), secrets);
    verifyReset();
    scenarios.push("cross_profile_reset_and_rebind");
  }
}

const temporary = mkdtempSync(join(tmpdir(), "lxe-secrets-native-"));
try {
  await verify(temporary);
  console.log(JSON.stringify({ ok: true, platform: process.platform, scenarios,
    ...(process.platform === "darwin" && { skipped: ["Windows per-profile Local State keys and SID/elevation"] }) }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, platform: process.platform, scenarios, error: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
} finally {
  rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
