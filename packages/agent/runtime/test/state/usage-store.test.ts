import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { UsageStore } from "../../src/state/usage-store";

const usageDatabase = (): Database => {
  const database = new Database(":memory:", { create: true, strict: true });
  UsageStore.migrate(database);
  return database;
};

// Statistics queries filter on a rolling window, so fixtures must sit inside it.
const startedAt = Math.floor(Date.now() / 1_000) - 60;

describe("UsageStore", () => {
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

      const onTheHour = startedAt - (startedAt % 3_600);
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

      const onTheHour = startedAt - (startedAt % 3_600);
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
      expect(store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 10).turns[0])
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
      const batch = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 10);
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
      const first = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 2);
      expect(first.acknowledged_sequence).toBe(0);
      expect(first.has_more).toBe(true);
      expect(first.turns.map((turn) => turn.turn_id)).toEqual(["turn-1", "turn-2"]);

      expect(store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 2).turns
        .map((turn) => turn.turn_id)).toEqual(["turn-1", "turn-2"]);

      store.acknowledgeTurnUsage("https://cloud.example", 2);
      expect(database.query("SELECT acknowledged_sequence FROM turn_usage_sync_state WHERE target_url = ?")
        .get("https://cloud.example")).toEqual({ acknowledged_sequence: 2 });
      UsageStore.migrate(database);
      expect(store.turnUsageAcknowledgedSequence("https://cloud.example")).toBe(2);
      const second = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 2);
      expect(second.turns.map((turn) => turn.turn_id)).toEqual(["turn-3"]);
      expect(second.has_more).toBe(false);

      expect(store.turnUsageAcknowledgedSequence("https://other.example")).toBeUndefined();
      expect(() => store.acknowledgeTurnUsage("https://other.example", 1))
        .toThrow("turn usage sync target not initialized: https://other.example");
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
      const batch = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 10);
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
      const batch = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 10);
      expect(store.exportTurnUsageBatch("old-target", 0).turns).toEqual([]);
      expect(store.turnUsageAcknowledgedSequence("old-target")).toBe(1);
      expect(store.turnUsageAcknowledgedSequence("old-target", "account:a")).toBeUndefined();
      expect(batch.turns).toEqual([expect.objectContaining({
        sequence: 1, turn_id: "legacy-turn", platform: "feishu", bot_id: "bot-9", model: "deepseek-chat",
      })]);

      store.recordTurn("s1", {
        turn_id: "new-turn", started_at: startedAt + 1, status: "completed", elapsed_ms: 1,
        input_tokens: 0, output_tokens: 0, tool_calls: 0, api_calls: 1, tools: [], activations: [],
      });
      expect(store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 10).turns
        .map((turn) => turn.sequence)).toEqual([1, 2]);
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
      const items = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1).turns[0]!.items;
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
    const first = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 10);
    // A turn recorded before skill_use existed keeps uploading its legacy skill rows.
    expect(first.turns[0]!.items).toEqual([
      { kind: "skill_activation", name: "demo", module: "default", calls: 1 },
      { kind: "skill_execution", name: "demo", module: "default", calls: 1 },
    ]);
    store.recordTurn("s", oldTurn);
    expect(store.exportTurnUsageBatch("https://cloud.example", startedAt - 1).turns[0]!.items)
      .toContainEqual({ kind: "skill_execution", name: "demo", module: "default", calls: 1 });
    store.acknowledgeTurnUsage("https://cloud.example", Number(first.turns[0]!.sequence));
    store.recordTurn("s", { ...base, turn_id: "new", activations: Array(2).fill({ skill: "demo", module: "default" }),
      uses: [{ skill: "demo", module: "default", source: "implicit" }] });
    expect(store.skillUsageStats(30, "demo")).toEqual([expect.objectContaining({ activations: 3 })]);
    const batch = store.exportTurnUsageBatch("https://cloud.example", startedAt - 1, 10);
    expect(batch.turns.map(turn => turn.turn_id)).toEqual(["new"]);
    expect(batch.turns[0]!.items).toEqual([
      { kind: "skill_use", name: "demo", module: "default", calls: 1 },
    ]);
  } finally { database.close(true); }
});
