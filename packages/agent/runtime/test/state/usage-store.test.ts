import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { UsageStore } from "../../src/state/usage-store";

const usageDatabase = (): Database => {
  const database = new Database(":memory:", { create: true, strict: true });
  UsageStore.migrate(database);
  return database;
};

// Statistics queries filter on local calendar days, so fixtures must sit inside it.
const startedAt = Math.floor(Date.now() / 1_000) - 60;

describe("UsageStore", () => {
  test("all activity tabs share inclusive local dates and exclude both adjacent days", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      const { start, end, first, until } = database.query(`
        SELECT date('now','localtime','-6 days') AS start, date('now','localtime') AS end,
               unixepoch('now','localtime','start of day','-6 days','utc') AS first,
               unixepoch('now','localtime','start of day','+1 day','utc') AS until
      `).get() as { start: string; end: string; first: number; until: number };
      for (const at of [first - 1, first, until - 1, until]) {
        store.recordTurn("s1", {
          turn_id: String(at), started_at: at, status: at === first ? "error" : "completed", elapsed_ms: 5,
          provider: "openai", model: "demo", api_calls: 2, input_tokens: 3, output_tokens: 4,
          cache_read_input_tokens: 5, cache_creation_input_tokens: 6,
          tool_calls: 1, tools: [{ name: "read", calls: 1, errors: 0, duration_ms: 5 }],
          activations: [{ skill: "demo", module: "default" }, { skill: "demo", module: "default" }],
          uses: [{ skill: "demo", module: "default", source: "implicit" }],
        });
        store.recordMediaUsage({
          turn_id: String(at), session_id: "s1", tool_call_id: "script/1", created_at: at, kind: "image",
          provider: "volcengine", model: "demo", credential_source: "personal",
          input_images: 0, generated_images: 1, duration_ms: 200, status: "success",
        });
      }
      const period = { start_day: start, end_day: end, days: 7 };
      expect(store.activitySummary(7)).toEqual({ ...period, total_tokens: 36, skill_uses: 2, generated_images: 2 });
      expect(store.activitySummary(1)).toEqual({ days: 1, start_day: end, end_day: end,
        total_tokens: 18, skill_uses: 1, generated_images: 1 });
      expect(store.usageOverview(7)).toMatchObject({
        ...period, totals: { turns: 2, active_days: 2, error_turns: 1, tool_calls: 2 },
        daily: [{ day: start, turns: 1, error_turns: 1 }, { day: end, turns: 1, error_turns: 0 }],
      });
      expect(store.modelUsageStats(7)).toMatchObject({
        ...period, items: [{ provider: "openai", model: "demo", llm_calls: 4, input_tokens: 6, output_tokens: 8,
          cache_read_input_tokens: 10, cache_creation_input_tokens: 12, total_tokens: 36 }],
        daily: [{ day: start, total_tokens: 18 }, { day: end, total_tokens: 18 }],
      });
      expect(store.imageUsageStats(7)).toMatchObject({ ...period, totals: { generated_images: 2 } });
      expect(store.imageUsageStats(7, "company")).toMatchObject({ ...period, daily: [], items: [], totals: { calls: 0 } });
      expect(store.toolActivity(7)).toMatchObject({ ...period, items: [{ calls: 2, turns: 2, duration_ms: 10 }],
        daily: [{ day: start, calls: 1 }, { day: end, calls: 1 }] });
      const daily = [{ day: start, uses: 1, activations: 2 }, { day: end, uses: 1, activations: 2 }];
      expect(store.skillActivity(7)).toMatchObject({ ...period, items: [{ uses: 2, activations: 4 }], daily });
      expect(store.skillUsageDetail("demo", 7)).toMatchObject({ daily });
      expect(store.usageOverview(1)).toMatchObject({ start_day: end, end_day: end, totals: { turns: 1 } });
    } finally {
      database.close(true);
    }
  });

  test("a later skill file read without a use does not advance last use or increase the total", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      const base = { status: "completed", elapsed_ms: 5, input_tokens: 0, output_tokens: 0,
        tool_calls: 0, api_calls: 0, tools: [], activations: [{ skill: "demo", module: "default" }] };
      store.recordTurn("s1", { ...base, turn_id: "used", started_at: startedAt,
        uses: [{ skill: "demo", module: "default", source: "explicit" }] });
      store.recordTurn("s1", { ...base, turn_id: "read", started_at: startedAt + 10 });
      expect(store.activitySummary(7).skill_uses).toBe(1);
      expect(store.skillActivity(7).items).toMatchObject([
        { name: "demo", uses: 1, activations: 2, last_used_at: startedAt },
      ]);
    } finally {
      database.close(true);
    }
  });

  test("media calls persist independently, deduplicate per turn and nested ID, and upload separately", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      expect(store.activitySummary(7)).toMatchObject({ total_tokens: 0, skill_uses: 0, generated_images: 0 });
      const call = {
        session_id: "s1", turn_id: "turn-1", tool_call_id: "code/1", created_at: Date.now() / 1000,
        kind: "image", provider: "openai", model: "image-model", credential_source: "personal",
        input_images: 2, generated_images: 1, duration_ms: 125, status: "success",
        usage: { input_tokens: 0, output_tokens: 12, total_tokens: 12, input_tokens_details: { image_tokens: 0, text_tokens: 0 } },
      } as const;
      store.recordMediaUsage(call);
      store.recordMediaUsage(call);
      store.recordMediaUsage({ ...call, tool_call_id: "code/2", credential_source: "company", generated_images: 2 });
      store.recordMediaUsage({ ...call, turn_id: "turn-2", status: "error", usage: { output_tokens: 8 } });
      store.recordMediaUsage({ ...call, turn_id: "turn-3", created_at: call.created_at - 10 * 86400 });
      UsageStore.migrate(database);
      expect(store.usageOverview(7)).toMatchObject({ totals: { turns: 0, input_tokens: 0, output_tokens: 0 }, daily: [] });
      expect(store.imageUsageStats(7)).toMatchObject({
        totals: { generated_images: 4, calls: 3, duration_ms: 375 },
        daily: [{ generated_images: 4, calls: 3 }],
        items: [
          { credential_source: "personal", calls: 2, errors: 1, duration_ms: 250, input_images: 4, generated_images: 2,
            input_tokens: null, output_tokens: 20, total_tokens: null },
          { credential_source: "company", calls: 1, input_images: 2, generated_images: 2, input_tokens: 0, total_tokens: 12 },
        ],
      });
      expect(store.imageUsageStats(30)).toMatchObject({ totals: { generated_images: 5 } });
      expect(store.imageUsageStats(7, "company")).toMatchObject({
        totals: { generated_images: 2, input_images: 2, calls: 1, duration_ms: 125 },
        daily: [{ generated_images: 2, calls: 1 }], items: [{ credential_source: "company", calls: 1 }],
      });
      expect(store.activitySummary(7)).toMatchObject({ total_tokens: 0, skill_uses: 0, generated_images: 4 });
      const saved = database.query("SELECT usage_json FROM media_usage WHERE turn_id = ? AND tool_call_id = ?")
        .get("turn-1", "code/1") as { usage_json: string };
      expect(JSON.parse(saved.usage_json)).toEqual({ usage: call.usage });
      store.recordTurn("s1", { turn_id: "turn-1", started_at: call.created_at, status: "cancelled",
        elapsed_ms: 1, input_tokens: 2, output_tokens: 3, api_calls: 1, tool_calls: 1, tools: [], activations: [] });
      expect(store.usageOverview(7)).toMatchObject({
        totals: { turns: 1, input_tokens: 2, output_tokens: 3, tool_calls: 1 },
        daily: [{ turns: 1, tool_calls: 1, error_turns: 0 }],
      });
      const batch = store.exportTurnUsageBatch(call.created_at - 1, 10);
      expect(batch.turns).toHaveLength(1);
      expect(batch.turns[0]!.credential_source).toBe("unknown");
      for (const field of ["image-model", "generated_images", "input_tokens_details"]) {
        expect(JSON.stringify(batch.turns)).not.toContain(field);
      }
    } finally {
      database.close(true);
    }
  });

  test("legacy image backfill uses only matching turns, regardless of prior turn ACKs", () => {
    const db = usageDatabase();
    try {
      const store = new UsageStore(db);
      const owner = "account:original";
      const turn = {
        turn_id: "known", upload_owner: owner, started_at: startedAt, status: "completed",
        elapsed_ms: 40, api_calls: 1, tool_calls: 1, tools: [], activations: [], input_tokens: 4, output_tokens: 2,
      };
      store.recordTurn("s", turn);
      const row = {
        session_id: "s", turn_id: "known", tool_call_id: "1", created_at: startedAt,
        provider: "openai", model: "image", kind: "image", credential_source: "personal",
        input_images: 1, generated_images: 3, status: "success", duration_ms: 15,
      } as const;
      store.recordMediaUsage(row);
      store.recordMediaUsage({ ...row, tool_call_id: "2", session_id: "other" });
      store.recordMediaUsage({ ...row, turn_id: "orphan" });
      store.exportTurnUsageBatch(0, 10, owner);
      store.acknowledgeUsage("turns", 1, owner);
      db.exec("DROP TABLE media_usage_uploads; DELETE FROM usage_sync_progress WHERE stream='media'; ALTER TABLE turn_usage DROP COLUMN credential_source;");
      UsageStore.migrate(db);
      expect(store.exportTurnUsageBatch(0, 10, owner).turns).toHaveLength(0);
      expect(store.exportMediaUsageBatch(0, 10, "device")).toHaveLength(0);
      expect(store.exportMediaUsageBatch(0, 10, "account:other")).toHaveLength(0);
      const images = store.exportMediaUsageBatch(0, 10, owner);
      expect(images).toMatchObject([{ credential_source: "personal", generated_images: 3 }]);
      store.acknowledgeUsage("media", Number(images[0]!.sequence), owner);
      UsageStore.migrate(db);
      expect(store.exportMediaUsageBatch(0, 10, owner)).toHaveLength(0);
      expect(store.imageUsageStats(7).totals.generated_images).toBe(9);
      store.recordTurn("s", { ...turn, turn_id: "next", credential_source: "personal", input_tokens: 5 });
      store.recordTurn("s", { ...turn, turn_id: "company", credential_source: "company", input_tokens: 6 });
      expect(store.modelUsageStats(7, "personal").items).toMatchObject([{ total_tokens: 7 }]);
      expect(store.modelUsageStats(7, "company").daily).toMatchObject([{ total_tokens: 8 }]);
      expect(store.modelUsageStats(7, "unknown").daily).toMatchObject([{ total_tokens: 6 }]);
      expect(store.modelUsageStats(7).items).toMatchObject([{ total_tokens: 21 }]);
    } finally { db.close(); }
  });

  test("migrates without agent_sessions so usage stands on its own", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      store.recordTurn("s1", {
        turn_id: "turn-1", started_at: startedAt, status: "completed", elapsed_ms: 5,
        input_tokens: 3, output_tokens: 4, tool_calls: 1, api_calls: 1,
        tools: [{ name: "read", calls: 1, errors: 0, duration_ms: 7 }],
        activations: [],
      });
      expect(store.toolUsageStats(30)).toEqual([
        expect.objectContaining({ name: "read", calls: 1, errors: 0, duration_ms: 7, turns: 1 }),
      ]);
    } finally {
      database.close(true);
    }
  });

  // The busiest local hour, so the panel can say when the operator actually
  // works. The expected hour is read back from SQLite rather than computed in
  // JS: `bun test` runs the JavaScript clock at UTC while SQLite's `localtime`
  // still follows the system zone, so the two disagree here but not in the app.
  test("reports the busiest local hour, and nothing when no turn ran", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      expect(store.usageOverview(30).peak_hour).toBeNull();

      const localHour = (at: number): number => Number(
        (database.query("SELECT CAST(strftime('%H', ?, 'unixepoch', 'localtime') AS INTEGER) AS hour")
          .get(at) as { hour: number }).hour,
      );
      const turn = (id: string, at: number) => store.recordTurn("s1", {
        turn_id: id, started_at: at, status: "completed", elapsed_ms: 5,
        input_tokens: 1, output_tokens: 1, tool_calls: 0, api_calls: 1,
        tools: [], activations: [],
      });

      // Both samples must remain inside the calendar window even late at night.
      const onTheHour = startedAt - (startedAt % 3_600) - 86_400;
      const later = onTheHour + 2 * 3_600;
      // The fixtures are only meaningful if they land in different hours.
      expect(localHour(onTheHour)).not.toBe(localHour(later));

      turn("turn-1", onTheHour);
      turn("turn-2", onTheHour + 60);
      turn("turn-3", later);

      expect(store.usageOverview(30).peak_hour).toBe(localHour(onTheHour));
    } finally {
      database.close(true);
    }
  });

  test("breaks a tie on the busiest hour by taking the earlier one", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      const localHour = (at: number): number => Number(
        (database.query("SELECT CAST(strftime('%H', ?, 'unixepoch', 'localtime') AS INTEGER) AS hour")
          .get(at) as { hour: number }).hour,
      );
      const turn = (id: string, at: number) => store.recordTurn("s1", {
        turn_id: id, started_at: at, status: "completed", elapsed_ms: 5,
        input_tokens: 1, output_tokens: 1, tool_calls: 0, api_calls: 1,
        tools: [], activations: [],
      });

      // Both samples must remain inside the calendar window even late at night.
      const onTheHour = startedAt - (startedAt % 3_600) - 86_400;
      const later = onTheHour + 2 * 3_600;
      turn("turn-1", onTheHour);
      turn("turn-2", later);

      expect(store.usageOverview(30).peak_hour)
        .toBe(Math.min(localHour(onTheHour), localHour(later)));
    } finally {
      database.close(true);
    }
  });

  test("keeps the cached halves of a request instead of only the billed input", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      store.recordTurn("s1", {
        turn_id: "turn-1", started_at: startedAt, status: "completed", elapsed_ms: 5,
        input_tokens: 207, output_tokens: 310,
        cache_read_input_tokens: 16_128, cache_creation_input_tokens: 64,
        tool_calls: 0, api_calls: 1,
        tools: [], activations: [],
      });

      expect(store.usageOverview(30).totals).toMatchObject({
        input_tokens: 207,
        output_tokens: 310,
        cache_read_input_tokens: 16_128,
        cache_creation_input_tokens: 64,
      });
      expect(store.exportTurnUsage(30)[0]).toMatchObject({
        cache_read_input_tokens: 16_128,
        cache_creation_input_tokens: 64,
      });
      expect(store.exportTurnUsageBatch(startedAt - 1, 10).turns[0])
        .toMatchObject({ cache_read_input_tokens: 16_128, cache_creation_input_tokens: 64 });
    } finally {
      database.close(true);
    }
  });

  test("re-recording a turn overwrites its cache counters", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      const base = {
        turn_id: "turn-1", started_at: startedAt, status: "completed", elapsed_ms: 5,
        input_tokens: 1, output_tokens: 1, tool_calls: 0, api_calls: 1,
        tools: [], activations: [],
      };
      store.recordTurn("s1", { ...base, cache_read_input_tokens: 10, cache_creation_input_tokens: 2 });
      store.recordTurn("s1", { ...base, cache_read_input_tokens: 99, cache_creation_input_tokens: 7 });

      expect(store.usageOverview(30).totals).toMatchObject({
        cache_read_input_tokens: 99,
        cache_creation_input_tokens: 7,
      });
    } finally {
      database.close(true);
    }
  });

  test("a turn recorded without cache counters reads back as zero", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      store.recordTurn("s1", {
        turn_id: "turn-1", started_at: startedAt, status: "completed", elapsed_ms: 5,
        input_tokens: 3, output_tokens: 4, tool_calls: 0, api_calls: 1,
        tools: [], activations: [],
      });

      expect(store.usageOverview(30).totals).toMatchObject({
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      });
    } finally {
      database.close(true);
    }
  });

  test("adds the cache columns to a database written before they existed", () => {
    const database = new Database(":memory:", { create: true, strict: true });
    try {
      // The pre-cache schema, as an installed agent would already have it on disk.
      database.exec(`
        CREATE TABLE turn_usage (
          turn_id TEXT PRIMARY KEY,
          sequence INTEGER,
          session_id TEXT NOT NULL,
          started_at REAL NOT NULL,
          status TEXT NOT NULL DEFAULT '',
          elapsed_ms INTEGER NOT NULL DEFAULT 0,
          llm_calls INTEGER NOT NULL DEFAULT 0,
          tool_calls INTEGER NOT NULL DEFAULT 0,
          input_tokens INTEGER NOT NULL DEFAULT 0,
          output_tokens INTEGER NOT NULL DEFAULT 0
        );
      `);
      database.query(`
        INSERT INTO turn_usage (turn_id, sequence, session_id, started_at, status, input_tokens)
        VALUES ('legacy-1', 1, 's1', ?, 'completed', 42)
      `).run(startedAt);

      UsageStore.migrate(database);
      const store = new UsageStore(database);

      // The legacy row survives and reports 0 because the value was never
      // recorded, not because nothing was ever read from cache.
      expect(store.usageOverview(30).totals).toMatchObject({
        turns: 1,
        input_tokens: 42,
        cache_read_input_tokens: 0,
      });
      store.recordTurn("s1", {
        turn_id: "turn-2", started_at: startedAt, status: "completed", elapsed_ms: 1,
        input_tokens: 1, output_tokens: 1,
        cache_read_input_tokens: 500, cache_creation_input_tokens: 0,
        tool_calls: 0, api_calls: 1,
        tools: [], activations: [],
      });
      expect(store.usageOverview(30).totals).toMatchObject({ cache_read_input_tokens: 500 });
    } finally {
      database.close(true);
    }
  });

  test("assigns gapless sequences and replaces items when a turn is re-recorded", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      for (const [index, turnId] of ["turn-1", "turn-2", "turn-3"].entries()) {
        store.recordTurn("s1", {
          turn_id: turnId, started_at: startedAt + index, status: "completed", elapsed_ms: 1,
          input_tokens: 1, output_tokens: 1, tool_calls: 1, api_calls: 1,
          tools: [{ name: "read", calls: 1, errors: 0, duration_ms: 1 }],
          activations: [],
        });
      }
      const batch = store.exportTurnUsageBatch(startedAt - 1, 10);
      expect(batch.turns.map((turn) => turn.sequence)).toEqual([1, 2, 3]);

      store.recordTurn("s1", {
        turn_id: "turn-2", started_at: startedAt + 1, status: "error", elapsed_ms: 2,
        input_tokens: 1, output_tokens: 1, tool_calls: 1, api_calls: 1,
        tools: [{ name: "write", calls: 1, errors: 1, duration_ms: 2 }],
        activations: [],
      });
      expect(store.toolUsageStats(30)).toEqual([
        expect.objectContaining({ name: "read", calls: 2, turns: 2 }),
        expect.objectContaining({ name: "write", calls: 1, errors: 1, turns: 1 }),
      ]);
      expect(store.usageOverview(30).totals).toMatchObject({ turns: 3, error_turns: 1 });
    } finally {
      database.close(true);
    }
  });

  test("advances the export cursor only after the target acknowledges", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      for (const [index, turnId] of ["turn-1", "turn-2", "turn-3"].entries()) {
        store.recordTurn("s1", {
          turn_id: turnId, started_at: startedAt + index, status: "completed", elapsed_ms: 1,
          input_tokens: 1, output_tokens: 1, tool_calls: 0, api_calls: 1,
          tools: [], activations: [],
        });
      }
      const first = store.exportTurnUsageBatch(startedAt - 1, 2);
      expect(first.acknowledged_sequence).toBe(0);
      expect(first.has_more).toBe(true);
      expect(first.turns.map((turn) => turn.turn_id)).toEqual(["turn-1", "turn-2"]);

      expect(store.exportTurnUsageBatch(startedAt - 1, 2).turns
        .map((turn) => turn.turn_id)).toEqual(["turn-1", "turn-2"]);

      store.acknowledgeUsage("turns", 2);
      UsageStore.migrate(database);
      expect(store.turnUsageAcknowledgedSequence()).toBe(2);
      const second = store.exportTurnUsageBatch(startedAt - 1, 2);
      expect(second.turns.map((turn) => turn.turn_id)).toEqual(["turn-3"]);
      expect(second.has_more).toBe(false);

      expect(store.turnUsageAcknowledgedSequence("account:other")).toBeUndefined();
      expect(() => store.acknowledgeUsage("turns", 1, "account:other")).toThrow("Usage stream not initialized");
    } finally {
      database.close(true);
    }
  });

  test("omits Skill outcomes and private details from cloud batches while preserving other usage", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      store.recordTurn("secret-session", {
        turn_id: "turn-1", started_at: startedAt, status: "completed", elapsed_ms: 1,
        input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 4, cache_creation_input_tokens: 5,
        tool_calls: 1, api_calls: 1, tools: [{ name: "exec", calls: 1, errors: 1, duration_ms: 3 }],
        activations: [{ skill: "demo", module: "amazon_fba" }],
        uses: [{ skill: "demo", module: "amazon_fba", source: "explicit" }],
      });
      expect(database.query(`
        SELECT kind, name, module, calls, errors, duration_ms, detail FROM turn_usage_items
        WHERE turn_id = 'turn-1' AND kind != 'tool' ORDER BY item_id
      `).all()).toEqual([
        { kind: "skill_activation", name: "demo", module: "amazon_fba", calls: 1, errors: 0, duration_ms: 0, detail: "" },
        { kind: "skill_use", name: "demo", module: "amazon_fba", calls: 1, errors: 0, duration_ms: 0, detail: "explicit" },
      ]);
      const batch = store.exportTurnUsageBatch(startedAt - 1, 10);
      const serialized = JSON.stringify(batch);
      expect(serialized).not.toContain("secret-session");
      expect(batch.turns[0]).toMatchObject({
        turn_id: "turn-1", status: "completed", elapsed_ms: 1, llm_calls: 1, tool_calls: 1,
        input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 4, cache_creation_input_tokens: 5,
      });
      expect(batch.turns[0]!.items).toEqual([
        { kind: "tool", name: "exec", module: "", calls: 1, errors: 1, duration_ms: 3 },
        { kind: "skill_use", name: "demo", module: "amazon_fba", calls: 1 },
      ]);

      expect(store.skillUsageDetail("demo", 30)).toMatchObject({
        name: "demo",
        daily: [expect.objectContaining({ activations: 1 })],
      });
      expect(store.skillUsageStats(30, "demo")).toEqual([expect.objectContaining({
        name: "demo", module: "amazon_fba", activations: 1,
      })]);
    } finally {
      database.close(true);
    }
  });

  test("backfills sequences and session-derived columns for legacy rows", () => {
    const database = new Database(":memory:", { create: true, strict: true });
    try {
      database.exec(`
        CREATE TABLE agent_sessions (
          session_id TEXT PRIMARY KEY,
          source TEXT NOT NULL DEFAULT '{}',
          model TEXT NOT NULL DEFAULT ''
        );
        INSERT INTO agent_sessions (session_id, source, model)
        VALUES ('s1', '{"platform":"feishu","extra":{"bot_id":"bot-9"}}', 'deepseek-chat');
        CREATE TABLE turn_usage (
          turn_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          started_at REAL NOT NULL,
          status TEXT NOT NULL DEFAULT '',
          elapsed_ms INTEGER NOT NULL DEFAULT 0,
          llm_calls INTEGER NOT NULL DEFAULT 0,
          tool_calls INTEGER NOT NULL DEFAULT 0,
          input_tokens INTEGER NOT NULL DEFAULT 0,
          output_tokens INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO turn_usage (turn_id, session_id, started_at) VALUES ('legacy-turn', 's1', ${startedAt});
        CREATE TABLE turn_usage_sync_state (
          target_url TEXT PRIMARY KEY, acknowledged_sequence INTEGER NOT NULL, updated_at REAL NOT NULL
        );
        INSERT INTO turn_usage_sync_state VALUES ('old-target', 1, 123);
      `);
      UsageStore.migrate(database);
      const store = new UsageStore(database);
      const batch = store.exportTurnUsageBatch(startedAt - 1, 10);
      expect(store.exportTurnUsageBatch(0).turns).toEqual([]);
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
      expect(store.turnUsageAcknowledgedSequence("account:a")).toBeUndefined();
      expect(batch.turns).toEqual([]);
      expect(store.exportTurnUsage(365)).toMatchObject([{
        turn_id: "legacy-turn", credential_source: "unknown",
      }]);
      expect(database.query("SELECT platform,bot_id,model FROM turn_usage").get())
        .toEqual({ platform: "feishu", bot_id: "bot-9", model: "deepseek-chat" });

      store.recordTurn("s1", {
        turn_id: "new-turn", started_at: startedAt + 1, status: "completed", elapsed_ms: 1,
        input_tokens: 0, output_tokens: 0, tool_calls: 0, api_calls: 1, tools: [], activations: [],
      });
      expect(store.exportTurnUsageBatch(startedAt - 1, 10).turns
        .map((turn) => turn.sequence)).toEqual([2]);
    } finally {
      database.close(true);
    }
  });

  test("applies the 500-item upload cap after filtering out local-only rows", () => {
    const database = usageDatabase();
    try {
      const store = new UsageStore(database);
      store.recordTurn("s1", {
        turn_id: "full", started_at: startedAt, status: "completed", elapsed_ms: 1,
        input_tokens: 0, output_tokens: 0, tool_calls: 500, api_calls: 1,
        tools: [{ name: "read", calls: 500, errors: 0, duration_ms: 10 }],
        activations: Array(500).fill({ skill: "demo", module: "default" }),
        uses: Array.from({ length: 500 }, (_, i) => ({ skill: `skill-${i}`, module: "default", source: "implicit" })),
      });
      const items = store.exportTurnUsageBatch(startedAt - 1).turns[0]!.items;
      expect(items).toHaveLength(500);
      expect(Array.isArray(items) && items.at(-1)).toEqual({ kind: "skill_use", name: "skill-498", module: "default", calls: 1 });
    } finally {
      database.close(true);
    }
  });
});

