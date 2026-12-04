import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStoredJson } from "./stored-json";
import type { DesktopPlatform } from "@lxe/desktop-protocol";
import { loadLlmProviderCatalog, repositoryRoot, type LlmProviderCatalog } from "@lxe/core";
import {
  cloneConfig,
  cloneSecrets,
  objectValue,
  type DesktopConfig,
  type DesktopSecrets,
  parseConfig,
  parseSecrets,
  parseSettings,
} from "./model";

export interface SafeStoragePort {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

/** Read startup preferences without running migrations or opening the credential store. */
export function readPlaintextDesktopSettings(dataRoot: string): Record<string, unknown> {
  const directory = join(dataRoot, "config");
  let raw: string;
  try {
    raw = readFileSync(join(directory, "settings.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    raw = readFileSync(join(directory, "desktop.json"), "utf8");
  }
  const settings = parseStoredJson(raw);
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new TypeError("Expected desktop settings to be a JSON object");
  return objectValue(settings);
}

export function requireSafeStorage(storage: SafeStoragePort): void {
  if (!storage.isEncryptionAvailable()) {
    throw new Error("Secure credential storage is unavailable on this system");
  }
}

export function decryptDesktopSecretsBuffer(storage: SafeStoragePort, encrypted: Buffer): string {
  const prefix = encrypted.subarray(0, 3).toString("latin1");
  // Windows Electron can abort in native code if the 12-byte GCM nonce is incomplete.
  if ((prefix === "v10" || prefix === "v11" || prefix === "v20") && encrypted.length < 15) {
    throw new Error(`Truncated ${prefix} credential ciphertext (${encrypted.length} bytes; minimum 15)`);
  }
  return storage.decryptString(encrypted);
}

export interface DesktopConfigFileIo {
  write(descriptor: number, value: Buffer): void;
  sync(descriptor: number): void;
  rename(source: string, target: string): void;
}

interface CloudBindingReset {
  cloudStateReset: boolean;
  settingsError?: unknown;
}

export const PENDING_SECRETS_RESET_FILE = "secrets-reset.pending.json";

const SETTINGS_LOCK_STALE_MS = 30_000;

export class DesktopSettingsLockedError extends Error {
  constructor(readonly retryAfterMs: number) {
    super("settings.json is being updated by another process");
  }
}

const fileIo: DesktopConfigFileIo = {
  write: writeFileSync,
  sync: fsyncSync,
  rename: renameSync,
};

const persistenceError = (message: string, errors: unknown[]): AggregateError =>
  new AggregateError(errors, `${message}: ${errors.map(error =>
    error instanceof Error ? error.message : String(error)).join("; ")}`, { cause: errors[0] });

function removeAfterFailure(path: string, error: unknown): never {
  try {
    rmSync(path, { force: true });
  } catch (cleanupError) {
    throw persistenceError(`Configuration file cleanup failed (${path})`, [error, cleanupError]);
  }
  throw error;
}

export class DesktopConfigRepository {
  private readonly configPath: string;
  private readonly legacyConfigPath: string;
  private readonly lockPath: string;
  private readonly secretsPath: string;
  private readonly pendingResetPath: string;
  private observedConfig = false;
  private configFingerprint: string | undefined;
  readonly hadExistingConfig: boolean;

  constructor(
    dataRoot: string,
    private readonly safeStorage: SafeStoragePort,
    private readonly platform: DesktopPlatform,
    private readonly catalog: LlmProviderCatalog = loadLlmProviderCatalog(
      join(repositoryRoot(dirname(fileURLToPath(import.meta.url))), "config", "llm"),
    ),
    private readonly io: DesktopConfigFileIo = fileIo,
  ) {
    this.configPath = join(dataRoot, "config", "settings.json");
    this.legacyConfigPath = join(dataRoot, "config", "desktop.json");
    this.lockPath = join(dataRoot, "config", "settings.lock");
    this.secretsPath = join(dataRoot, "config", "secrets.bin");
    this.pendingResetPath = join(dataRoot, "config", PENDING_SECRETS_RESET_FILE);
    this.hadExistingConfig = existsSync(this.configPath) || existsSync(this.legacyConfigPath);
  }

  readConfig(): DesktopConfig {
    this.migrateLegacyConfigFile();
    try {
      const raw = readFileSync(this.configPath);
      const config = parseSettings(parseStoredJson(raw.toString("utf8")), this.platform, this.catalog);
      this.observeConfig(raw);
      return config;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.observeConfig(undefined);
      return cloneConfig(this.catalog);
    }
  }

  readSecrets(): DesktopSecrets {
    let encrypted: Buffer;
    try {
      encrypted = readFileSync(this.secretsPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return cloneSecrets();
    }
    this.requireSafeStorage();
    return parseSecrets(parseStoredJson(decryptDesktopSecretsBuffer(this.safeStorage, encrypted)));
  }

  requireSafeStorage(): void {
    requireSafeStorage(this.safeStorage);
  }

  commit(config: DesktopConfig, secrets: DesktopSecrets): void {
    this.withFileLock(() => {
      this.assertConfigUnchanged();
      this.requireSafeStorage();
      // Finish fallible preparation before replacing either live file.
      const nextConfig = Buffer.from(`${JSON.stringify(config, null, 2)}\n`, "utf8");
      const nextSecrets = this.safeStorage.encryptString(JSON.stringify(secrets));
      const previousSecrets = this.readRaw(this.secretsPath);
      this.writeRaw(this.secretsPath, nextSecrets);
      try {
        this.writeRaw(this.configPath, nextConfig);
      } catch (error) {
        // The atomic settings write failed without replacing settings.json.
        // Only secrets were published; do not rewrite untouched configuration.
        try {
          this.restoreRaw(this.secretsPath, previousSecrets);
        } catch (rollbackError) {
          throw persistenceError("Configuration save and credential rollback failed", [error, rollbackError]);
        }
        throw error;
      }
      this.observeConfig(nextConfig);
    });
  }

  /** Keep ordinary config commits out of the entire backup / reset / rollback transaction. */
  backupAndResetCloudBinding(stillUnreadable: () => boolean): (CloudBindingReset & { backupPath: string }) | undefined {
    return this.withFileLock(() => {
      if (!stillUnreadable()) return undefined;
      if (!lstatSync(this.secretsPath).isFile()) throw new Error(`Expected a regular credential file: ${this.secretsPath}`);
      const stamp = new Date().toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
      const base = `${this.secretsPath}.corrupt-${stamp}`;
      let backupPath = `${base}.bak`;
      while (lstatSync(backupPath, { throwIfNoEntry: false })) backupPath = `${base}-${randomUUID().slice(0, 8)}.bak`;
      this.writeJson(this.pendingResetPath, { schema: 1, backup_path: backupPath, started_at: new Date().toISOString() });
      try {
        this.io.rename(this.secretsPath, backupPath);
      } catch (error) {
        removeAfterFailure(this.pendingResetPath, error);
      }
      let reset: CloudBindingReset;
      try {
        reset = this.resetCloudBinding();
      } catch (error) {
        try {
          this.io.rename(backupPath, this.secretsPath);
        } catch (rollbackError) {
          throw persistenceError(`Cloud binding reset and credential rollback failed (backup: ${backupPath})`, [error, rollbackError]);
        }
        removeAfterFailure(this.pendingResetPath, error);
      }
      rmSync(this.pendingResetPath, { force: true });
      return { backupPath, ...reset };
    });
  }

  recoverInterruptedReset(): { completed: false } | ({ completed: true } & CloudBindingReset) | undefined {
    return this.withFileLock(() => {
      if (!existsSync(this.pendingResetPath)) return undefined;
      if (existsSync(this.secretsPath)) {
        rmSync(this.pendingResetPath, { force: true });
        return { completed: false };
      }
      const reset = this.resetCloudBinding();
      rmSync(this.pendingResetPath, { force: true });
      return { completed: true, ...reset };
    });
  }

  /** Called under settings.lock. Retain the on-disk representation of validated settings.json. */
  private resetCloudBinding(): CloudBindingReset {
    let settings: Record<string, unknown> | DesktopConfig;
    let migrateLegacy = false;
    try {
      const raw = this.readRaw(this.configPath);
      if (raw) {
        settings = objectValue(parseStoredJson(raw.toString("utf8")));
        parseSettings(settings, this.platform, this.catalog);
      } else {
        const legacyRaw = this.readRaw(this.legacyConfigPath);
        if (!legacyRaw) return { cloudStateReset: false };
        settings = parseConfig(parseStoredJson(legacyRaw.toString("utf8")), this.platform, this.catalog);
        migrateLegacy = true;
      }
    } catch (settingsError) {
      return { cloudStateReset: false, settingsError };
    }
    settings.cloud = {
      ...objectValue(settings.cloud),
      managed: false,
      device_id: "",
      device_name: "",
      vpn_ip: "",
      data_server_url: "",
      switch_in_progress: false,
    };
    const bytes = Buffer.from(`${JSON.stringify(settings, null, 2)}\n`);
    this.writeRaw(this.configPath, bytes);
    if (migrateLegacy) {
      try {
        this.archiveLegacyConfig();
      } catch (error) {
        removeAfterFailure(this.configPath, error);
      }
    }
    this.observeConfig(bytes);
    return { cloudStateReset: true };
  }

  private migrateLegacyConfigFile(): void {
    if (existsSync(this.configPath) || !existsSync(this.legacyConfigPath)) return;
    this.withFileLock(() => {
      if (existsSync(this.configPath) || !existsSync(this.legacyConfigPath)) return;
      const raw = readFileSync(this.legacyConfigPath, "utf8");
      const config = parseConfig(parseStoredJson(raw), this.platform, this.catalog);
      this.writeJson(this.configPath, config);
      this.archiveLegacyConfig();
      this.observeConfig(this.readRaw(this.configPath));
    });
  }

  private archiveLegacyConfig(): void {
    const base = `${this.legacyConfigPath}.migrated-v3.bak`;
    let backup = base;
    let timestamp = Date.now();
    while (lstatSync(backup, { throwIfNoEntry: false })) backup = `${base}.${timestamp++}`;
    this.io.rename(this.legacyConfigPath, backup);
  }

  private observeConfig(value: Buffer | undefined): void {
    this.observedConfig = true;
    this.configFingerprint = this.fingerprint(value);
  }

  private assertConfigUnchanged(): void {
    if (!this.observedConfig) return;
    const current = this.fingerprint(this.readRaw(this.configPath));
    if (current !== this.configFingerprint) {
      throw new Error("settings.json changed outside LXE Agent; reload it before saving");
    }
  }

  private fingerprint(value: Buffer | undefined): string | undefined {
    return value ? createHash("sha256").update(value).digest("hex") : undefined;
  }

  private withFileLock<T>(operation: () => T): T {
    mkdirSync(dirname(this.lockPath), { recursive: true });
    let descriptor: number;
    try {
      descriptor = openSync(this.lockPath, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const age = Date.now() - statSync(this.lockPath).mtimeMs;
      if (age <= SETTINGS_LOCK_STALE_MS) {
        throw new DesktopSettingsLockedError(SETTINGS_LOCK_STALE_MS + 1 - Math.max(0, Math.floor(age)));
      }
      unlinkSync(this.lockPath);
      descriptor = openSync(this.lockPath, "wx", 0o600);
    }
    try {
      return operation();
    } finally {
      closeSync(descriptor);
      rmSync(this.lockPath, { force: true });
    }
  }

  private readRaw(path: string): Buffer | undefined {
    try {
      return readFileSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  private restoreRaw(path: string, value: Buffer | undefined): void {
    if (value === undefined) {
      rmSync(path, { force: true });
      return;
    }
    this.writeRaw(path, value);
  }

  private writeJson(path: string, value: unknown): void {
    this.writeRaw(path, Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8"));
  }

  private writeRaw(path: string, value: Buffer): void {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    let descriptor: number | undefined;
    let created = false;
    try {
      descriptor = openSync(temporary, "wx", 0o600);
      created = true;
      this.io.write(descriptor, value);
      this.io.sync(descriptor);
      const closing = descriptor;
      descriptor = undefined;
      closeSync(closing);
      this.io.rename(temporary, path);
    } catch (error) {
      const errors = [error];
      if (descriptor !== undefined) {
        try { closeSync(descriptor); } catch (closeError) { errors.push(closeError); }
      }
      if (created) {
        try { rmSync(temporary, { force: true }); } catch (cleanupError) { errors.push(cleanupError); }
      }
      if (errors.length > 1) throw persistenceError(`Configuration file cleanup failed (${path})`, errors);
      throw error;
    }
  }
}
