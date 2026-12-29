import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import type { JsonObject } from "@lxe/protocol";
import type { RuntimeMessage } from "../../src/engine/types";
import { InvalidTranscriptCursorError, SqliteRuntimeStore, transcriptDisplayPage } from "../../src/state/storage";
import { parseTranscriptText } from "../../src/state/transcript";
import { formatCommandPayload } from "../../src/tooling/process-output";
import { removeTemporaryRoot } from "../temp-directory";
import { testWorkspace } from "../workspace";
import { appendLegacyResetPatch } from "./legacy-reset-fixture";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await removeTemporaryRoot(root);
});

async function compactionStore() {
  const root = mkdtempSync(join(tmpdir(), "lxe-compaction-turn-"));
  roots.push(root);
  const database = join(root, "agent.sqlite3");
  const store = new SqliteRuntimeStore(database);
  await store.start();
  await store.ensureSession({ workspace: testWorkspace, session_id: "s", source: {} });
  const path = join(root, "session_transcripts", "s.jsonl");
  const compact = (trigger: string, count: number) =>
    store.replaceMessages("s", [], "compaction", { trigger, compacted_count: count });
  return { store, database, path, compact };
}

test("direct and indexed pages give only in-turn compactions the open turn in transcript order", async () => {
  const { store, path, compact } = await compactionStore();
  try {
    await compact("pre_call", 1);
    await store.appendMessage("s", { role: "user", content: "start" }, "turn_input", "t");
    await compact("pre_call", 2);
    await store.appendMessage("s", { role: "assistant", content: "working" }, "assistant_response", "t");
    await compact("pre_call", 3);
    await compact("overflow", 4);
    appendLegacyResetPatch(path, "context_reset", 0);
    appendLegacyResetPatch(path, "memory_clear", 0);
    await store.appendMessage("s", { role: "assistant", content: "done" }, "assistant_response", "t");
    await compact("post_turn", 5);
    await store.appendTurnEnd("s", "t", "completed");
    await compact("post_turn", 6);
    await store.appendMessage("s", { role: "user", content: "next" }, "turn_input", "next");

    const events = parseTranscriptText(readFileSync(path, "utf8"));
    const compactions = events.filter(event => event.patch_kind === "compaction");
    expect(compactions).toHaveLength(6);
    for (const event of compactions) expect(event).not.toHaveProperty("turn_id");
    const full = await store.loadTranscriptDisplayPage("s", { limit: 20 });
    expect(transcriptDisplayPage("s", events, { limit: 20 })).toEqual(full);
    expect(full.items.map(item => ({ ...item, turn_id: item.turn_id ?? null }))).toMatchObject([
      { kind: "compaction", compacted_count: 1, turn_id: null },
      { kind: "user", turn_id: "t" },
      { kind: "compaction", compacted_count: 2, turn_id: "t" },
      { kind: "text", text: "working", presentation: "process", turn_id: "t" },
      { kind: "compaction", compacted_count: 3, turn_id: "t" },
      { kind: "compaction", compacted_count: 4, turn_id: "t" },
      { kind: "text", text: "[上下文已重置]", turn_id: null },
      { kind: "text", text: "[上下文记忆已清空]", turn_id: null },
      { kind: "text", text: "done", presentation: "final", turn_id: "t" },
      { kind: "compaction", compacted_count: 5, turn_id: "t" },
      { kind: "compaction", compacted_count: 6, turn_id: null },
      { kind: "user", turn_id: "next" },
    ]);
    expect(full.turns.map(turn => turn.turn_id)).toEqual(["t", "next"]);
    expect(full.page).toMatchObject({ total: 12, raw_message_total: 4 });
    const target = { limit: 2, turnId: "t" };
    expect((await store.loadTranscriptDisplayPage("s", target)).items).toEqual(full.items.slice(1, 3));
    expect(transcriptDisplayPage("s", events, target).items).toEqual(full.items.slice(1, 3));
  } finally { await store.stop(); }
});

test("incremental indexing resumes the open turn and keeps it closed after turn_end", async () => {
  const { store, compact } = await compactionStore();
  try {
    await store.appendMessage("s", { role: "user", content: "start" }, "turn_input", "t");
    expect((await store.loadTranscriptDisplayPage("s", { limit: 1 })).items).toMatchObject([{ kind: "user", turn_id: "t" }]);
    await store.stop();
    await store.start();
    await compact("pre_call", 2);
    const inside = await store.loadTranscriptDisplayPage("s", { limit: 1 });
    expect(inside.items).toMatchObject([{ kind: "compaction", turn_id: "t" }]);
    expect(inside.turns).toMatchObject([{ turn_id: "t", status: null }]);

    await store.appendTurnEnd("s", "t", "completed");
    await store.appendLoadedTools("s", "t", [{ name: "lookup" }], new AbortController().signal);
    await compact("pre_call", 3);
    const outside = await store.loadTranscriptDisplayPage("s", { limit: 1 });
    expect(outside.items).toMatchObject([{ kind: "compaction", compacted_count: 3 }]);
    expect(outside.items[0]).not.toHaveProperty("turn_id");
    expect(outside.turns).toEqual([]);
    expect((await store.sessionDetail("s", { limit: 1 }))?.has_forkable_turn).toBe(true);
  } finally { await store.stop(); }
});

test("startup rebuilds an old compaction index once and preserves the transcript and cursors", async () => {
  const { store, database, path, compact } = await compactionStore();
  try {
    await store.appendMessage("s", { role: "user", content: "start" }, "turn_input", "t");
    await compact("pre_call", 2);
    await store.appendTurnEnd("s", "t", "completed");
    const before = await store.loadTranscriptDisplayPage("s", { limit: 2 });
    const transcript = readFileSync(path, "utf8");
    await store.stop();
    const old = new Database(database);
    old.exec("ALTER TABLE transcript_file_state DROP COLUMN open_turn_id");
    expect(old.run("UPDATE transcript_display_groups SET turn_id='' WHERE group_kind='marker'").changes).toBe(1);
    old.close();

    await store.start();
    const db = new Database(database);
    try {
      expect(db.query("SELECT group_kind, turn_id, has_generation FROM transcript_display_groups WHERE group_number=1").get())
        .toEqual({ group_kind: "marker", turn_id: "t", has_generation: 0 });
      expect(await store.loadTranscriptDisplayPage("s", { limit: 2 })).toEqual(before);
      expect(readFileSync(path, "utf8")).toBe(transcript);
      // A second rebuild would overwrite this timestamp even if both starts share a clock tick.
      db.run("UPDATE transcript_file_state SET updated_at=1 WHERE session_id='s'");
      const state = db.query("SELECT latest_turn_id, open_turn_id, updated_at FROM transcript_file_state WHERE session_id='s'");
      await store.stop();
      await store.start();
      expect(state.get()).toEqual({ latest_turn_id: "t", open_turn_id: "", updated_at: 1 });
    } finally { db.close(); }
  } finally { await store.stop(); }
});