test("new call counts accumulate on historical usage without resetting its upload cursor", () => {
  const database = usageDatabase();
  try {
    const store = new UsageStore(database);
    const base = { started_at: startedAt, status: "completed", elapsed_ms: 1,
      input_tokens: 0, output_tokens: 0, tool_calls: 0, api_calls: 1, tools: [] };
    const oldTurn = { ...base, turn_id: "old", activations: [{ skill: "demo", module: "default" }] };
    store.recordTurn("s", oldTurn);
    database.run(`INSERT INTO turn_usage_items (turn_id, session_id, started_at, kind, name, module, detail)
      VALUES ('old', 's', ?, 'skill_execution', 'demo', 'default', 'legacy command')`, [startedAt]);
    const first = store.exportTurnUsageBatch(startedAt - 1, 10);
    // A turn recorded before skill_use existed keeps uploading its legacy skill rows.
    expect(first.turns[0]!.items).toEqual([
      { kind: "skill_activation", name: "demo", module: "default", calls: 1 },
      { kind: "skill_execution", name: "demo", module: "default", calls: 1 },
    ]);
    store.recordTurn("s", oldTurn);
    expect(store.exportTurnUsageBatch(startedAt - 1).turns[0]!.items)
      .toContainEqual({ kind: "skill_execution", name: "demo", module: "default", calls: 1 });
    store.acknowledgeUsage("turns", Number(store.exportTurnUsageBatch(0).turns[0]!.sequence));
    store.recordTurn("s", { ...base, turn_id: "new", activations: Array(2).fill({ skill: "demo", module: "default" }),
      uses: [{ skill: "demo", module: "default", source: "implicit" }] });
    expect(store.skillUsageStats(30, "demo")).toEqual([expect.objectContaining({ activations: 3 })]);
    const batch = store.exportTurnUsageBatch(startedAt - 1, 10);
    expect(batch.turns.map(turn => turn.turn_id)).toEqual(["new"]);
    expect(batch.turns[0]!.items).toEqual([
      { kind: "skill_use", name: "demo", module: "default", calls: 1 },
    ]);
  } finally { database.close(true); }
});

