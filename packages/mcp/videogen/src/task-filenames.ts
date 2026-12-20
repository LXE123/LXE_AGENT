import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { mediaStem } from "../../shared/media-output";

// HappyWan tasks can be resumed for 24 hours, including after the MCP process exits.
const lifetimeMs = 24 * 60 * 60 * 1000;
type Task = { workspace: string; workspaceId: string; taskId: string };
const taskKey = ({ workspace, workspaceId, taskId }: Task) =>
  createHash("sha256").update(JSON.stringify([workspace, workspaceId, taskId])).digest("hex");

export function videoTaskFilenames(dataRoot: string) {
  const directory = join(dataRoot, "cache");
  const path = join(directory, "videogen-filenames.sqlite3");
  return {
    // Poll requests carry only task_id. Resolve the original source before asking for
    // a fresh credential, including for unnamed tasks and after a process restart.
    bind(workspace: string, taskId: string, binding: string) {
      if (!/^(cloud|local):[a-f0-9]{64}$/u.test(binding)) throw new Error("Invalid video credential binding");
      mkdirSync(directory, { recursive: true });
      using db = new Database(path, { create: true });
      db.run("PRAGMA busy_timeout = 5000");
      db.run("CREATE TABLE IF NOT EXISTS bindings (id TEXT PRIMARY KEY, binding TEXT NOT NULL, expires INTEGER NOT NULL)");
      db.run("DELETE FROM bindings WHERE expires <= ?", [Date.now()]);
      db.run("INSERT OR REPLACE INTO bindings VALUES (?, ?, ?)",
        [taskKey({ workspace, taskId, workspaceId: "" }), binding, Date.now() + lifetimeMs]);
    },
    binding(workspace: string, taskId: string) {
      if (!existsSync(path)) return null;
      using db = new Database(path, { readonly: true });
      db.run("PRAGMA busy_timeout = 5000");
      if (!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bindings'").get()) return null;
      return db.query<{ binding: string }, [string, number]>("SELECT binding FROM bindings WHERE id = ? AND expires > ?")
        .get(taskKey({ workspace, taskId, workspaceId: "" }), Date.now())?.binding ?? null;
    },
    set(task: Task, filename: string) {
      const stem = mediaStem(filename);
      if (!stem) return;
      mkdirSync(directory, { recursive: true });
      using db = new Database(path, { create: true });
      db.run("PRAGMA busy_timeout = 5000");
      db.run("CREATE TABLE IF NOT EXISTS filenames (id TEXT PRIMARY KEY, stem TEXT NOT NULL, expires INTEGER NOT NULL)");
      const now = Date.now();
      db.run("DELETE FROM filenames WHERE expires <= ?", [now]);
      db.run("INSERT OR REPLACE INTO filenames VALUES (?, ?, ?)", [taskKey(task), stem, now + lifetimeMs]);
    },
    get(task: Task) {
      if (!existsSync(path)) return;
      using db = new Database(path, { readonly: true });
      db.run("PRAGMA busy_timeout = 5000");
      if (!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='filenames'").get()) return;
      return db.query<{ stem: string }, [string, number]>("SELECT stem FROM filenames WHERE id = ? AND expires > ?")
        .get(taskKey(task), Date.now())?.stem;
    },
  };
}