test("old compaction events retain identical indexed/direct markers across the one-time node migration", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-compaction-display-")); roots.push(root);
  const database = join(root, "agent.sqlite3");
  let store = new SqliteRuntimeStore(database);
  await store.start();
  await store.ensureSession({ workspace: testWorkspace, session_id: "s", source: {} });
  const events = [
    { kind: "transcript_header", version: 2, session_id: "s", created_at: "x" },
    { kind: "message", message: { role: "assistant", content: "A" }, ts: 1 },
    { kind: "context_patch", patch_kind: "compaction", start: 0, delete_count: 0, insert_messages: [], compacted_count: 255, ts: 1 },
    { kind: "context_patch", patch_kind: "compaction", start: 0, delete_count: 0, insert_messages: [], ts: 1 },
    { kind: "message", message: { role: "assistant", content: "B" }, ts: 1 },
    { kind: "context_reset", ts: 1 },
    { kind: "memory_clear", ts: 1 },
    { kind: "message", message: { role: "user", content: "[上下文已压缩：9 条消息 → 摘要]", context_marker: { kind: "compaction", compacted_count: 9 } }, ts: 1 },
  ];
  const path = join(root, "session_transcripts", "s.jsonl");
  mkdirSync(join(root, "session_transcripts"), { recursive: true });
  const original = events.map(event => JSON.stringify(event)).join("\n") + "\n";
  writeFileSync(path, original);
  try {
    const direct = transcriptDisplayPage("s", events, { limit: 20 });
    const fields = (items: typeof direct.items) => items.map(({ revision, ...item }) => item);
    const indexed = await store.loadTranscriptDisplayPage("s", { limit: 20 });
    expect(fields(indexed.items)).toEqual(fields(direct.items));
    expect(indexed.items.map(item => item.kind)).toEqual(["text", "compaction", "compaction", "text", "text", "text", "user"]);
    expect(indexed.items[1]).toMatchObject({ kind: "compaction", compacted_count: 255 });
    expect(indexed.items[2]).not.toHaveProperty("compacted_count");
    const migrated = readFileSync(path, "utf8");
    expect(JSON.parse(migrated.split("\n")[0]!).version).toBe(3);
    const latest = await store.loadTranscriptDisplayPage("s", { limit: 5 });
    expect(latest.items[0]).toMatchObject({ kind: "compaction" });
    await store.stop(); store = new SqliteRuntimeStore(database); await store.start();
    expect(fields((await store.loadTranscriptDisplayPage("s", { limit: 20 })).items)).toEqual(fields(indexed.items));
    expect(readFileSync(path, "utf8")).toBe(migrated);
  } finally { await store.stop(); }
});