test("migrates the maximum processed position per owner and stream without replaying an old URL", () => {
  const db = usageDatabase();
  try {
    db.exec(`
      CREATE TABLE turn_usage_sync_state (target_url TEXT PRIMARY KEY, acknowledged_sequence INTEGER, updated_at REAL);
      INSERT INTO turn_usage_sync_state VALUES ('legacy', 7, 0);
      CREATE TABLE turn_usage_sync_cursors (target_url TEXT, upload_owner TEXT, acknowledged_sequence INTEGER, updated_at REAL);
      CREATE TRIGGER device_usage_cursor_insert AFTER INSERT ON turn_usage_sync_cursors WHEN NEW.upload_owner='device'
        BEGIN INSERT OR IGNORE INTO turn_usage_sync_state VALUES(NEW.target_url, NEW.acknowledged_sequence, 0); END;
      INSERT INTO turn_usage_sync_cursors VALUES ('old', 'device', 5, 0), ('new', 'device', 3, 0),
        ('old', 'account:a', 9, 0), ('new', 'account:a', 4, 0), ('old', 'account:b', 1, 0);
      ALTER TABLE media_usage_uploads RENAME TO image_usage_uploads;
      CREATE TABLE image_usage_sync_cursors (target_url TEXT, upload_owner TEXT, acknowledged_sequence INTEGER);
      INSERT INTO image_usage_sync_cursors VALUES ('old', 'account:a', 2), ('new', 'account:a', 3);
      INSERT INTO image_usage_uploads VALUES (3, 'purged', 'call', 'account:a');
      DELETE FROM image_usage_uploads;
    `);
    db.transaction(() => UsageStore.migrate(db))();
    UsageStore.migrate(db);
    const store = new UsageStore(db);
    expect(store.turnUsageAcknowledgedSequence()).toBe(7);
    expect(store.turnUsageAcknowledgedSequence("account:a")).toBe(9);
    expect(store.turnUsageAcknowledgedSequence("account:b")).toBe(1);
    // Purged history must not leave new rows behind a migrated acknowledgement.
    store.recordTurn("s", { upload_owner: "account:a", turn_id: "new", started_at: startedAt,
      status: "completed", elapsed_ms: 1, input_tokens: 1, output_tokens: 2,
      tool_calls: 0, api_calls: 1, tools: [], activations: [] });
    store.recordMediaUsage({ upload_owner: "account:a", turn_id: "new", session_id: "s", tool_call_id: "call",
      created_at: startedAt, kind: "image", provider: "openai", model: "img", credential_source: "personal",
      input_images: 0, generated_images: 1, duration_ms: 100, status: "success" });
    expect(store.exportTurnUsageBatch(0, 1, "account:a").turns[0]?.sequence).toBe(10);
    expect(store.exportMediaUsageBatch(0, 1, "account:a")[0]?.sequence).toBe(4);
    expect(db.query("SELECT upload_owner,processed_sequence FROM usage_sync_progress WHERE stream='media'").all())
      .toEqual([{ upload_owner: "account:a", processed_sequence: 3 }]);
    expect(db.query("SELECT name FROM sqlite_master WHERE name IN ('image_usage_sync_cursors','turn_usage_sync_cursors','turn_usage_sync_state')").all())
      .toEqual([]);
  } finally { db.close(); }
});
