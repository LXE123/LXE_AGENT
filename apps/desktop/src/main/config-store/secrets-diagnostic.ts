import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { createLogger, sanitizeLogValue } from "@lxe/core";
import type { DesktopPlatform } from "@lxe/desktop-protocol";
import { objectValue } from "./model";
import { readPlaintextDesktopSettings, type SafeStoragePort } from "./repository";
import { redactJsonErrorMessage } from "./stored-json";
import type { SecretsProbeFailure } from "./secrets-recovery";

const logger = createLogger("desktop.secrets");
type Whoami = (scope: "user" | "groups") => Promise<string>;

export interface DiagnosticOptions {
  dataRoot: string;
  safeStorage: SafeStoragePort;
  platform: DesktopPlatform;
  appVersion: string;
  electronVersion: string;
  packaged: boolean;
  whoami?: Whoami;
}

export function recoveryErrorMessage(error: unknown, encrypted?: Buffer): string {
  let message = error instanceof Error ? error.message : String(sanitizeLogValue(error));
  if (error instanceof SyntaxError) message = redactJsonErrorMessage(message);
  message = message
    .replace(/<Buffer [\da-f .]*(?:\d+ more bytes?)?>/giu, "[redacted]")
    .replace(/(\b[\w-]*(?:password|secret|token|api[_-]?key|encrypted_key|private_key|ciphertext)["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;]+)/giu, "$1[redacted]");
  // Some storage adapters echo their input. Only encode it for comparison
  // when the exception is long enough to contain the buffer.
  if (encrypted?.length && encrypted.length <= message.length * 4) {
    for (const encoding of ["hex", "base64", "utf8"] as const) {
      const value = encrypted.toString(encoding);
      if (value && message.includes(value)) message = message.replaceAll(value, "[redacted]");
    }
  }
  const bounded = message.length > 4000 ? message.slice(0, 4000) + " [truncated]" : message;
  return String(sanitizeLogValue(bounded));
}

const runWhoami: Whoami = async scope => {
  const executable = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe");
  const { stdout } = await promisify(execFile)(executable, [`/${scope}`, "/fo", "csv", "/nh"], { timeout: 3000, windowsHide: true });
  return stdout;
};

async function whoamiSids(run: Whoami, scope: "user" | "groups") {
  try {
    const output = await run(scope);
    const sids: string[] = [];
    for (const row of output.split(/\r?\n/u)) {
      // Read whole quoted CSV fields, including escaped quotes and commas in display names.
      const fields = [...row.matchAll(/"((?:[^"]|"")*)"(?:,|$)/gu)];
      const sid = fields[scope === "user" ? 1 : 2]?.[1];
      if (sid && /^S-1-\d+(?:-\d+)+$/u.test(sid)) sids.push(sid);
    }
    return { sids };
  } catch (error) {
    return { sids: [], error: recoveryErrorMessage(error) };
  }
}

async function processContext(options: DiagnosticOptions) {
  let username: string | null = null;
  try { username = userInfo().username; } catch { /* Unavailable on some hosts. */ }
  if (options.platform !== "win32") return { username };
  const run = options.whoami ?? runWhoami;
  const [user, groups] = await Promise.all([whoamiSids(run, "user"), whoamiSids(run, "groups")]);
  return {
    username, sid: user.sids[0] ?? null,
    elevated: groups.sids.length ? groups.sids.some(sid => sid === "S-1-16-12288" || sid === "S-1-16-16384") : null,
    ...(user.error && { sid_error: user.error }), ...(groups.error && { elevation_error: groups.error }),
  };
}

function fileMetadata(path: string) {
  try {
    const stat = statSync(path);
    return { path, exists: true, size: stat.size, mtime_iso: stat.mtime.toISOString() };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    return { path, exists: missing ? false : null, size: null, mtime_iso: null };
  }
}

function headerFormat(path: string, size: number | null) {
  if (size === null) return null;
  if (!size) return "empty";
  const descriptor = openSync(path, "r");
  try {
    const prefix = Buffer.alloc(8);
    const count = readSync(descriptor, prefix, 0, prefix.length, 0);
    const version = prefix.toString("latin1", 0, 3);
    if (["v10", "v11", "v20"].includes(version)) return version;
    if (count === 8 && prefix.equals(Buffer.from([1, 0, 0, 0, 0xd0, 0x8c, 0x9d, 0xdf]))) return "DPAPI";
    return "other_binary";
  } finally {
    closeSync(descriptor);
  }
}

function secretsFile(path: string) {
  const meta = fileMetadata(path);
  try { return { ...meta, header_format: headerFormat(path, meta.size) }; }
  catch { return { ...meta, header_format: null }; }
}

function localStateFile(path: string) {
  const meta = fileMetadata(path);
  try {
    const crypt = objectValue(objectValue(JSON.parse(readFileSync(path, "utf8"))).os_crypt);
    return { ...meta, has_os_crypt_encrypted_key: typeof crypt.encrypted_key === "string",
      has_app_bound_encrypted_key: typeof crypt.app_bound_encrypted_key === "string" };
  } catch {
    const presence = meta.exists === false ? false : "unreadable";
    return { ...meta, has_os_crypt_encrypted_key: presence, has_app_bound_encrypted_key: presence };
  }
}

const stringField = (value: unknown) => typeof value === "string" ? value : null;

function dataLocationMarker(dataRoot: string) {
  try {
    const record = objectValue(JSON.parse(readFileSync(join(dataRoot, "migrations", "data-location-v1.json"), "utf8")));
    return { exists: true, status: stringField(record.status), completed_at: stringField(record.completedAt ?? record.completed_at),
      source: stringField(record.source) };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { exists: false } : { exists: true, readable: false };
  }
}

function settingsSummary(dataRoot: string) {
  const affected_accounts: string[] = [];
  try {
    const settings = readPlaintextDesktopSettings(dataRoot);
    const cloud = objectValue(settings.cloud);
    const cloud_device_label = stringField(cloud.device_name) || stringField(cloud.device_id) || "";
    if (cloud.managed === true) affected_accounts.push(`公司设备绑定（${cloud_device_label || "已绑定设备"}）与受管 WireGuard 配置`);
    const integrations = objectValue(settings.integrations);
    function account(key: string, label: string, ...fields: string[]) {
      const item = objectValue(integrations[key]);
      if (item.managed === true) {
        const name = fields.map(field => stringField(item[field])).find(Boolean) || "已配置";
        affected_accounts.push(`${label}（${name}）`);
      }
    }
    account("ziniao", "紫鸟账号", "username", "company");
    account("mabang", "马帮账号", "account");
    account("mabangTms", "马帮 TMS 账号", "account");
    account("yacang", "雅仓账号", "mobile");
    account("shangman", "上马 ERP 账号", "username", "tenant_id");
    account("feishu", "飞书应用", "app_id");
    const otherBots = objectValue(integrations.feishu).additional_app_ids;
    if (Array.isArray(otherBots)) for (const id of otherBots) {
      if (stringField(id)) affected_accounts.push(`飞书应用（${id}）`);
    }
    return { readable: true, cloud_managed: cloud.managed === true, cloud_device_label, affected_accounts };
  } catch (error) {
    return { readable: false, error: recoveryErrorMessage(error), cloud_managed: false, cloud_device_label: "", affected_accounts };
  }
}

export async function collectSecretsRecoveryDiagnostic(options: DiagnosticOptions, failure: SecretsProbeFailure) {
  const { dataRoot } = options;
  let available: boolean | null = null;
  try { available = options.safeStorage.isEncryptionAvailable(); } catch { /* The probe retains the original exception. */ }
  return {
    timestamp: new Date().toISOString(), platform: options.platform, arch: process.arch,
    app_version: options.appVersion, electron_version: options.electronVersion, packaged: options.packaged, data_root: dataRoot,
    error_stage: failure.stage, error_message: failure.redactedMessage ?? recoveryErrorMessage(failure.error), safe_storage_available: available,
    process_context: await processContext(options),
    secrets_file: secretsFile(join(dataRoot, "config", "secrets.bin")),
    local_state_file: localStateFile(join(dataRoot, "electron", "session-data", "Local State")),
    data_location_marker: dataLocationMarker(dataRoot), settings_summary: settingsSummary(dataRoot),
  };
}

export type SecretsDiagnostic = Awaited<ReturnType<typeof collectSecretsRecoveryDiagnostic>> & { reset_self_test_error?: string };

export function persistSecretsDiagnostic(path: string, diagnostic: SecretsDiagnostic): void {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temporary, JSON.stringify(diagnostic, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    logger.error("desktop_secrets_diagnostic_write_failed", { error: recoveryErrorMessage(error) });
    try { rmSync(temporary, { force: true }); } catch (cleanupError) {
      logger.error("desktop_secrets_diagnostic_cleanup_failed", { error: recoveryErrorMessage(cleanupError) });
    }
  }
}
