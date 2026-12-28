import { createHash } from "node:crypto";
import type { Database } from "bun:sqlite";
import { mediaUsageSchema } from "@lxe/protocol/media-usage";
import type { JsonObject } from "@lxe/protocol";
import type { MediaUsageRecord } from "../engine/types";
import { normalizeUsageOwner } from "../statistics/usage-owner";
import { allPrepared, parseObject } from "./sql";
import type { UsageProgress } from "./usage-progress";

const imageCounters = mediaUsageSchema.pick({ usage: true, svg_usage: true });

export class MediaUsageStore {
  constructor(private readonly database: Database, private readonly progress: UsageProgress) {}

  static migrate(database: Database): void {
    if (database.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='image_usage_uploads'").get()) {
      database.exec("ALTER TABLE image_usage_uploads RENAME TO media_usage_uploads; DROP INDEX IF EXISTS idx_image_owner_sequence;");
    }
    database.exec(`
      CREATE TABLE IF NOT EXISTS media_usage (
        turn_id TEXT NOT NULL,
        tool_call_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        created_at REAL NOT NULL,
        kind TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        credential_source TEXT NOT NULL,
        input_images INTEGER NOT NULL,
        generated_images INTEGER NOT NULL,
        input_tokens INTEGER,
        output_tokens INTEGER,
        total_tokens INTEGER,
        usage_json TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        PRIMARY KEY (turn_id, tool_call_id)
      );
      CREATE INDEX IF NOT EXISTS idx_media_usage_kind_created ON media_usage (kind, created_at);
      CREATE TABLE IF NOT EXISTS media_usage_uploads (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        turn_id TEXT NOT NULL,
        tool_call_id TEXT NOT NULL,
        upload_owner TEXT NOT NULL,
        UNIQUE(turn_id, tool_call_id)
      );
      CREATE INDEX IF NOT EXISTS idx_media_owner_sequence ON media_usage_uploads(upload_owner, sequence);
      -- Legacy image records predate the queue. Derive identity only from the matching
      -- turn, never from today's logged-in user. A prior turn ACK does not cover images.
      INSERT INTO media_usage_uploads(turn_id, tool_call_id, upload_owner)
        SELECT m.turn_id, m.tool_call_id, t.upload_owner FROM media_usage m
        JOIN turn_usage t ON t.turn_id = m.turn_id AND t.session_id = m.session_id
        WHERE m.kind = 'image' AND NOT EXISTS (
          SELECT 1 FROM media_usage_uploads q WHERE q.turn_id = m.turn_id AND q.tool_call_id = m.tool_call_id
        ) ORDER BY m.created_at, m.rowid;
    `);
  }

  // Independent of recordTurn: a completed call survives a failed or cancelled script.
  recordMediaUsage(record: MediaUsageRecord): void {
    const { usage, svg_usage } = record;
    this.database.transaction(() => {
      const result = this.database.query(`
        INSERT INTO media_usage (
          turn_id, tool_call_id, session_id, created_at, kind, provider, model, credential_source,
          input_images, generated_images, input_tokens, output_tokens, total_tokens, usage_json, duration_ms, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(turn_id, tool_call_id) DO NOTHING
      `).run(
        record.turn_id, record.tool_call_id, record.session_id, record.created_at, record.kind,
        record.provider, record.model, record.credential_source, record.input_images, record.generated_images,
        usage?.input_tokens ?? null, usage?.output_tokens ?? null, usage?.total_tokens ?? null,
        JSON.stringify({ usage, svg_usage }), record.duration_ms, record.status,
      );
      if (result.changes) this.database.query(`
        INSERT INTO media_usage_uploads(turn_id, tool_call_id, upload_owner) VALUES (?, ?, ?)
      `).run(record.turn_id, record.tool_call_id, normalizeUsageOwner(record.upload_owner));
    })();
  }

  exportBatch(cutoff: number, limit: number, owner: string): JsonObject[] {
    if (owner === "unattributed") return [];
    const cursor = this.progress.initialize("media", owner, cutoff);
    const rows = allPrepared<{
      sequence: number; turn_id: string; tool_call_id: string; usage_json: string;
      created_at: number; kind: string; provider: string; model: string; credential_source: string;
      input_images: number; generated_images: number; duration_ms: number; status: string;
    }>(this.database, `
      SELECT q.sequence, m.turn_id, m.tool_call_id, m.created_at, m.kind, m.provider, m.model,
             m.credential_source, m.input_images, m.generated_images, m.duration_ms, m.status, m.usage_json
      FROM media_usage_uploads q JOIN media_usage m USING(turn_id, tool_call_id)
      WHERE q.upload_owner = ? AND q.sequence > ?
      ORDER BY q.sequence LIMIT ?
    `, owner, cursor, limit);
    return rows.map(({ turn_id, tool_call_id, usage_json, ...fields }) => {
      const source = fields.credential_source;
      let raw: unknown;
      try { raw = JSON.parse(usage_json); }
      catch (error) { return { sequence: fields.sequence, localError: String(error) }; }
      const counters = imageCounters.safeParse(raw);
      if (!counters.success) return { sequence: fields.sequence, localError: counters.error.message };
      return {
        ...fields, credential_source: source === "personal" || source === "company" ? source : "unknown",
        event_id: createHash("sha256").update(JSON.stringify([turn_id, tool_call_id])).digest("hex"),
        ...parseObject(counters.data),
      };
    });
  }
}