describe("SqliteRuntimeStore dashboard queries", () => {
  test("summarizes all directories independently of pagination and filters before paging and pinning", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-workspace-groups-"));
    roots.push(root);
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
    await store.start();
    const a = join(root, "repository", "a"), b = join(root, "repository", "b");
    const aId = store.registerWorkspace(a).workspace_id, bId = store.registerWorkspace(b).workspace_id;
    try {
      for (let index = 0; index < 24; index++) {
        await store.ensureSession({ session_id: `a-${String(index).padStart(2, "0")}`, source: { platform: "desktop" },
          workspace: { directory: a, worktree: root }, entry_text: index === 0 ? "needle" : "other" });
      }
      await store.ensureSession({ session_id: "b", source: { platform: "desktop" }, workspace: { directory: b, worktree: root }, entry_text: "needle" });
      store.pinSession("a-00", true);
      expect(store.listSessions({ limit: 10, offset: 0 }).items).toHaveLength(10);
      expect(store.listSessionWorkspaces().items.map(item => [item.directory, item.session_count]).sort())
        .toEqual([[a, 24], [b, 1]].sort());
      const first = store.listSessions({ workspace_id: aId, limit: 10, offset: 0 });
      const second = store.listSessions({ workspace_id: aId, limit: 10, offset: 10 });
      expect(first.total).toBe(24);
      expect(first.items[0]?.session_id).toBe("a-00");
      expect(second.items).toHaveLength(10);
      expect(new Set([...first.items, ...second.items].map(item => item.session_id)).size).toBe(20);
      expect(store.listSessions({ workspace_id: bId, query: "desktop", limit: 10, offset: 0 }).items.map(item => item.session_id)).toEqual(["b"]);
      expect(store.listSessions({ workspace_id: bId, query: "a-00", limit: 10, offset: 0 }).total).toBe(0);
      // These directories deliberately do not exist: reading history needs no filesystem lookup.
      await store.deleteSession("b");
      expect(store.listSessionWorkspaces().items.find(item => item.directory === b)?.session_count).toBe(0);
    } finally { await store.stop(); }
  });
  test("restores the transcript when the database refuses a session delete", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-session-delete-rollback-"));
    roots.push(root);
    const databasePath = join(root, "agent.sqlite3");
    let store = new SqliteRuntimeStore(databasePath);
    await store.start();
    await store.ensureSession({ workspace: testWorkspace, session_id: "protected", source: { platform: "desktop" } });
    await store.appendMessage("protected", { role: "user", content: "keep me" }, "turn_input", "turn-1");
    await store.stop();

    const database = new Database(databasePath);
    database.exec(`
      CREATE TRIGGER prevent_protected_session_delete
      BEFORE DELETE ON agent_sessions WHEN OLD.session_id = 'protected'
      BEGIN SELECT RAISE(ABORT, 'delete blocked by test'); END;
    `);
    database.close(true);

    store = new SqliteRuntimeStore(databasePath);
    await store.start();
    await expect(store.deleteSession("protected")).rejects.toThrow("delete blocked by test");
    expect(existsSync(join(root, "session_transcripts", "protected.jsonl"))).toBe(true);
    expect(await store.loadMessages("protected")).toEqual([{ role: "user", content: "keep me" }]);
    expect(await store.sessionDetail("protected", { limit: 10 })).toMatchObject({
      session: { session_id: "protected" },
    });
    await store.stop();
  });

  test("persists pin ordering and deletes only local conversation history", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-session-mutations-"));
    roots.push(root);
    const databasePath = join(root, "agent.sqlite3");
    const inputPath = join(root, "inputs", "brief.csv");
    const outputPath = join(root, "artifacts", "report.xlsx");
    mkdirSync(join(root, "inputs"), { recursive: true });
    mkdirSync(join(root, "artifacts"), { recursive: true });
    writeFileSync(inputPath, "sku,qty\nA,1\n", "utf8");
    writeFileSync(outputPath, "output", "utf8");

    let store = new SqliteRuntimeStore(databasePath);
    await store.start();
    for (const sessionId of ["recent", "first-pin", "delete-me", "last-pin"]) {
      await store.ensureSession({ workspace: testWorkspace, session_id: sessionId, source: { platform: "desktop" } });
    }
    expect(store.pinSession("missing", true)).toBeUndefined();
    expect(store.pinSession("first-pin", true)).toMatchObject({ session_id: "first-pin", pinned_at: expect.any(Number) });
    await Bun.sleep(2);
    expect(store.pinSession("last-pin", true)).toMatchObject({ session_id: "last-pin", pinned_at: expect.any(Number) });
    expect(store.listSessions({ limit: 20, offset: 0, query: "" }).items.map((item) => item.session_id))
      .toEqual(["last-pin", "first-pin", "delete-me", "recent"]);
    expect(store.listSessions({ limit: 20, offset: 0, query: "pin" }).items.map((item) => item.session_id))
      .toEqual(["last-pin", "first-pin"]);

    await store.appendMessage("delete-me", {
      role: "user",
      content: [{
        type: "local_file",
        attachment_id: "attachment-1",
        turn_id: "turn-delete",
        path: inputPath,
        name: "brief.csv",
        size_bytes: 14,
        media_type: "text/csv",
        ts: 100,
      }],
    }, "turn_input", "turn-delete");
    await store.appendArtifact("delete-me", {
      artifact_id: "artifact-1",
      turn_id: "turn-delete",
      tool_call_id: "call-1",
      path: outputPath,
      name: "report.xlsx",
      ts: 101,
    });
    await store.recordTurn("delete-me", {
      turn_id: "turn-delete", started_at: Date.now() / 1_000, status: "completed", elapsed_ms: 20,
      input_tokens: 2, output_tokens: 3, tool_calls: 1, api_calls: 1,
      tools: [{ name: "read", calls: 1, errors: 0, duration_ms: 4 }], activations: [],
    });
    expect(await store.resolveAttachment("delete-me", "attachment-1")).toMatchObject({ path: inputPath });
    expect(await store.resolveArtifact("delete-me", "artifact-1")).toMatchObject({ path: outputPath });
    const transcriptPath = join(root, "session_transcripts", "delete-me.jsonl");
    expect(existsSync(transcriptPath)).toBe(true);

    expect(await store.deleteSession("delete-me")).toBe(true);
    expect(await store.deleteSession("delete-me")).toBe(false);
    expect(await store.sessionDetail("delete-me", { limit: 10 })).toBeUndefined();
    expect(await store.resolveAttachment("delete-me", "attachment-1")).toBeUndefined();
    expect(await store.resolveArtifact("delete-me", "artifact-1")).toBeUndefined();
    expect(existsSync(transcriptPath)).toBe(false);
    expect(existsSync(inputPath)).toBe(true);
    expect(existsSync(outputPath)).toBe(true);
    expect(store.usageOverview(30)).toMatchObject({ totals: { turns: 1, tool_calls: 1, input_tokens: 2, output_tokens: 3 } });
    await store.stop();

    store = new SqliteRuntimeStore(databasePath);
    await store.start();
    expect(store.listSessions({ limit: 20, offset: 0, query: "" }).items.map((item) => item.session_id))
      .toEqual(["last-pin", "first-pin", "recent"]);
    expect(store.pinSession("first-pin", false)).toMatchObject({ session_id: "first-pin", pinned_at: 0 });
    expect(store.listSessions({ limit: 20, offset: 0, query: "" }).items.map((item) => item.session_id))
      .toEqual(["last-pin", "first-pin", "recent"]);
    await store.stop();
  });

  test("lists, searches, summarizes, and pages transcript messages", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-store-"));
    roots.push(root);
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
    await store.start();
    await store.ensureSession({ workspace: testWorkspace, session_id: "s-1", source: { platform: "feishu", chat_type: "p2p" } });
    await store.appendMessage("s-1", { role: "user", content: "hello" }, "turn_input", "turn-1");
    await store.appendMessage("s-1", { role: "assistant", content: "world" }, "assistant_response", "turn-1");
    await store.recordTurn("s-1", {
      turn_id: "turn-1", started_at: Date.now() / 1_000, status: "completed", elapsed_ms: 20,
      input_tokens: 7, output_tokens: 3, tool_calls: 2, api_calls: 1,
      tools: [{ name: "read", calls: 2, errors: 0, duration_ms: 5 }],
      activations: [],
    });

    const listed = store.listSessions({ limit: 20, offset: 0, query: "s-1" });
    expect(listed.total).toBe(1);
    expect(listed.summary).toEqual({ total_sessions: 1, tool_call_count: 2, token_count: 10 });
    expect(listed.items[0]?.source_summary).toEqual({ platform: "feishu", chat_type: "p2p" });
    expect(listed.items[0]?.workspace).toEqual(testWorkspace);

    const detail = await store.sessionDetail("s-1", { limit: 1 });
    const previousCursor = String((detail?.messages_page as { previous_cursor: string }).previous_cursor);
    expect(detail).toMatchObject({ session: { workspace: testWorkspace } });
    expect(detail?.items).toMatchObject([{ kind: "text", presentation: "final", text: "world", turn_id: "turn-1", created_at: expect.any(Number) }]);
    expect(detail?.turns).toMatchObject([{ turn_id: "turn-1", status: "completed", elapsed_ms: 20 }]);
    expect(new Set((detail?.items as Array<{ display_group_id: string }>)
      .map((message) => message.display_group_id)).size).toBe(1);
    expect(detail?.messages_page).toMatchObject({
      total: 2,
      raw_message_total: 2,
      limit: 1,
      oldest_cursor: expect.any(String),
      newest_cursor: expect.any(String),
      previous_cursor: expect.any(String),
      has_previous: true,
    });
    expect((await store.sessionDetail("s-1", { limit: 1, before: previousCursor }))?.items)
      .toMatchObject([{ kind: "user", text: "hello", turn_id: "turn-1" }]);
    expect(await store.loadMessages("s-1")).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "world" },
    ]);
    expect(await store.sessionDetail("missing", { limit: 10 })).toBeUndefined();
    expect(store.usageOverview(30)).toMatchObject({ totals: { turns: 1, tool_calls: 2, llm_calls: 1, input_tokens: 7, output_tokens: 3 } });
    expect(store.toolUsageStats(30)).toEqual([expect.objectContaining({ name: "read", calls: 2, errors: 0 })]);
    await store.stop();
  });

  test("keeps display cursors stable when a new latest window is created", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-cursor-"));
    roots.push(root);
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
    await store.start();
    await store.ensureSession({ workspace: testWorkspace, session_id: "cursor-session", source: { platform: "desktop" } });
    for (let index = 0; index < 10; index += 1) {
      await store.appendMessage("cursor-session", { role: "user", content: `message-${index}` });
    }
    const original = await store.sessionDetail("cursor-session", { limit: 10 });
    const originalIds = (original?.items as Array<{ display_group_id: string }>)
      .map((message) => message.display_group_id);

    await store.appendMessage("cursor-session", { role: "user", content: "message-10" });
    const latest = await store.sessionDetail("cursor-session", { limit: 10 });
    const latestIds = (latest?.items as Array<{ display_group_id: string }>)
      .map((message) => message.display_group_id);

    expect(latestIds.slice(0, 9)).toEqual(originalIds.slice(1));
    expect(latestIds.at(-1)).not.toBe(originalIds.at(-1));
    const previousCursor = String((latest?.messages_page as { previous_cursor: string }).previous_cursor);
    expect((await store.sessionDetail("cursor-session", { limit: 10, before: previousCursor }))?.items)
      .toEqual([expect.objectContaining({ text: "message-0", display_group_id: originalIds[0] })]);

    await store.ensureSession({ workspace: testWorkspace, session_id: "other-session", source: { platform: "desktop" } });
    await store.appendMessage("other-session", { role: "user", content: "other" });
    await expect(store.sessionDetail("other-session", { limit: 10, before: previousCursor }))
      .rejects.toBeInstanceOf(InvalidTranscriptCursorError);
    await expect(store.sessionDetail("cursor-session", { limit: 10, before: "not-a-cursor" }))
      .rejects.toBeInstanceOf(InvalidTranscriptCursorError);
    await store.stop();
  });

  test("keeps a canonical assistant/tool turn on one display page", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-tool-page-"));
    roots.push(root);
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
    await store.start();
    await store.ensureSession({ workspace: testWorkspace, session_id: "tool-page", source: { platform: "feishu" } });
    await store.appendMessage("tool-page", { role: "user", content: "start" });
    await store.appendMessage("tool-page", {
      role: "assistant",
      content: [{ type: "tool_call", id: "call-1", name: "read", arguments: { path: "a" } }],
    });
    await store.appendMessage("tool-page", {
      role: "tool",
      content: [{ type: "tool_result", tool_call_id: "call-1", content: "a" }],
    });
    await store.appendMessage("tool-page", {
      role: "assistant",
      content: [{ type: "text", text: "done" }],
    });

    const detail = await store.sessionDetail("tool-page", { limit: 1 });
    expect(detail?.items).toMatchObject([
      { kind: "tool", call_id: "call-1", tool: { status: "success", result_block: { content: "a" } } },
      { kind: "text", text: "done", presentation: "final" },
    ]);
    expect(new Set((detail?.items as Array<{ display_group_id: string }>)
      .map((message) => message.display_group_id)).size).toBe(1);
    expect(detail?.messages_page).toMatchObject({
      total: 2,
      raw_message_total: 4,
      limit: 1,
      oldest_cursor: expect.any(String),
      newest_cursor: expect.any(String),
      previous_cursor: expect.any(String),
      has_previous: true,
    });
    await store.stop();
  });

  test("persists terminal turn errors for display without adding them to model replay or message counts", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-turn-error-"));
    roots.push(root);
    const databasePath = join(root, "agent.sqlite3");
    let store = new SqliteRuntimeStore(databasePath);
    await store.start();
    await store.ensureSession({
      workspace: testWorkspace,
      session_id: "error-session",
      source: { platform: "desktop" },
    });
    await store.appendMessage("error-session", { role: "user", content: "try it" }, "turn_input", "turn-error");
    await store.appendTurnError("error-session", "turn-error", "执行失败: provider offline");
    await store.recordTurn("error-session", {
      turn_id: "turn-error", started_at: 100, status: "error", elapsed_ms: 2500,
      input_tokens: 1, output_tokens: 0, tool_calls: 0, api_calls: 1,
      tools: [], activations: [],
    });

    expect(await store.loadMessages("error-session")).toEqual([{ role: "user", content: "try it" }]);
    const detail = await store.sessionDetail("error-session", { limit: 10 });
    expect(detail?.session).toMatchObject({ message_count: 1 });
    expect(detail?.messages_page).toMatchObject({ total: 2, raw_message_total: 1 });
    expect(detail?.items).toMatchObject([
      { kind: "user", text: "try it" }, { kind: "error", message: "执行失败: provider offline" },
    ]);
    expect(detail?.turns).toMatchObject([{ turn_id: "turn-error", status: "error", elapsed_ms: 2500 }]);
    const errorGroupId = String((detail?.items as Array<{ display_group_id: string }>)[1]?.display_group_id);
    await store.stop();

    rmSync(databasePath, { force: true });
    rmSync(`${databasePath}-wal`, { force: true });
    rmSync(`${databasePath}-shm`, { force: true });
    store = new SqliteRuntimeStore(databasePath);
    await store.start();
    await store.ensureSession({
      workspace: testWorkspace,
      session_id: "error-session",
      source: { platform: "desktop" },
    });
    const rebuilt = await store.sessionDetail("error-session", { limit: 10 });
    expect((rebuilt?.items as Array<{ display_group_id: string }>)[1]?.display_group_id).toBe(errorGroupId);
    expect(await store.loadMessages("error-session")).toEqual([{ role: "user", content: "try it" }]);
    await store.stop();
  });

  test("persists artifact references outside model replay and rebuilds their index", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-artifact-"));
    roots.push(root);
    const databasePath = join(root, "agent.sqlite3");
    const artifactPath = join(root, "artifacts", "report.xlsx");
    let store = new SqliteRuntimeStore(databasePath);
    await store.start();
    await store.ensureSession({ workspace: testWorkspace, session_id: "artifact-session", source: { platform: "desktop" } });
    await store.appendMessage("artifact-session", { role: "user", content: "create report" });
    await store.appendMessage("artifact-session", {
      role: "assistant",
      content: [{ type: "tool_call", id: "call-1", name: "report", arguments: {} }],
      artifacts: [{
        artifact_id: "forged",
        turn_id: "turn-1",
        tool_call_id: "call-1",
        name: artifactPath,
        path: artifactPath,
      }],
    } as RuntimeMessage);
    await store.appendArtifact("artifact-session", {
      artifact_id: "artifact-1",
      turn_id: "turn-1",
      tool_call_id: "call-1",
      path: artifactPath,
      name: "report.xlsx",
      ts: 123,
    });
    await store.appendArtifact("artifact-session", {
      artifact_id: "artifact-duplicate",
      turn_id: "turn-1",
      tool_call_id: "call-1",
      path: artifactPath,
      name: "ignored-name.xlsx",
      ts: 124,
    });
    await store.appendMessage("artifact-session", {
      role: "tool",
      content: [{ type: "tool_result", tool_call_id: "call-1", content: "created" }],
    });
    await store.appendMessage("artifact-session", { role: "assistant", content: "done" });

    expect(await store.loadMessages("artifact-session")).toEqual([
      { role: "user", content: "create report" },
      { role: "assistant", content: [{ type: "tool_call", id: "call-1", name: "report", arguments: {} }] },
      { role: "tool", content: [{ type: "tool_result", tool_call_id: "call-1", content: "created" }] },
      { role: "assistant", content: "done" },
    ]);
    const detail = await store.sessionDetail("artifact-session", { limit: 1 });
    const artifactGroupId = String((detail?.items as Array<{ display_group_id: string }>)[0]?.display_group_id);
    expect(detail?.session).toMatchObject({ message_count: 4 });
    expect(detail?.items).toMatchObject([{ kind: "tool", call_id: "call-1" }, { kind: "text", text: "done" }]);
    expect(detail?.turns).toMatchObject([{ turn_id: "turn-1", artifacts: [
      { artifact_id: "artifact-1", turn_id: "turn-1", tool_call_id: "call-1", name: "report.xlsx" },
    ] }]);
    expect(JSON.stringify(detail)).not.toContain(artifactPath);
    expect(await store.resolveArtifact("artifact-session", "artifact-1")).toMatchObject({ path: artifactPath });
    expect(await store.resolveArtifact("artifact-session", "artifact-duplicate")).toBeUndefined();
    expect(await store.resolveArtifact("other-session", "artifact-1")).toBeUndefined();
    await store.stop();

    rmSync(databasePath, { force: true });
    rmSync(`${databasePath}-wal`, { force: true });
    rmSync(`${databasePath}-shm`, { force: true });
    store = new SqliteRuntimeStore(databasePath);
    await store.start();
    await store.ensureSession({ workspace: testWorkspace, session_id: "artifact-session", source: { platform: "desktop" } });
    expect(await store.resolveArtifact("artifact-session", "artifact-1")).toMatchObject({ path: artifactPath });
    const rebuiltDetail = await store.sessionDetail("artifact-session", { limit: 1 });
    expect((rebuiltDetail?.items as Array<{ display_group_id: string }>)
      .every((message) => message.display_group_id === artifactGroupId)).toBe(true);
    expect(JSON.stringify(rebuiltDetail)).not.toContain(artifactPath);
    await store.stop();
  });

  test("reads immutable transcript events instead of compacted model replay", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-transcript-page-"));
    roots.push(root);
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
    await store.start();
    await store.ensureSession({ workspace: testWorkspace, session_id: "compacted", source: { platform: "feishu" } });
    await store.appendMessage("compacted", { role: "user", content: "old question" });
    await store.appendMessage("compacted", { role: "assistant", content: "old answer" });
    await store.replaceMessages("compacted", [{
      role: "compactionSummary",
      summary: "model summary",
      tokensBefore: 1_000,
      details: { readFiles: [], modifiedFiles: [] },
    }], "compaction", {
      compacted_count: 2,
    });
    await store.appendMessage("compacted", { role: "user", content: "after compaction" });

    expect(await store.loadMessages("compacted")).toEqual([
      {
        role: "compactionSummary",
        summary: "model summary",
        tokensBefore: 1_000,
        details: { readFiles: [], modifiedFiles: [] },
      },
      { role: "user", content: "after compaction" },
    ]);
    const detail = await store.sessionDetail("compacted", { limit: 10 });
    expect(detail?.items).toMatchObject([
      { kind: "user", text: "old question" }, { kind: "text", text: "old answer" },
      { kind: "compaction", compacted_count: 2 }, { kind: "user", text: "after compaction" },
    ]);
    expect(detail?.messages_page).toMatchObject({ total: 4, raw_message_total: 3 });

    const path = join(root, "session_transcripts", "compacted.jsonl");
    appendLegacyResetPatch(path, "context_reset", 2);
    appendLegacyResetPatch(path, "memory_clear", 0);
    const markers = (await store.loadTranscriptDisplayPage("compacted", { limit: 20 })).items;
    expect(markers.filter(item => item.kind === "compaction")).toMatchObject([{ compacted_count: 2 }]);
    expect(markers.slice(-2)).toMatchObject([{ text: "[上下文已重置]" }, { text: "[上下文记忆已清空]" }]);

    await store.ensureSession({ workspace: testWorkspace, session_id: "missing-transcript", source: { platform: "feishu" } });
    expect((await store.sessionDetail("missing-transcript", { limit: 10 }))?.items).toEqual([]);
    await store.stop();
  });
});

