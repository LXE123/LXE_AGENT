import { answer, detail, liveTurn, meta, tool, thinking, user } from "./conversation-fixture";
import { expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compactionBoundaries, restoreCompactionRows } from "../../../src/features/sessions/compaction-markers";
import { composeConversationRows, conversationRows, projectConversationHistory, type ConversationRow } from "../../../src/features/sessions/presentation";
import { ConversationDisplayController } from "../../../src/features/sessions/display-controller";
import { processHeaders, visibleProcessRows } from "../../../src/features/sessions/process";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { I18nContext, UI_TEXT } from "../../../src/shared/i18n";
import type { ConversationItem } from "../../../src/api/payloads";
import { compactionHistory, compactionLive, compactionMessage, contentMessage, turnCompaction } from "./compaction-fixture-data";

const ids = (rows: readonly ConversationRow[]) => rows.filter(row => !["status", "answer_meta", "artifacts"].includes(row.kind)).map(row => row.id);
const page = (items: ConversationItem[], session = "s") => detail(items, [], session);

test.each([["zh", "正在压缩上下文"], ["en", "Compacting context"]] as const)("renders the live compaction status in %s", (language, label) => {
  const row: ConversationRow = { id: "status:turn", turnId: "turn", groupId: "group", createdAt: 1,
    kind: "status", status: "running", phase: "compacting_context" };
  const noop = async () => {};
  const html = renderToStaticMarkup(<I18nContext.Provider value={UI_TEXT[language]}>
    <UnifiedConversationRow row={row} expanded={false} onToggle={noop} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} />
  </I18nContext.Provider>);
  expect(html).toContain(label);
});

function visibleIds(rows: ConversationRow[], expanded: boolean) {
  const headers = processHeaders(rows);
  const states = new Map(headers.map(row => [row.id, { status: row.status!, expanded }]));
  return visibleProcessRows(rows, headers, states).map(row => row.id);
}

test("the process folds pre-call and post-turn compaction, leaving the answer and footer visible", () => {
  const rows = conversationRows(detail([
    user("u", "inspect"), turnCompaction("pre"), tool("read", "read"), answer("answer", "done"), turnCompaction("post"),
  ], [meta()]), [], []);
  expect(visibleIds(rows, false)).toEqual(["user:u", "process:turn", "answer", "answer-meta:turn:turn"]);
  expect(visibleIds(rows, true)).toEqual([
    "user:u", "process:turn", "compaction:pre", "tool:turn:read", "answer", "compaction:post", "answer-meta:turn:turn",
  ]);
});

test("compaction between turns stays on the timeline when both processes collapse", () => {
  const rows = conversationRows(detail([
    user("one", "first"), turnCompaction("pre"), answer("first", "done"), compactionMessage("between"),
    user("two", "next", { turn_id: "two" }), thinking("think", "working", { turn_id: "two" }),
  ], [meta(), meta("two")]), [], []);
  const folded = visibleIds(rows, false);
  expect(folded.filter(id => !id.startsWith("answer-meta:"))).toEqual([
    "user:one", "process:turn", "first", "compaction:between", "user:two", "process:two",
  ]);
  expect(rows.find(row => row.id === "compaction:between")?.presentation).toBeUndefined();
});

