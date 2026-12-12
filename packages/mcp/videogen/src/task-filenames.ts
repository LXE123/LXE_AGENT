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
      return db.query<{ stem: string }, [string, number]>("SELECT stem FROM filenames WHERE id = ? AND expires > ?")
        .get(taskKey(task), Date.now())?.stem;
    },
  };
}