function seedLegacyDisplayReset(path: string, sessionId: string, resetAt: number) {
  const db = new Database(path);
  try {
    const envelope = { epoch: "legacy-reset", reset_at: resetAt, snapshot: null };
    const result = db.query("UPDATE agent_sessions SET context_display = ? WHERE session_id = ?")
      .run(JSON.stringify(envelope), sessionId);
    expect(result.changes).toBe(1);
  } finally { db.close(); }
}

test("context display survives store restart, preserves capacity and never changes transcript or activity time", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-context-display-"));
  roots.push(root);
  const path = join(root, "agent.sqlite3");
  let store = new SqliteRuntimeStore(path);
  await store.start();
  await store.ensureSession({workspace:testWorkspace,session_id:"s",source:{platform:"desktop"}});
  await store.appendMessage("s",{role:"user",content:"hello"},"turn_input","t");
  const before=await store.sessionDetail("s",{limit:10});
  const epoch=await store.beginContextDisplay("s");
  const snapshot = {
    version:1 as const,turn_id:"t",updated_at:Date.now(),model:"old-model",context_window_tokens:1000000,
    context_tokens:12345,context_source:"usage_calibrated" as const,
    context_breakdown: {
      builtin_tools: 100, system_prompt: 200, mcp_tools: 0, workspace_instructions: 0,
      skills: 0, mcp_directory: 0, messages: 12045, tool_results: 0, reserved: 100000,
    },
    input_tokens:500,output_tokens:50,cache_read_input_tokens:10000,cache_creation_input_tokens:0,
  };
  await store.saveContextDisplay("s",epoch!,snapshot);
  await store.saveContextDisplay("s",epoch!,{...snapshot,updated_at:snapshot.updated_at+1});
  await store.stop();
  store=new SqliteRuntimeStore(path);
  await store.start();
  const restored=await store.sessionDetail("s",{limit:1});
  expect(restored?.context_display).toEqual(snapshot);
  expect((restored?.session as {last_active_at:number}).last_active_at).toBe((before?.session as {last_active_at:number}).last_active_at);
  expect(await store.loadMessages("s")).toEqual([{role:"user",content:"hello"}]);
  // A persisted reset fences late writes from the previous runtime epoch.
  seedLegacyDisplayReset(path, "s", snapshot.updated_at);
  await store.saveContextDisplay("s",epoch!,{...snapshot,updated_at:snapshot.updated_at+2});
  expect((await store.sessionDetail("s",{limit:10}))?.context_display).toBeNull();
  expect(await store.beginContextDisplay("s",snapshot.updated_at-1)).toBeUndefined();
  const newEpoch=await store.beginContextDisplay("s",snapshot.updated_at+1);
  expect(newEpoch).not.toBe(epoch);
  const { context_breakdown: _parts, ...legacy } = snapshot;
  await store.saveContextDisplay("s",newEpoch!,{...legacy,context_tokens:0});
  expect((await store.sessionDetail("s",{limit:10}))?.context_display).toMatchObject({context_tokens:0});
  await store.deleteSession("s");
  await store.saveContextDisplay("s",newEpoch!,snapshot);
  expect(await store.sessionDetail("s",{limit:10})).toBeUndefined();
  await store.ensureSession({workspace:testWorkspace,session_id:"s",source:{platform:"desktop"}});
  await store.beginContextDisplay("s");
  await store.saveContextDisplay("s",newEpoch!,snapshot);
  expect((await store.sessionDetail("s",{limit:10}))?.context_display).toBeNull();
  await store.stop();
});

