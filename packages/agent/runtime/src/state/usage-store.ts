import { createHash, randomUUID } from "node:crypto";
import type { Database, SQLQueryBindings } from "bun:sqlite";
import { mediaUsageSchema } from "@lxe/protocol/media-usage";
import type { JsonObject } from "@lxe/protocol";
import type { MediaUsageRecord, RuntimeTurnUsageRecord } from "../engine/types";
import { allPrepared, clippedText, getPrepared, parseObject, text } from "./sql";

const imageCounters = mediaUsageSchema.pick({ usage: true, svg_usage: true });
const credentialSource = (value: unknown) => value === "personal" || value === "company" ? value : "unknown";

// Read-only statistics normalization. Uploads and stored events retain their original values.
const chatTokens = "input_tokens + output_tokens + cache_read_input_tokens + cache_creation_input_tokens";
const statisticsModule = "CASE WHEN module = 'amazon_replenish' THEN 'replenishment' ELSE module END";

/**
 * Owns local media usage, per-turn telemetry, tool/skill counters and the
 * turn export cursor. Deliberately independent of session lifecycle — usage
 * rows outlive the sessions they describe so exports are never lost.
 */
export class UsageStore {
  constructor(private readonly database: Database) {}

  /**
   * Creates and migrates the usage tables. Run it inside the caller's startup
   * transaction; when agent_sessions is already present it also backfills the
   * columns that were added after those rows were written.
   */
  static migrate(database: Database): void {
    database.exec(`
      CREATE TABLE IF NOT EXISTS turn_usage (
        turn_id TEXT PRIMARY KEY,
        upload_owner TEXT NOT NULL DEFAULT 'device',
        credential_source TEXT NOT NULL DEFAULT 'unknown',
        sequence INTEGER,
        session_id TEXT NOT NULL,
        started_at REAL NOT NULL,
        platform TEXT NOT NULL DEFAULT '',
        bot_app_id TEXT NOT NULL DEFAULT '',
        bot_id TEXT NOT NULL DEFAULT '',
        bot_name TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        elapsed_ms INTEGER NOT NULL DEFAULT 0,
        llm_calls INTEGER NOT NULL DEFAULT 0,
        tool_calls INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
        cache_creation_input_tokens INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS turn_usage_items (
        item_id INTEGER PRIMARY KEY AUTOINCREMENT,
        turn_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        started_at REAL NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        module TEXT NOT NULL DEFAULT '',
        calls INTEGER NOT NULL DEFAULT 1,
        errors INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        detail TEXT NOT NULL DEFAULT ''
      );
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
      CREATE TABLE IF NOT EXISTS image_usage_uploads (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        turn_id TEXT NOT NULL,
        tool_call_id TEXT NOT NULL,
        upload_owner TEXT NOT NULL,
        UNIQUE(turn_id, tool_call_id)
      );
      CREATE INDEX IF NOT EXISTS idx_image_owner_sequence ON image_usage_uploads(upload_owner, sequence);
      CREATE TABLE IF NOT EXISTS image_usage_sync_cursors (
        target_url TEXT NOT NULL,
        upload_owner TEXT NOT NULL,
        acknowledged_sequence INTEGER NOT NULL,
        PRIMARY KEY(target_url, upload_owner)
      );
      CREATE TABLE IF NOT EXISTS team_skill_inventory_state (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        installation_id TEXT NOT NULL,
        revision INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS turn_usage_sync_state (
        target_url TEXT PRIMARY KEY,
        acknowledged_sequence INTEGER NOT NULL DEFAULT 0,
        updated_at REAL NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS turn_usage_sync_cursors (
        target_url TEXT NOT NULL,
        upload_owner TEXT NOT NULL,
        acknowledged_sequence INTEGER NOT NULL DEFAULT 0,
        updated_at REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (target_url, upload_owner)
      );
      INSERT OR IGNORE INTO turn_usage_sync_cursors
        (target_url, upload_owner, acknowledged_sequence, updated_at)
        SELECT target_url, 'device', acknowledged_sequence, updated_at FROM turn_usage_sync_state;
      CREATE TRIGGER IF NOT EXISTS device_usage_cursor_insert AFTER INSERT ON turn_usage_sync_cursors
        WHEN NEW.upload_owner = 'device' BEGIN
          INSERT OR IGNORE INTO turn_usage_sync_state (target_url, acknowledged_sequence, updated_at)
            VALUES (NEW.target_url, NEW.acknowledged_sequence, NEW.updated_at);
        END;
      CREATE TRIGGER IF NOT EXISTS device_usage_cursor_update AFTER UPDATE ON turn_usage_sync_cursors
        WHEN NEW.upload_owner = 'device' BEGIN
          UPDATE turn_usage_sync_state SET acknowledged_sequence = NEW.acknowledged_sequence,
            updated_at = NEW.updated_at WHERE target_url = NEW.target_url;
        END;
      CREATE TABLE IF NOT EXISTS turn_usage_sequence_state (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        next_sequence INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_turn_usage_started_at ON turn_usage (started_at);
      CREATE INDEX IF NOT EXISTS idx_turn_usage_items_kind_name ON turn_usage_items (kind, name, started_at);
      CREATE INDEX IF NOT EXISTS idx_turn_usage_items_turn_id ON turn_usage_items (turn_id);
    `);
    const itemColumns = allPrepared<{ name: string }>(database, "PRAGMA table_info(turn_usage_items)");
    for (const field of ["team_skill_id", "team_skill_version"]) {
      if (!itemColumns.some(column => column.name === field)) database.exec("ALTER TABLE turn_usage_items ADD COLUMN " + field + " TEXT");
    }
    const usageColumns = allPrepared<{ name: string }>(database, "PRAGMA table_info(turn_usage)");
    for (const [name, declaration] of [
      ["sequence", "INTEGER"],
      ["upload_owner", "TEXT NOT NULL DEFAULT 'device'"],
      ["credential_source", "TEXT NOT NULL DEFAULT 'unknown'"],
      ["platform", "TEXT NOT NULL DEFAULT ''"],
      ["bot_app_id", "TEXT NOT NULL DEFAULT ''"],
      ["bot_id", "TEXT NOT NULL DEFAULT ''"],
      ["bot_name", "TEXT NOT NULL DEFAULT ''"],
      ["provider", "TEXT NOT NULL DEFAULT ''"],
      ["model", "TEXT NOT NULL DEFAULT ''"],
      ["cache_read_input_tokens", "INTEGER NOT NULL DEFAULT 0"],
      ["cache_creation_input_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ] as const) {
      if (!usageColumns.some((column) => column.name === name)) {
        database.exec(`ALTER TABLE turn_usage ADD COLUMN ${name} ${declaration}`);
      }
    }
    database.exec(`
      -- Legacy image records predate the queue. Derive identity only from the matching
      -- turn, never from today's logged-in user. A prior turn ACK does not cover images.
      INSERT INTO image_usage_uploads(turn_id, tool_call_id, upload_owner)
        SELECT m.turn_id, m.tool_call_id, t.upload_owner FROM media_usage m
        JOIN turn_usage t ON t.turn_id = m.turn_id AND t.session_id = m.session_id
        WHERE m.kind = 'image' AND NOT EXISTS (
          SELECT 1 FROM image_usage_uploads q WHERE q.turn_id = m.turn_id AND q.tool_call_id = m.tool_call_id
        ) ORDER BY m.created_at, m.rowid;
      UPDATE turn_usage SET sequence = rowid WHERE sequence IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_turn_usage_sequence ON turn_usage (sequence);
      CREATE INDEX IF NOT EXISTS idx_turn_usage_owner_sequence ON turn_usage (upload_owner, sequence);
      INSERT OR IGNORE INTO turn_usage_sequence_state (singleton, next_sequence)
      SELECT 1, COALESCE(MAX(sequence), 0) + 1 FROM turn_usage;
      UPDATE turn_usage_sequence_state SET next_sequence = MAX(
        next_sequence,
        (SELECT COALESCE(MAX(sequence), 0) + 1 FROM turn_usage)
      ) WHERE singleton = 1;
    `);
    const sessionsPresent = getPrepared<{ name: string }>(
      database,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agent_sessions'",
    );
    if (!sessionsPresent) return;
    database.exec(`
      UPDATE turn_usage SET
        platform = COALESCE(NULLIF(platform, ''), (
          SELECT CASE WHEN json_valid(agent_sessions.source)
            THEN COALESCE(json_extract(agent_sessions.source, '$.platform'), '') ELSE '' END
          FROM agent_sessions WHERE agent_sessions.session_id = turn_usage.session_id
        ), ''),
        bot_app_id = COALESCE(NULLIF(bot_app_id, ''), (
          SELECT CASE WHEN json_valid(agent_sessions.source)
            THEN COALESCE(json_extract(agent_sessions.source, '$.extra.bot_app_id'), '') ELSE '' END
          FROM agent_sessions WHERE agent_sessions.session_id = turn_usage.session_id
        ), ''),
        bot_id = COALESCE(NULLIF(bot_id, ''), (
          SELECT CASE WHEN json_valid(agent_sessions.source)
            THEN COALESCE(json_extract(agent_sessions.source, '$.extra.bot_id'), '') ELSE '' END
          FROM agent_sessions WHERE agent_sessions.session_id = turn_usage.session_id
        ), ''),
        bot_name = COALESCE(NULLIF(bot_name, ''), (
          SELECT CASE WHEN json_valid(agent_sessions.source)
            THEN COALESCE(json_extract(agent_sessions.source, '$.extra.bot_name'), '') ELSE '' END
          FROM agent_sessions WHERE agent_sessions.session_id = turn_usage.session_id
        ), ''),
        model = COALESCE(NULLIF(model, ''), (
          SELECT agent_sessions.model FROM agent_sessions
          WHERE agent_sessions.session_id = turn_usage.session_id
        ), '');
    `);
  }

  /**
   * Writes the turn row and its tool/skill items. Session-level counters are the
   * runtime store's business and stay there; callers that need both updated
   * atomically wrap this in their own transaction on the same connection.
   */
  latestSessionUsage(sessionId: string, resetAt = 0): import("@lxe/protocol").ContextDisplayUsage | null {
    return this.database.query(`
      SELECT input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens
      FROM turn_usage WHERE session_id = ? AND started_at * 1000 > ?
      ORDER BY started_at DESC, sequence DESC LIMIT 1
    `).get(sessionId, resetAt) as import("@lxe/protocol").ContextDisplayUsage | null;
  }

  recordTurn(sessionId: string, metrics: RuntimeTurnUsageRecord): void {
    const safeSessionId = text(sessionId);
    const turnId = text(metrics.turn_id) || randomUUID().replaceAll("-", "");
    const startedAt = Number(metrics.started_at ?? Date.now() / 1_000);
    const tools = Array.isArray(metrics.tools) ? metrics.tools.map(parseObject) : [];
    const activations = Array.isArray(metrics.activations) ? metrics.activations.map(parseObject) : [];
    this.database.transaction(() => {
      this.database.query(`
        INSERT INTO turn_usage
          (sequence, turn_id, upload_owner, credential_source, session_id, started_at, platform, bot_app_id, bot_id, bot_name,
           provider, model, status, elapsed_ms, llm_calls, tool_calls, input_tokens, output_tokens,
           cache_read_input_tokens, cache_creation_input_tokens)
        VALUES ((SELECT next_sequence FROM turn_usage_sequence_state WHERE singleton = 1), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(turn_id) DO UPDATE SET
          session_id = excluded.session_id,
          credential_source = CASE WHEN excluded.credential_source = 'unknown'
            THEN turn_usage.credential_source ELSE excluded.credential_source END,
          started_at = excluded.started_at,
          platform = excluded.platform,
          bot_app_id = excluded.bot_app_id,
          bot_id = excluded.bot_id,
          bot_name = excluded.bot_name,
          provider = excluded.provider,
          model = excluded.model,
          status = excluded.status,
          elapsed_ms = excluded.elapsed_ms,
          llm_calls = excluded.llm_calls,
          tool_calls = excluded.tool_calls,
          input_tokens = excluded.input_tokens,
          output_tokens = excluded.output_tokens,
          cache_read_input_tokens = excluded.cache_read_input_tokens,
          cache_creation_input_tokens = excluded.cache_creation_input_tokens
      `).run(
        turnId, clippedText(metrics.upload_owner, 128) || "device", credentialSource(metrics.credential_source), safeSessionId, startedAt,
        clippedText(metrics.platform, 64), clippedText(metrics.bot_app_id, 256),
        clippedText(metrics.bot_id, 256), clippedText(metrics.bot_name, 256),
        clippedText(metrics.provider, 128), clippedText(metrics.model, 256),
        text(metrics.status), Number(metrics.elapsed_ms ?? 0),
        Number(metrics.api_calls ?? metrics.llm_calls ?? 0), Number(metrics.tool_calls ?? 0),
        Number(metrics.input_tokens ?? 0), Number(metrics.output_tokens ?? 0),
        Number(metrics.cache_read_input_tokens ?? 0),
        Number(metrics.cache_creation_input_tokens ?? 0),
      );
      this.database.query(`
        UPDATE turn_usage_sequence_state SET next_sequence = MAX(
          next_sequence,
          (SELECT COALESCE(MAX(sequence), 0) + 1 FROM turn_usage)
        ) WHERE singleton = 1
      `).run();
      // A retried turn replaces only the kinds this version writes.
      this.database.query(`
        DELETE FROM turn_usage_items WHERE turn_id = ? AND kind IN ('tool', 'skill_activation', 'skill_use')
      `).run(turnId);
      for (const tool of tools) {
        const name = text(tool.name);
        if (!name) continue;
        this.database.query(`
          INSERT INTO turn_usage_items
            (turn_id, session_id, started_at, kind, name, module, calls, errors, duration_ms, detail)
          VALUES (?, ?, ?, 'tool', ?, '', ?, ?, ?, '')
        `).run(
          turnId, safeSessionId, startedAt, name, Number(tool.calls ?? 0),
          Number(tool.errors ?? 0), Number(tool.duration_ms ?? 0),
        );
      }
      for (const activation of activations) {
        const name = text(activation.skill);
        if (!name) continue;
        this.database.query(`
          INSERT INTO turn_usage_items
            (turn_id, session_id, started_at, kind, name, module, calls, errors, duration_ms, detail)
          VALUES (?, ?, ?, 'skill_activation', ?, ?, 1, 0, 0, '')
        `).run(
          turnId, safeSessionId, startedAt, name, text(activation.module),
        );
      }
      for (const use of metrics.uses ?? []) {
        this.database.query(`
          INSERT INTO turn_usage_items
            (turn_id, session_id, started_at, kind, name, module, calls, errors, duration_ms, detail,
             team_skill_id, team_skill_version)
          VALUES (?, ?, ?, 'skill_use', ?, ?, 1, 0, 0, ?, ?, ?)
        `).run(turnId, safeSessionId, startedAt, use.skill, use.module, use.source,
          use.team_skill_id ?? null, use.team_skill_version ?? null);
      }
    })();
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
        INSERT INTO image_usage_uploads(turn_id, tool_call_id, upload_owner) VALUES (?, ?, ?)
      `).run(record.turn_id, record.tool_call_id, clippedText(record.upload_owner, 128) || "device");
    })();
  }

  // Use the same local clock as SQLite's day buckets. Convert each midnight
  // independently: a local day can be 23 or 25 hours long.
  private activityRange(requestedDays: number) {
    const days = Math.max(1, Math.min(Math.trunc(requestedDays), 365));
    const range = this.get<{ start_day: string; end_day: string; first: number; until: number }>(`
      WITH period AS (SELECT date('now', 'localtime', ?) AS start_day, date('now', 'localtime') AS end_day)
      SELECT start_day, end_day, unixepoch(start_day, 'utc') AS first,
             unixepoch(end_day, '+1 day', 'utc') AS until FROM period
    `, `-${days - 1} days`)!;
    return {
      period: { days, start_day: range.start_day, end_day: range.end_day },
      bounds: [range.first, range.until] as const,
    };
  }

  // The three navigation totals share one snapshot. Loading them doesn't
  // require skill discovery or decoding providers' token breakdowns.
  activitySummary(days: number) {
    const { period, bounds } = this.activityRange(days);
    const counts = this.get<{ total_tokens: number; skill_uses: number; generated_images: number }>(`
      SELECT
        (SELECT COALESCE(SUM(${chatTokens}), 0) FROM turn_usage
         WHERE started_at >= ? AND started_at < ?) AS total_tokens,
        (SELECT COALESCE(SUM(calls), 0) FROM turn_usage_items
         WHERE kind = 'skill_use' AND started_at >= ? AND started_at < ?) AS skill_uses,
        (SELECT COALESCE(SUM(generated_images), 0) FROM media_usage
         WHERE kind = 'image' AND created_at >= ? AND created_at < ?) AS generated_images
    `, ...bounds, ...bounds, ...bounds)!;
    return { ...period, ...counts };
  }

  imageUsageStats(days: number, source?: RuntimeTurnUsageRecord["credential_source"]) {
    const { period, bounds } = this.activityRange(days);
    const where = "kind = 'image' AND created_at >= ? AND created_at < ?"
      + (source ? " AND credential_source = ?" : "");
    const params = source ? [...bounds, source] : bounds;
    const daily = this.all<{ day: string; calls: number; generated_images: number; input_images: number; duration_ms: number }>(`
      SELECT date(created_at, 'unixepoch', 'localtime') AS day, COUNT(*) AS calls,
             SUM(generated_images) AS generated_images, SUM(input_images) AS input_images, SUM(duration_ms) AS duration_ms
      FROM media_usage WHERE ${where} GROUP BY day ORDER BY day
    `, ...params);
    // A partial sum would understate usage when one response did not report a counter.
    const items = this.all<JsonObject>(`
      WITH images AS (
        SELECT *, json_extract(usage_json, '$.usage.input_tokens_details.image_tokens') AS input_image_tokens,
                  json_extract(usage_json, '$.usage.input_tokens_details.text_tokens') AS input_text_tokens,
                  json_extract(usage_json, '$.usage.output_tokens_details.image_tokens') AS output_image_tokens,
                  json_extract(usage_json, '$.usage.output_tokens_details.text_tokens') AS output_text_tokens
        FROM media_usage WHERE ${where}
      )
      SELECT provider, model, credential_source, COUNT(*) AS calls,
             SUM(status = 'error') AS errors, SUM(duration_ms) AS duration_ms,
             SUM(input_images) AS input_images, SUM(generated_images) AS generated_images,
             CASE WHEN COUNT(input_tokens) = COUNT(*) THEN SUM(input_tokens) END AS input_tokens,
             CASE WHEN COUNT(output_tokens) = COUNT(*) THEN SUM(output_tokens) END AS output_tokens,
             CASE WHEN COUNT(total_tokens) = COUNT(*) THEN SUM(total_tokens) END AS total_tokens,
             CASE WHEN COUNT(input_image_tokens) = COUNT(*) THEN SUM(input_image_tokens) END AS input_image_tokens,
             CASE WHEN COUNT(input_text_tokens) = COUNT(*) THEN SUM(input_text_tokens) END AS input_text_tokens,
             CASE WHEN COUNT(output_image_tokens) = COUNT(*) THEN SUM(output_image_tokens) END AS output_image_tokens,
             CASE WHEN COUNT(output_text_tokens) = COUNT(*) THEN SUM(output_text_tokens) END AS output_text_tokens
      FROM images
      GROUP BY provider, model, credential_source
      ORDER BY generated_images DESC, calls DESC, provider, model, credential_source
    `, ...params);
    const totals = daily.reduce((sum, row) => ({
      generated_images: sum.generated_images + row.generated_images,
      input_images: sum.input_images + row.input_images,
      calls: sum.calls + row.calls,
      duration_ms: sum.duration_ms + row.duration_ms,
    }), { generated_images: 0, input_images: 0, calls: 0, duration_ms: 0 });
    return { ...period, totals, daily, items };
  }

  modelUsageStats(days: number, source?: RuntimeTurnUsageRecord["credential_source"]) {
    const { period, bounds } = this.activityRange(days);
    const counters = `SUM(llm_calls) AS llm_calls, SUM(input_tokens) AS input_tokens,
      SUM(output_tokens) AS output_tokens, SUM(cache_read_input_tokens) AS cache_read_input_tokens,
      SUM(cache_creation_input_tokens) AS cache_creation_input_tokens,
      SUM(${chatTokens}) AS total_tokens`;
    const from = `FROM turn_usage WHERE started_at >= ? AND started_at < ?
      AND (llm_calls > 0 OR ${chatTokens} > 0)` + (source ? " AND credential_source = ?" : "");
    const params = source ? [...bounds, source] : bounds;
    const daily = this.all<JsonObject>(`
      SELECT date(started_at, 'unixepoch', 'localtime') AS day, ${counters}
      ${from} GROUP BY day ORDER BY day
    `, ...params);
    const items = this.all<JsonObject>(`
      SELECT provider, model, ${counters}
      ${from} GROUP BY provider, model ORDER BY total_tokens DESC, llm_calls DESC, provider, model
    `, ...params);
    return { ...period, daily, items };
  }

  usageOverview(days: number): JsonObject {
    const { period, bounds } = this.activityRange(days);
    const totals = this.get<Record<string, number>>(`
      SELECT COUNT(*) AS turns, COALESCE(SUM(tool_calls), 0) AS tool_calls,
             COALESCE(SUM(llm_calls), 0) AS llm_calls, COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(cache_read_input_tokens), 0) AS cache_read_input_tokens,
             COALESCE(SUM(cache_creation_input_tokens), 0) AS cache_creation_input_tokens,
             COALESCE(SUM(status = 'error'), 0) AS error_turns
      FROM turn_usage WHERE started_at >= ? AND started_at < ?
    `, ...bounds)!;
    const daily = this.all<JsonObject>(`
      SELECT date(started_at, 'unixepoch', 'localtime') AS day, COUNT(*) AS turns,
             SUM(status = 'error') AS error_turns, SUM(tool_calls) AS tool_calls
      FROM turn_usage WHERE started_at >= ? AND started_at < ? GROUP BY day ORDER BY day
    `, ...bounds);
    const skillReads = this.get<{ calls: number }>(`
      SELECT COALESCE(SUM(calls), 0) AS calls FROM turn_usage_items
      WHERE kind = 'skill_activation' AND started_at >= ? AND started_at < ?
    `, ...bounds);
    const peak = this.get<{ hour: number }>(`
      SELECT CAST(strftime('%H', started_at, 'unixepoch', 'localtime') AS INTEGER) AS hour, COUNT(*) AS turns
      FROM turn_usage WHERE started_at >= ? AND started_at < ?
      GROUP BY hour ORDER BY turns DESC, hour ASC LIMIT 1
    `, ...bounds);
    return {
      ...period, peak_hour: peak?.hour ?? null,
      totals: { ...totals, active_days: daily.length, skill_activations: skillReads?.calls ?? 0 },
      daily,
    };
  }

  toolActivity(days: number) {
    const { period, bounds } = this.activityRange(days);
    const from = "FROM turn_usage_items WHERE kind = 'tool' AND started_at >= ? AND started_at < ?";
    const counters = "SUM(calls) AS calls, SUM(errors) AS errors, SUM(duration_ms) AS duration_ms";
    const items = this.all<JsonObject>(`
      SELECT name, ${counters}, COUNT(DISTINCT turn_id) AS turns, MAX(started_at) AS last_used_at
      ${from} GROUP BY name ORDER BY calls DESC, name
    `, ...bounds);
    const daily = this.all<JsonObject>(`
      SELECT date(started_at, 'unixepoch', 'localtime') AS day, ${counters}
      ${from} GROUP BY day ORDER BY day
    `, ...bounds);
    return { ...period, items, daily };
  }

  toolUsageStats(days: number): JsonObject[] {
    return this.toolActivity(days).items;
  }

  skillActivity(days: number, name = "") {
    const { period, bounds } = this.activityRange(days);
    const skillName = text(name);
    const params = skillName ? [...bounds, skillName] : bounds;
    const from = `FROM turn_usage_items WHERE kind IN ('skill_activation', 'skill_use')
      AND started_at >= ? AND started_at < ?${skillName ? " AND name = ?" : ""}`;
    const counters = `SUM(CASE WHEN kind = 'skill_activation' THEN calls ELSE 0 END) AS activations,
      SUM(CASE WHEN kind = 'skill_use' THEN calls ELSE 0 END) AS uses`;
    const items = this.all<JsonObject>(`
      SELECT name, MAX(${statisticsModule}) AS module, ${counters},
             COALESCE(MAX(CASE WHEN kind = 'skill_use' THEN started_at END), MAX(started_at)) AS last_used_at
      ${from} GROUP BY name ORDER BY uses DESC, activations DESC, name
    `, ...params);
    const daily = this.all<JsonObject>(`
      SELECT date(started_at, 'unixepoch', 'localtime') AS day, ${counters}
      ${from} GROUP BY day ORDER BY day
    `, ...params);
    return { ...period, items, daily };
  }

  skillUsageStats(days: number, name = ""): JsonObject[] {
    return this.skillActivity(days, name).items;
  }

  skillUsageDetail(name: string, days: number): JsonObject {
    return { name: text(name), daily: this.skillActivity(days, name).daily };
  }

  exportTurnUsage(days: number, limit = 5_000): JsonObject[] {
    const cutoff = Date.now() / 1_000 - Math.max(1, Math.min(Math.trunc(days), 365)) * 86_400;
    const rows = this.all<Record<string, unknown>>(`
      SELECT turn_id, session_id, credential_source, started_at, status, elapsed_ms, llm_calls, tool_calls, input_tokens, output_tokens,
             cache_read_input_tokens, cache_creation_input_tokens
      FROM turn_usage WHERE started_at >= ? ORDER BY started_at ASC LIMIT ?
    `, cutoff, Math.max(1, Math.min(Math.trunc(limit), 50_000)));
    const turns = rows.map((row) => ({
      turn_id: text(row.turn_id), session_id: text(row.session_id), started_at: Number(row.started_at ?? 0),
      credential_source: credentialSource(row.credential_source),
      status: text(row.status), elapsed_ms: Number(row.elapsed_ms ?? 0), llm_calls: Number(row.llm_calls ?? 0),
      tool_calls: Number(row.tool_calls ?? 0), input_tokens: Number(row.input_tokens ?? 0), output_tokens: Number(row.output_tokens ?? 0),
      cache_read_input_tokens: Number(row.cache_read_input_tokens ?? 0),
      cache_creation_input_tokens: Number(row.cache_creation_input_tokens ?? 0),
      items: [] as JsonObject[],
    }));
    const byId = new Map(turns.map((turn) => [turn.turn_id, turn]));
    if (turns.length > 0) {
      const items = this.all<Record<string, unknown>>(`
        SELECT item.turn_id, item.kind, item.name, item.module, item.calls, item.errors,
               item.duration_ms, item.detail
        FROM turn_usage_items AS item
        JOIN (
          SELECT turn_id FROM turn_usage
          WHERE started_at >= ? ORDER BY started_at ASC LIMIT ?
        ) AS selected ON selected.turn_id = item.turn_id
        WHERE item.kind IN ('tool', 'skill_activation', 'skill_execution')
        ORDER BY item.item_id ASC
      `, cutoff, Math.max(1, Math.min(Math.trunc(limit), 50_000)));
      for (const row of items) {
        byId.get(text(row.turn_id))?.items.push({
          kind: text(row.kind), name: text(row.name), module: text(row.module), calls: Number(row.calls ?? 0),
          errors: Number(row.errors ?? 0), duration_ms: Number(row.duration_ms ?? 0), detail: text(row.detail),
        });
      }
    }
    return turns;
  }

  // Shared by the account and device channels. Independent of the per-owner turn cursor.
  nextInventoryRevision(): { installation_id: string; revision: number } {
    return this.get<{ installation_id: string; revision: number }>(`
      INSERT INTO team_skill_inventory_state (singleton, installation_id, revision) VALUES (1, ?, 1)
      ON CONFLICT(singleton) DO UPDATE SET revision = revision + 1
      RETURNING installation_id, revision
    `, randomUUID())!;
  }

  exportImageUsageBatch(targetUrl: string, cutoff: number, limit: number, uploadOwner: string) {
    if (!targetUrl.trim()) throw new Error("image usage sync target URL required");
    if (uploadOwner === "unattributed") return [];
    this.database.query(`
      INSERT OR IGNORE INTO image_usage_sync_cursors(target_url, upload_owner, acknowledged_sequence)
      VALUES (?, ?, COALESCE((
        SELECT MIN(q.sequence) - 1 FROM image_usage_uploads q
        JOIN media_usage m USING(turn_id, tool_call_id)
        WHERE q.upload_owner = ? AND m.created_at >= ?
      ), (SELECT MAX(sequence) FROM image_usage_uploads), 0))
    `).run(targetUrl, uploadOwner, uploadOwner, cutoff);
    const rows = this.all<{
      sequence: number; turn_id: string; tool_call_id: string; usage_json: string;
      created_at: number; provider: string; model: string; credential_source: string;
      input_images: number; generated_images: number; duration_ms: number; status: string;
    }>(`
      SELECT q.sequence, m.turn_id, m.tool_call_id, m.created_at, m.provider, m.model,
             m.credential_source, m.input_images, m.generated_images, m.duration_ms, m.status, m.usage_json
      FROM image_usage_uploads q JOIN media_usage m USING(turn_id, tool_call_id)
      WHERE q.upload_owner = ? AND q.sequence > (
        SELECT acknowledged_sequence FROM image_usage_sync_cursors WHERE target_url = ? AND upload_owner = ?
      ) ORDER BY q.sequence LIMIT ?
    `, uploadOwner, targetUrl, uploadOwner, limit);
    return rows.map(({ turn_id, tool_call_id, usage_json, ...fields }) => ({
      ...fields, credential_source: credentialSource(fields.credential_source),
      event_id: createHash("sha256").update(JSON.stringify([turn_id, tool_call_id])).digest("hex"),
      ...imageCounters.parse(parseObject(usage_json)),
    }));
  }

  acknowledgeImageUsage(targetUrl: string, sequence: number, uploadOwner: string): void {
    this.database.query(`
      UPDATE image_usage_sync_cursors SET acknowledged_sequence = MAX(acknowledged_sequence, ?)
      WHERE target_url = ? AND upload_owner = ?
    `).run(sequence, targetUrl, uploadOwner);
  }

  exportTurnUsageBatch(
    targetUrl: string,
    cutoff: number,
    limit = 200,
    uploadOwner = "device",
  ): { turns: JsonObject[]; acknowledged_sequence: number; has_more: boolean } {
    const safeTargetUrl = text(targetUrl);
    if (!safeTargetUrl) throw new Error("turn usage sync target URL required");
    if (uploadOwner === "unattributed") return { turns: [], acknowledged_sequence: 0, has_more: false };
    const safeCutoff = Number.isFinite(cutoff) ? cutoff : Date.now() / 1_000 - 365 * 86_400;
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 200));
    this.database.query(`
      INSERT OR IGNORE INTO turn_usage_sync_cursors (target_url, upload_owner, acknowledged_sequence, updated_at)
      VALUES (
        ?, ?,
        COALESCE(
          (SELECT MIN(sequence) - 1 FROM turn_usage WHERE upload_owner = ? AND started_at >= ?),
          (SELECT MAX(sequence) FROM turn_usage),
          0
        ),
        ?
      )
    `).run(safeTargetUrl, uploadOwner, uploadOwner, safeCutoff, Date.now() / 1_000);
    const acknowledgedSequence = this.turnUsageAcknowledgedSequence(safeTargetUrl, uploadOwner) ?? 0;
    const rows = this.all<Record<string, unknown>>(`
      SELECT sequence, turn_id, credential_source, started_at, platform, bot_app_id, bot_id, bot_name,
             provider, model, status, elapsed_ms, llm_calls, tool_calls, input_tokens, output_tokens,
             cache_read_input_tokens, cache_creation_input_tokens
      FROM turn_usage
      WHERE upload_owner = ? AND sequence > ?
      ORDER BY sequence ASC LIMIT ?
    `, uploadOwner, acknowledgedSequence, safeLimit);
    const turns = rows.map((row) => ({
      sequence: Number(row.sequence ?? 0),
      turn_id: clippedText(row.turn_id, 256),
      credential_source: credentialSource(row.credential_source),
      started_at: Number(row.started_at ?? 0),
      platform: clippedText(row.platform, 64),
      bot_app_id: clippedText(row.bot_app_id, 256),
      bot_id: clippedText(row.bot_id, 256),
      bot_name: clippedText(row.bot_name, 256),
      provider: clippedText(row.provider, 128),
      model: clippedText(row.model, 256),
      status: clippedText(row.status, 32),
      elapsed_ms: Number(row.elapsed_ms ?? 0),
      llm_calls: Number(row.llm_calls ?? 0),
      tool_calls: Number(row.tool_calls ?? 0),
      input_tokens: Number(row.input_tokens ?? 0),
      output_tokens: Number(row.output_tokens ?? 0),
      cache_read_input_tokens: Number(row.cache_read_input_tokens ?? 0),
      cache_creation_input_tokens: Number(row.cache_creation_input_tokens ?? 0),
      items: [] as JsonObject[],
    }));
    const byId = new Map(turns.map((turn) => [String(turn.turn_id), turn]));
    if (turns.length > 0) {
      const items = this.all<Record<string, unknown>>(`
        SELECT item.turn_id, item.kind, item.name, item.module, item.calls, item.errors,
               item.duration_ms, item.team_skill_id, item.team_skill_version
        FROM turn_usage_items AS item
        JOIN (
          SELECT turn_id FROM turn_usage
          WHERE upload_owner = ? AND sequence > ?
          ORDER BY sequence ASC LIMIT ?
        ) AS selected ON selected.turn_id = item.turn_id
        WHERE item.kind IN ('tool', 'skill_use')
          -- Turns recorded before skill_use existed still upload their legacy skill rows,
          -- so an upgrade does not drop usage that was waiting to sync. The server counts
          -- every skill kind once per turn, so these rows never double count.
          OR (item.kind IN ('skill_activation', 'skill_execution') AND NOT EXISTS (
            SELECT 1 FROM turn_usage_items AS current
            WHERE current.turn_id = item.turn_id AND current.kind = 'skill_use'
          ))
        ORDER BY item.item_id ASC
      `, uploadOwner, acknowledgedSequence, safeLimit);
      const itemCounts = new Map<string, number>();
      for (const row of items) {
        const turnId = text(row.turn_id);
        const turn = byId.get(turnId);
        const count = itemCounts.get(turnId) ?? 0;
        if (!turn || count >= 500) continue;
        itemCounts.set(turnId, count + 1);
        turn.items.push({
          ...(row.team_skill_id && row.team_skill_version ? {
            team_skill_id: text(row.team_skill_id), team_skill_version: text(row.team_skill_version),
          } : {}),
          kind: clippedText(row.kind, 32),
          name: clippedText(row.name, 256),
          module: clippedText(row.module, 256),
          calls: Number(row.calls ?? 0),
          ...(row.kind === "tool" ? {
            errors: Number(row.errors ?? 0),
            duration_ms: Number(row.duration_ms ?? 0),
          } : {}),
        });
      }
    }
    const lastSequence = Number(turns.at(-1)?.sequence ?? acknowledgedSequence);
    const more = this.get<{ present: number }>(`
      SELECT 1 AS present FROM turn_usage
      WHERE upload_owner = ? AND sequence > ? LIMIT 1
    `, uploadOwner, lastSequence);
    return { turns, acknowledged_sequence: acknowledgedSequence, has_more: Boolean(more?.present) };
  }

  acknowledgeTurnUsage(targetUrl: string, sequence: number, uploadOwner = "device"): void {
    const safeTargetUrl = text(targetUrl);
    const safeSequence = Math.max(0, Math.trunc(sequence));
    const row = this.get<{ acknowledged_sequence: number }>(`
      UPDATE turn_usage_sync_cursors SET
        acknowledged_sequence = MAX(acknowledged_sequence, ?), updated_at = ?
      WHERE target_url = ? AND upload_owner = ?
      RETURNING acknowledged_sequence
    `, safeSequence, Date.now() / 1_000, safeTargetUrl, uploadOwner);
    if (!row) throw new Error(`turn usage sync target not initialized: ${safeTargetUrl}`);
  }

  turnUsageAcknowledgedSequence(targetUrl: string, uploadOwner = "device"): number | undefined {
    const row = this.get<{ acknowledged_sequence: number }>(`
      SELECT acknowledged_sequence FROM turn_usage_sync_cursors WHERE target_url = ? AND upload_owner = ?
    `, text(targetUrl), uploadOwner);
    return row ? Number(row.acknowledged_sequence) : undefined;
  }

  private all<T>(sql: string, ...bindings: SQLQueryBindings[]): T[] {
    return allPrepared<T>(this.database, sql, ...bindings);
  }

  private get<T>(sql: string, ...bindings: SQLQueryBindings[]): T | null {
    return getPrepared<T>(this.database, sql, ...bindings);
  }
}
