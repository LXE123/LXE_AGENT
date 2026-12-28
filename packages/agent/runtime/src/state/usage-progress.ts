import type { Database } from "bun:sqlite";

export type UsageStream = "turns" | "media";

// A server migration carries the database with it. URLs are transport details.
// The cursor covers both acknowledged rows and explicitly quarantined records.
export class UsageProgress {
  constructor(private readonly db: Database) {}

  static migrate(db: Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage_sync_progress (
        stream TEXT NOT NULL, upload_owner TEXT NOT NULL, processed_sequence INTEGER NOT NULL,
        PRIMARY KEY (stream, upload_owner)
      );
      CREATE TABLE IF NOT EXISTS usage_sync_rejections (
        stream TEXT NOT NULL, upload_owner TEXT NOT NULL, sequence INTEGER NOT NULL,
        reason TEXT NOT NULL, rejected_at REAL NOT NULL,
        PRIMARY KEY (stream, upload_owner, sequence)
      );
    `);
    // Acknowledgements were cumulative across all lower sequences for this owner.
    for (const [table, stream, owner] of [
      ["turn_usage_sync_cursors", "turns", "upload_owner"],
      ["turn_usage_sync_state", "turns", "'device'"],
      ["image_usage_sync_cursors", "media", "upload_owner"],
    ] as const) {
      if (!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) continue;
      db.exec(`
        INSERT INTO usage_sync_progress(stream, upload_owner, processed_sequence)
          SELECT '${stream}', ${owner}, MAX(acknowledged_sequence) FROM ${table} GROUP BY ${owner}
        ON CONFLICT(stream, upload_owner) DO UPDATE SET
          processed_sequence = MAX(processed_sequence, excluded.processed_sequence);
        DROP TABLE ${table};
      `);
    }
  }

  current(stream: UsageStream, owner: string): number | undefined {
    const row = this.db.query<{ processed_sequence: number }, [string, string]>(
      "SELECT processed_sequence FROM usage_sync_progress WHERE stream=? AND upload_owner=?",
    ).get(stream, owner);
    return row?.processed_sequence;
  }

  initialize(stream: UsageStream, owner: string, cutoff: number): number {
    const saved = this.current(stream, owner);
    if (saved !== undefined) return saved;
    const source = stream === "turns"
      ? "turn_usage q WHERE q.upload_owner=? AND q.started_at >= ?"
      : "media_usage_uploads q JOIN media_usage m USING(turn_id, tool_call_id) WHERE q.upload_owner=? AND m.created_at >= ?";
    const table = stream === "turns" ? "turn_usage" : "media_usage_uploads";
    this.db.query(`
      INSERT OR IGNORE INTO usage_sync_progress(stream, upload_owner, processed_sequence) VALUES (
        ?, ?, COALESCE((SELECT MIN(q.sequence)-1 FROM ${source}), (SELECT MAX(sequence) FROM ${table}), 0)
      )
    `).run(stream, owner, owner, cutoff);
    return this.current(stream, owner)!;
  }

  advance(stream: UsageStream, owner: string, sequence: number): void {
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error("Invalid usage sequence");
    const result = this.db.query(`
      UPDATE usage_sync_progress SET processed_sequence = MAX(processed_sequence, ?)
      WHERE stream=? AND upload_owner=?
    `).run(sequence, stream, owner);
    if (!result.changes) throw new Error("Usage stream not initialized");
  }

  quarantine(stream: UsageStream, owner: string, sequence: number, reason: string): void {
    this.db.transaction(() => {
      this.db.query(`
        INSERT OR IGNORE INTO usage_sync_rejections(stream, upload_owner, sequence, reason, rejected_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(stream, owner, sequence, reason.slice(0, 1024), Date.now() / 1000);
      this.advance(stream, owner, sequence);
    })();
  }
}