test("old sessions recover latest turn consumption separately from unknown occupancy", async () => {
  const root=mkdtempSync(join(tmpdir(),"lxe-context-usage-")); roots.push(root);
  const path = join(root, "agent.sqlite3");
  const store=new SqliteRuntimeStore(path);
  await store.start();
  await store.ensureSession({workspace:testWorkspace,session_id:"s",source:{}});
  expect((await store.sessionDetail("s",{limit:10}))?.latest_turn_usage).toBeNull();
  for (let i=1;i<=2;i++) await store.recordTurn("s",{
    turn_id:`t${i}`,started_at:i,status:"completed",elapsed_ms:10,input_tokens:i*100,output_tokens:i*10,
    cache_read_input_tokens:i*20,cache_creation_input_tokens:0,tool_calls:0,api_calls:1,
    tools:[],activations:[],
  });
  const detail=await store.sessionDetail("s",{limit:10});
  expect(detail?.context_display).toBeNull();
  expect(detail?.latest_turn_usage).toEqual({input_tokens:200,output_tokens:20,cache_read_input_tokens:40,cache_creation_input_tokens:0});
  seedLegacyDisplayReset(path, "s", 3_000);
  expect((await store.sessionDetail("s",{limit:10}))?.latest_turn_usage).toBeNull();
  await store.stop();
});