test("a history-only compaction joins a running process at its shared anchors and survives handoff", () => {
  const controller = new ConversationDisplayController();
  controller.select("s");
  const thought = thinking("think", "working", { display_group_id: "g:think" });
  const read = tool("read", "read", {}, { display_group_id: "g:read" });
  const draft = answer("answer", "draft", { display_group_id: "g:answer", status: "streaming" });
  controller.receiveActivity({ session_id: "s", active: liveTurn([thought, read, draft]), latest: null, queued: [] });
  const saved = [user("user", "question"), thought, turnCompaction(), read];
  controller.receiveHistory(detail(saved, [meta("turn", { status: "running" })]), "latest");
  const running = controller.getSnapshot().rows;
  expect(running.find(row => row.id === "answer")?.item).toMatchObject({ text: "draft" });
  const expanded = ["user:user", "process:turn", "think", "compaction:compact", "tool:turn:read", "answer", "answer-meta:turn:turn"];
  const collapsed = ["user:user", "process:turn", "answer", "answer-meta:turn:turn"];
  expect(visibleIds(running, true)).toEqual(expanded);
  expect(visibleIds(running, false)).toEqual(collapsed);

  controller.receiveHistory(detail([...saved, { ...draft, status: "completed", text: "done", revision: 2 }],
    [meta("turn", { revision: 2 })]), "latest");
  const settled = controller.getSnapshot();
  expect(settled.activity?.latest?.state).toBe("completed");
  expect(settled.activity?.latest?.stream).toBeUndefined();
  expect(settled.rows.find(row => row.id === "answer")?.item).toMatchObject({ text: "done" });
  expect(visibleIds(settled.rows, true)).toEqual(expanded);
  expect(visibleIds(settled.rows, false)).toEqual(collapsed);
});

test("A → compaction → B keeps its boundary during streaming and history handoff", () => {
  const history = compactionHistory(), projection = projectConversationHistory(page(history));
  const marker = projection.byId.get("compaction:compact");
  for (let seq = 1; seq < 5; seq++) {
    const rows = composeConversationRows(projection, [compactionLive(seq)], []);
    expect(ids(rows)).toEqual(["user:user", "a:0", "compaction:compact", "b:0"]);
    expect(rows.find(row => row.kind === "compaction")).toBe(marker);
  }
  const persisted = [...history, contentMessage("b", "内容 B", 3)];
  expect(ids(conversationRows(page(persisted), [compactionLive(5)], []))).toEqual(ids(conversationRows(page(persisted), [], [])));
  expect(ids(conversationRows(page(persisted), [], []))).toEqual(["user:user", "a:0", "compaction:compact", "b:0"]);
});

test("before, during and after a turn, consecutive events and identical timestamps retain transcript order", () => {
  const messages = [compactionMessage("before"), contentMessage("user", "start"), contentMessage("a", "A"),
    turnCompaction("one"), turnCompaction("two"), contentMessage("b", "B"), compactionMessage("after")]
    .map(message => ({ ...message, created_at: 1 }));
  const rows = conversationRows(page(messages), [], []);
  expect(ids(rows)).toEqual(["compaction:before", "user:user", "a:0", "compaction:one", "compaction:two", "b:0", "compaction:after"]);
  expect(rows.filter(row => row.kind !== "compaction")).toEqual(conversationRows(page(messages.filter(message => message.kind !== "compaction")), [], []));
  const folded = visibleProcessRows(rows, processHeaders(rows), new Map());
  expect(folded.filter(row => row.kind === "compaction").map(row => row.id)).toEqual(["compaction:before", "compaction:after"]);
});

test("multiple checkpoints keep their event order while the same turn streams", () => {
  const history = [...compactionHistory(), turnCompaction("second"), contentMessage("b", "B", 3), turnCompaction("third")];
  const live = compactionLive();
  live.stream!.items.push(answer("c:0", "C", {status: "streaming"}));
  const expected = ["user:user", "a:0", "compaction:compact", "compaction:second", "b:0", "compaction:third", "c:0"];
  expect(ids(conversationRows(page(history), [live], []))).toEqual(expected);
  expect(ids(conversationRows(page([...history, contentMessage("c", "C", 4)]), [], []))).toEqual(expected);
});

test("missing anchors fall back to the next content or the original window edge; duplicates are removed", () => {
  const raw = projectConversationHistory(page([contentMessage("a", "A"), compactionMessage(), contentMessage("b", "B")])).rows;
  const boundaries = compactionBoundaries(raw);
  const a = raw.find(row => row.id === "a:0")!, b = raw.find(row => row.id === "b:0")!, marker = boundaries[0]!.row;
  expect(ids(restoreCompactionRows([b], boundaries))).toEqual([marker.id, "b:0"]);
  expect(ids(restoreCompactionRows([a], boundaries))).toEqual(["a:0", marker.id]);
  expect(ids(restoreCompactionRows([b], [{ row: marker, previousId: "outside-left", nextId: "outside-right" }]))).toEqual(["b:0", marker.id]);
  expect(ids(restoreCompactionRows([b], compactionBoundaries([marker])))).toEqual([marker.id, "b:0"]);
  expect(ids(restoreCompactionRows([a, b], compactionBoundaries([a, marker, marker, b])))).toEqual(["a:0", marker.id, "b:0"]);
});

