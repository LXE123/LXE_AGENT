import { app, session, type Session } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createLogger } from "@lxe/core";
import { browserStorageModes, type BrowserStorageMode } from "@lxe/desktop-protocol";

const log = createLogger("desktop.browser-storage");

// Only opaque identifiers live in this index. Chromium owns all site data.
interface StorageIndex {
  mode: BrowserStorageMode;
  profiles: Record<string, string>;
  retired: string[];
}

function load(path: string): StorageIndex {
  let raw: string;
  try { raw = readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { mode: "shared", profiles: {}, retired: [] };
    throw error;
  }
  let data: StorageIndex;
  try { data = JSON.parse(raw) as StorageIndex; }
  catch (cause) {
    throw new Error(`Cannot parse sidebar browser storage index ${path}. ${String(cause)}`, { cause });
  }
  const invalid = new Error(`Invalid sidebar browser storage index ${path}`);
  if (!data || !browserStorageModes.includes(data.mode) || !data.profiles || typeof data.profiles !== "object" ||
      Array.isArray(data.profiles) || !Array.isArray(data.retired)) throw invalid;
  const keys = Object.keys(data.profiles);
  const ids = [...Object.values(data.profiles), ...data.retired];
  // Never accept a filesystem path or a live profile as a deletion target.
  if (keys.some(k => data.mode === "shared" ? k !== "shared" : !/^[a-f0-9]{64}$/.test(k)) ||
      (data.mode === "temporary" && keys.length) ||
      ids.some(id => typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) ||
      new Set(ids).size !== ids.length) throw invalid;
  return data;
}

export class BrowserStorage {
  private readonly root = join(app.getPath("sessionData"), "sidebar-browser");
  private readonly file = join(this.root, "index.json");
  private index?: StorageIndex;
  private readonly live = new Map<string, Session>();
  private readonly startup: Promise<void>;

  constructor(private readonly configure: (profile: Session) => void) {
    // Open Chromium profiles can keep files locked until the process exits.
    // Only retry directories retired by a previous process, before opening any of them.
    this.startup = this.removeRetired().catch(error => log.error("browser_storage_cleanup_failed", { error }));
  }

  private get state() { return this.index ??= load(this.file); }
  get mode() { return this.state.mode; }

  private save(next: StorageIndex) {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const temp = this.file + ".tmp";
    try {
      writeFileSync(temp, JSON.stringify(next), { mode: 0o600 });
      renameSync(temp, this.file);
      this.index = next;
    } finally { rmSync(temp, { force: true }); }
  }

  private async removeRetired(ids = this.state.retired) {
    const removed = new Set<string>();
    const failures: string[] = [];
    for (const id of ids) {
      try {
        await rm(join(this.root, id), { recursive: true, force: true, maxRetries: 3 });
        removed.add(id);
      } catch (error) {
        failures.push(String(error));
      }
    }
    if (removed.size) this.save({ ...this.state, retired: this.state.retired.filter(id => !removed.has(id)) });
    if (failures.length) throw new Error(failures.join("\n"));
  }

  key(sessionId: string, directory: string) {
    if (this.mode === "shared") return "shared";
    const identity = this.mode === "session" ? sessionId : resolve(directory);
    return createHash("sha256").update(this.mode).update("\0").update(identity).digest("hex");
  }

  keyOf(profile: Session) {
    for (const [key, value] of this.live) if (value === profile) return key;
    throw new Error("The browser profile has already changed");
  }

  open(key: string): Session {
    const existing = this.live.get(key);
    if (existing) return existing;
    let profile: Session;
    if (this.mode === "temporary") {
      profile = session.fromPartition(`lxe-manual-${randomUUID()}`);
    } else {
      const id = this.state.profiles[key] ?? randomUUID();
      if (!this.state.profiles[key]) this.save({ ...this.state, profiles: { ...this.state.profiles, [key]: id } });
      profile = session.fromPath(join(this.root, id));
    }
    this.configure(profile);
    this.live.set(key, profile);
    return profile;
  }

  // Commit the new mapping before closing tabs. Even if cleanup is interrupted,
  // a subsequent visit must never reopen the old account or reuse its directory.
  async reset(mode: BrowserStorageMode, key: string | undefined, close: (profiles: Set<Session>) => void) {
    const profiles = { ...this.state.profiles };
    const retired = [...this.state.retired];
    const affected = new Set<Session>();
    const unopened: string[] = [];
    const keys = key === undefined ? new Set([...Object.keys(profiles), ...this.live.keys()]) : [key];
    for (const k of keys) {
      if (profiles[k]) {
        retired.push(profiles[k]);
        if (!this.live.has(k)) unopened.push(profiles[k]);
        delete profiles[k];
      }
      const profile = this.live.get(k);
      if (profile) affected.add(profile);
    }
    if (retired.length !== this.state.retired.length || this.mode !== mode) this.save({ mode, profiles, retired });
    for (const k of keys) this.live.delete(k);
    close(affected);
    const results = await Promise.allSettled([this.removeRetired(unopened), ...[...affected].flatMap(profile =>
      [profile.clearData(), profile.clearAuthCache(), profile.closeAllConnections()])]);
    const failures = results.flatMap(result => result.status === "rejected" ? [String(result.reason)] : []);
    if (failures.length) {
      throw new Error("Old browser data disconnected. Cleanup incomplete. Retired folders will be retried on restart.\n" + failures.join("\n"));
    }
  }

  async flush() {
    await this.startup;
    const results = await Promise.allSettled([...this.live.values()].map(async profile => {
      if (!profile.isPersistent()) return;
      profile.flushStorageData();
      await profile.cookies.flushStore();
    }));
    const failures = results.flatMap(result => result.status === "rejected" ? [String(result.reason)] : []);
    if (failures.length) throw new Error("Failed to flush sidebar browser data.\n" + failures.join("\n"));
  }
}