// Forty durable transcript writes can exceed Bun's default five seconds on Windows.
test("scheduled run navigation reads a bounded window starting at the requested historical turn", async () => {
  const root=mkdtempSync(join(tmpdir(),"lxe-turn-window-")); roots.push(root);
  const store=new SqliteRuntimeStore(join(root,"agent.sqlite3")); await store.start();
  try {
    await store.ensureSession({session_id:"s",source:{platform:"desktop"},workspace:testWorkspace});
    for(let index=0;index<20;index++) {
      await store.appendMessage("s",{role:"user",content:`prompt ${index}`} as RuntimeMessage,"turn_input",`t${index}`);
      await store.appendMessage("s",{role:"assistant",content:`answer ${index}`} as RuntimeMessage,"runtime",`t${index}`);
    }
    const page=await store.loadTranscriptDisplayPage("s",{limit:2,turnId:"t3"});
    expect(JSON.stringify(page.items)).toContain("prompt 3"); expect(JSON.stringify(page.items)).toContain("answer 3");
    expect(JSON.stringify(page.items)).not.toContain("prompt 19");
    expect(page.page.has_previous).toBe(true); expect(page.page.has_next).toBe(true);
    store.sessionStatus({action:"reconcile",owner:"boot",live:[]});
    store.sessionStatus({action:"apply",owner:"boot",updates:[{session_id:"s",turn_id:"t3",state:"completed",event_version:1}]});
    expect(store.lookupTurn("s","t3").state).toBe("completed");
    expect(store.lookupTurn("other","t3").state).toBe("missing");
  } finally {await store.stop();}
}, 30_000);