test("paging and switching sessions do not duplicate or leak markers", () => {
  const c = new ConversationDisplayController(); c.select("s");
  c.receiveHistory(page([turnCompaction(), contentMessage("b", "B", 3)]), "latest");
  expect(ids(c.getSnapshot().rows)).toEqual(["compaction:compact", "b:0"]);
  c.setFollowing(false);
  c.receiveHistory(page(compactionHistory()), "older");
  expect(ids(c.getSnapshot().rows)).toEqual(["user:user", "a:0", "compaction:compact", "b:0"]);
  c.receiveHistory(page([turnCompaction(), contentMessage("b", "B", 3)]), "newer");
  expect(c.getSnapshot().rows.filter(row => row.kind === "compaction")).toHaveLength(1);
  c.select("other"); c.receiveHistory(page([contentMessage("other", "Other session")], "other"), "latest");
  expect(c.getSnapshot().rows.some(row => row.kind === "compaction")).toBe(false);
  c.select("s"); c.receiveHistory(page([...compactionHistory(), contentMessage("b", "B", 3)]), "latest");
  c.receiveActivity({ session_id: "s", active: compactionLive(), latest: null, queued: [] });
  expect(ids(c.getSnapshot().rows)).toEqual(["user:user", "a:0", "compaction:compact", "b:0"]);
});

test("tool lifecycle updates preserve the marker next to its stable tool row", () => {
  const history = [contentMessage("user", "start"), tool("read", "read", { status: "running" }), turnCompaction()];
  const projection = projectConversationHistory(page(history));
  for (const status of ["running", "success"] as const) {
    const turn = compactionLive();
    turn.stream!.items = [tool("read", "read", {status}, {revision: 2}), turn.stream!.items[1]!];
    expect(ids(composeConversationRows(projection, [turn], []))).toEqual(["user:user", "tool:turn:read", "compaction:compact", "b:0"]);
  }
});

test("invisible thinking still anchors compaction when a later stream update supplies text", () => {
  const history = [contentMessage("user", "start"), thinking("a:0", ""),
    turnCompaction(), contentMessage("b", "B", 3)];
  const projection = projectConversationHistory(page(history));
  expect(ids(projection.rows)).toEqual(["user:user", "compaction:compact", "b:0"]);
  const live = compactionLive();
  live.stream!.items[0] = thinking("a:0", "Checking", { status: "streaming", revision: 2 });
  expect(ids(composeConversationRows(projection, [live], []))).toEqual(["user:user", "a:0", "compaction:compact", "b:0"]);
});

test("ordinary prompt text is not a marker; success markers render a single noninteractive line", () => {
  expect(conversationRows(page([contentMessage("user", "[上下文已压缩：255 条消息 → 摘要]")]), [], [])[0]?.kind).toBe("message");
  for (const count of [255, undefined, -1, NaN, 1.5]) {
    for (const marker of [compactionMessage(), turnCompaction()]) {
      const row = conversationRows(page([{ ...marker, compacted_count: count }]), [], [])[0]!;
      const html = renderToStaticMarkup(<UnifiedConversationRow row={row} expanded={false} onToggle={() => {}} onOpenFile={async () => {}} onRevealFile={async () => {}} onOpenAttachment={async () => {}} />);
      expect(html).toContain("conversation-compaction-marker conversation-chrome-theme");
      expect(html).toContain(count === 255 ? "已压缩上下文 · 255 条消息" : "已压缩上下文</span>");
      expect(html).not.toMatch(/<button|<details|system|上下文已压缩/);
    }
  }
});