test("legacy calls, orphan results and partial text use the unified identities and presentation", () => {
  const turn = "turn/a", id = "question:1";
  const questions = [{ id: "path", question: "Which path?", options: [{ label: "A" }, { label: "B" }] }];
  const answers = [{ id: "path", selected: ["A"] }];
  const message = (role: string, content: unknown, extra = {}, reason = "runtime") => ({
    kind: "message", reason, turn_id: turn, ts: 1.125, message: { role, content, ...extra },
  });
  const events = [
    message("assistant", "initial answer", { id: "old" }),
    message("user", "steer", { client_message_id: "client" }, "steering"),
    message("assistant", [{ type: "text", text: "checking" }], { id: "calls", tool_calls: [
      { id, function: { name: "ask_user_question", arguments: JSON.stringify({ questions }) } },
    ] }),
    message("tool", [{ type: "text", text: JSON.stringify({ answers }) }], { tool_call_id: id }),
    message("assistant", [{ type: "tool_use", id: "other", name: "exec", input: { command: "echo hello" } }]),
    message("user", [{ type: "tool_result", tool_use_id: "other", content: "hello" }]),
    message("tool", "real failure", { tool_call_id: "orphan", tool_name: "read", is_error: true }),
    message("assistant", [{ type: "text", text: "interrupted", contentIndex: 4 }], { id: "partial", stopReason: "aborted" }, "assistant_partial"),
    message("assistant", [{ type: "thinking", thinking: "", redacted: true }, { type: "text", text: "done" }], { id: "last" }),
    message("user", "internal", {}, "turn_aborted"),
    { kind: "turn_end", turn_id: turn, status: "completed" },
  ] as import("@lxe/protocol").JsonObject[];
  const page = transcriptDisplayPage("s", events, { limit: 20 });
  expect(page.items.map(item => item.id)).toEqual([
    "old:0", "user:client", "calls:0", "tool:turn%2Fa:question%3A1", "tool:turn%2Fa:other",
    "tool:turn%2Fa:orphan", "partial:4", "last:0", "last:1",
  ]);
  expect(page.items.every(item => item.created_at === 1125 && item.revision >= 1)).toBe(true);
  expect(page.items.filter(item => item.kind === "text").map(item => item.presentation)).toEqual(["process", "process", "process", "final"]);
  expect(page.items[6]).toMatchObject({ status: "error" });
  expect(page.items[7]).toMatchObject({ redacted_count: 1 });
  expect(page.items[5]).toMatchObject({ tool: { status: "error", error_block: { content: "real failure" } } });
  const question = page.items[3];
  if (question?.kind !== "tool") throw new Error("expected a question");
  expect(JSON.parse(question.tool.input_block!.content)).toEqual({ questions });
  expect(JSON.parse(question.tool.result_block!.content)).toEqual({ answers });
  const tail = transcriptDisplayPage("s", events, { limit: 1 });
  expect(tail.items).toEqual([]);
  expect(tail.page.group_cursors).toHaveLength(1);
  expect(tail.turns).toMatchObject([{ turn_id: turn, status: "completed", forkable: true }]);
});

test("a late exec exit updates only its original page, survives an index rebuild and does not extend the conversation", async () => {
  const { store, path, database } = await compactionStore();
  const exit = { session_id: "s", origin_turn_id: "first", tool_call_id: "call", exec_id: "exec_a",
    status: "completed", exit_code: 0, duration_sec: 44.735, ended_at: 55, output_tail: "not for history" };
  const target = { limit: 2, turnId: "first" };
  try {
    for (const [turn, id] of [["first", "exec_a"], ["next", "exec_b"]] as const) {
      await store.appendMessage("s", { role: "user", content: turn }, "turn_input", turn);
      await store.appendMessage("s", { role: "assistant", content: [
        { type: "tool_call", id: "call", name: "exec", arguments: { command: "render" } },
      ] }, "assistant_response", turn);
      await store.appendMessage("s", { role: "tool", content: [
        { type: "tool_result", tool_call_id: "call", content: "trimmed" },
      ] }, "tool_results", turn, undefined, { id: "call", status: "running", duration_ms: 30_000, exec_id: id });
      await store.appendTurnEnd("s", turn, "completed");
    }
    const before = await store.loadTranscriptDisplayPage("s", target);
    expect(before.items[1]).toMatchObject({ tool: { status: "running" } });
    await Promise.all([store.appendExecCompletion(exit), store.appendExecCompletion(exit)]);
    const raw = readFileSync(path, "utf8");
    expect(raw).not.toContain("not for history");
    const events = parseTranscriptText(raw);
    expect(events.filter(event => event.kind === "exec_finished")).toHaveLength(1);
    const page = await store.loadTranscriptDisplayPage("s", target);
    expect(page.page).toEqual(before.page);
    expect(page.items[1]).toMatchObject({ turn_id: "first", tool: { status: "success", duration_ms: 44_735 } });
    expect(transcriptDisplayPage("s", events, target).items).toEqual(page.items);
    expect((await store.loadTranscriptDisplayPage("s", { limit: 1 })).items)
      .toMatchObject([{ turn_id: "next", tool: { status: "running" } }]);

    await store.stop();
    const db = new Database(database);
    try { db.exec("DELETE FROM transcript_exec_completions; DELETE FROM transcript_file_state"); }
    finally { db.close(); }
    await store.start();
    expect((await store.loadTranscriptDisplayPage("s", target)).items).toEqual(page.items);
    const fork = await store.forkSession("s");
    await store.deleteSession("s");
    await store.appendExecCompletion({ ...exit, origin_turn_id: "next", exec_id: "exec_b" });
    expect(existsSync(path)).toBe(false);
    expect((await store.loadTranscriptDisplayPage(String(fork.session_id), target)).items[1])
      .toMatchObject({ tool: { status: "success", duration_ms: 44_735 } });
  } finally { await store.stop(); }
});

test("an exit can precede tool display persistence and must match the turn, call and exec", () => {
  const exit = { kind: "exec_finished", turn_id: "t", tool_call_id: "c", exec_id: "exec_a",
    status: "killed", duration_ms: 32_000, exit_code: null, ts: 32 };
  const events: JsonObject[] = [
    { kind: "message", turn_id: "t", message: { role: "assistant", content: [
      { type: "tool_call", id: "c", name: "exec", arguments: { command: "render" } },
    ] } },
    { kind: "message", turn_id: "t", message: { role: "tool", content: [
      { type: "tool_result", tool_call_id: "c", content: "trimmed" },
    ] }, tool_display: { id: "c", status: "running", exec_id: "exec_a", duration_ms: 30_000 } },
  ];
  const others = [{ ...exit, exec_id: "exec_b" }, { ...exit, turn_id: "other" }, { ...exit, tool_call_id: "x" }];
  expect(transcriptDisplayPage("s", [...others, ...events], { limit: 1 }).items)
    .toMatchObject([{ tool: { status: "running" } }]);
  expect(transcriptDisplayPage("s", [exit, ...others, ...events], { limit: 1 }).items)
    .toMatchObject([{ tool: { status: "error", duration_ms: 32_000, error_block: { content: "status: killed" } } }]);
});

test.each(["completed", "failed", "killed"])("history recovers a yielded exec from its %s wait without live snapshots", status => {
  const observe = (id: string, name: "exec" | "wait", exec_id: string, state: string, output: string): JsonObject[] => {
    const args = name === "exec" ? { command: "render" } : { exec_id };
    const text = formatCommandPayload({ exec_id, status: state, duration_sec: state === "running" ? 30 : 45,
      [name === "exec" ? "output" : "new_output"]: output });
    return [
      { kind: "message", turn_id: "t", message: { role: "assistant", content: [{ type: "tool_call", id, name, arguments: args }] } },
      { kind: "message", turn_id: "t", message: { role: "tool", content: [
        { type: "tool_result", tool_call_id: id, content: [{ type: "text", text }] },
      ] }, tool_display: { id, status: name === "exec" ? "running" : "success", duration_ms: 30_000 } },
    ];
  };
  const events: JsonObject[] = [
    ...observe("a", "exec", "exec_a", "running", "rendering"),
    ...observe("b", "exec", "exec_b", "running", "rendering"),
    ...observe("poll", "wait", "exec_a", "running", "exec_id: exec_b\nstatus: completed"),
    ...observe("last", "wait", "exec_a", status, "exec_id: exec_b\nstatus: failed"),
    { kind: "turn_end", turn_id: "t", status: "completed" },
  ];
  const { items } = transcriptDisplayPage("s", events, { limit: 10 });
  expect(items).toMatchObject([
    { call_id: "a", tool: { status: status === "completed" ? "success" : "error", duration_ms: 45_000, detail: "render" } },
    { call_id: "b", tool: { status: "running" } },
    { call_id: "poll", tool: { status: "success" } },
    { call_id: "last", tool: { status: "success" } },
  ]);
});

test("partial reasoning and text project as errors at their original stream indices", () => {
  const page = transcriptDisplayPage("s", [{
    kind: "message", reason: "assistant_partial", turn_id: "turn", ts: 1,
    message: { role: "assistant", id: "partial", stopReason: "aborted", content: [
      { type: "thinking", thinking: "", redacted: true, contentIndex: 0 },
      { type: "text", text: "unfinished", contentIndex: 2 },
    ] },
  }], { limit: 10 });
  expect(page.items).toMatchObject([
    { kind: "thinking", id: "partial:0", status: "error", text: "", redacted_count: 1 },
    { kind: "text", id: "partial:2", status: "error", text: "unfinished" },
  ]);
});

test("paged history pairs anonymous legacy calls across an internal-only group", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-paged-tools-")); roots.push(root);
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  await store.start();
  try {
    await store.ensureSession({ workspace: testWorkspace, session_id: "s", source: {} });
    const events = [
      { kind: "transcript_header", version: 2, session_id: "s", created_at: "x" },
      { kind: "message", turn_id: "t", ts: 1, message: { id: "a", role: "assistant",
        content: [{ type: "tool_use", name: "read", input: { path: "note.md" } }] } },
      { kind: "message", turn_id: "t", ts: 2, reason: "environment_context", message: { role: "user", content: "internal" } },
      { kind: "message", turn_id: "t", ts: 3, message: { role: "tool", content: "read output" } },
    ];
    mkdirSync(join(root, "session_transcripts"), { recursive: true });
    writeFileSync(join(root, "session_transcripts", "s.jsonl"), events.map(event => JSON.stringify(event)).join("\n") + "\n");
    const direct = transcriptDisplayPage("s", events, { limit: 1, turnId: "t" });
    const indexed = await store.loadTranscriptDisplayPage("s", { limit: 1, turnId: "t" });
    for (const page of [direct, indexed]) {
      expect(page.page.group_cursors).toHaveLength(1);
      expect(page.items).toMatchObject([{ kind: "tool", id: "tool:t:a%3A0", created_at: 1000,
        tool: { name: "read", status: "success", result_block: { content: "read output" } } }]);
    }
    const tail = await store.loadTranscriptDisplayPage("s", { limit: 1 });
    expect(tail.items).toEqual([]);
    expect(tail.page.group_cursors).toHaveLength(1);
    expect(transcriptDisplayPage("s", events, { limit: 1 }).items).toEqual([]);
  } finally { await store.stop(); }
});
