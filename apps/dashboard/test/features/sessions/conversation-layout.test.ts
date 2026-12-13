import { expect, test } from "bun:test";
import { batchId, conversationLayout } from "../../../src/features/sessions/conversation-layout";
import { conversationItemRow, conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { answer, detail, meta, thinking, tool, user } from "./conversation-fixture";
import { turnCompaction } from "./compaction-fixture-data";

const first = conversationItemRow(tool("a", "read"));
const last = conversationItemRow(tool("b", "exec"));
const blank = conversationItemRow(answer("empty", " \n", { presentation: "process" }));
const final = conversationItemRow(answer("reply", "Done"));

test("only visible neighbors determine tool joins and padding after completion", () => {
  const middle = conversationItemRow(tool("middle", "write"));
  const status: ConversationRow = { id: "status:turn", groupId: "g", turnId: "turn", createdAt: 1, kind: "status", status: "completed" };
  const source = [status, blank, first, { ...blank, id: "gap" }, { ...blank, id: "gap2" }, middle, last, { ...blank, id: "tail" }, final];
  const batch = batchId(first.id);
  const summary = conversationLayout(source);
  expect(summary.rows.map(row => row.id)).toEqual([batch, final.id]);
  expect(summary.rows[0]?.toolBatch).toMatchObject({ expanded: false, running: false, more: 1 });
  expect(summary.batchOwners.get(middle.id)).toBe(batch);
  const { rows, layoutAt } = conversationLayout(source, new Map([[batch, true]]));
  expect(rows.map(row => row.id)).toEqual([batch, first.id, middle.id, last.id, final.id]);
  expect(rows[2]).toBe(middle);
  expect(rows.map((_, index) => layoutAt(index).paddingBottom)).toEqual([6, 0, 0, 13, 8]);
  expect(layoutAt(1)).toMatchObject({ joinsPrevious: false, joinsNext: true });
  expect(layoutAt(2)).toMatchObject({ joinsPrevious: true, joinsNext: true });
  expect(layoutAt(3)).toMatchObject({ joinsPrevious: true, joinsNext: false });
});

test("neighboring thoughts keep their first key and join tools in process order", () => {
  const a = conversationItemRow(thinking("a", "Checking"));
  const b = conversationItemRow(thinking("b", "More", { display_group_id: "another" }));
  const c = conversationItemRow(thinking("c", "", { redacted_count: 1 }));
  const d = conversationItemRow(thinking("d", "", { status: "error" }));
  const source = [a, blank, b, c, first, d, last, final];
  const batch = batchId(a.id);
  const folded = conversationLayout(source);
  expect(folded.rows.map(row => row.id)).toEqual([batch, final.id]);
  expect(folded.rows[0]?.toolBatch).toMatchObject({ groupIds: ["g", "another"], failures: 1 });
  const { rows, layoutAt } = conversationLayout(source, new Map([[batch, true]]));
  expect(rows.map(row => row.id)).toEqual([batch, a.id, first.id, d.id, last.id, final.id]);
  expect(rows[1]?.thinkingParts).toEqual([a.item!, b.item!, c.item!]);
  expect(rows[3]).toBe(d);
  expect(rows.map((_, index) => layoutAt(index).paddingBottom)).toEqual([6, 0, 0, 0, 13, 8]);
  expect(layoutAt(2)).toMatchObject({ joinsPrevious: true, joinsNext: true });
  expect(a.thinkingParts).toBeUndefined();
  expect(conversationLayout([a, b]).rows[0]?.thinkingParts).toHaveLength(2);
  expect(conversationLayout([a, { ...b, turnId: "next" }]).rows).toHaveLength(2);
  expect(conversationLayout([a, b].map(row => ({ ...row, turnId: "" }))).rows).toHaveLength(2);
});

test("content, questions and compaction interrupt process cards even in the same turn", () => {
  for (const item of [
    answer("progress", "Checking", { presentation: "process" }),
    answer("failed", " ", { presentation: "process", status: "error" }),
    tool("ask", "ask_user_question"), turnCompaction(),
  ]) {
    const separator = conversationItemRow(item);
    const { rows, layoutAt } = conversationLayout([first, separator, last]);
    expect(rows[1]).toBe(separator);
    expect(layoutAt(0).joinsNext).toBe(false);
    expect(layoutAt(2).joinsPrevious).toBe(false);
    const thought = conversationItemRow(thinking("note", "Checking"));
    expect(conversationLayout([thought, separator, { ...thought, id: "more" }]).rows).toHaveLength(3);
    if (item.kind === "compaction") expect([layoutAt(0).paddingBottom, layoutAt(1).paddingBottom]).toEqual([12, 12]);
  }
});

test("whitespace never connects different turns and survives without a matching neighbor", () => {
  const other = { ...last, turnId: "next" };
  const source = [blank, first, { ...blank, id: "gap" }, other, { ...blank, id: "tail", turnId: "next" }];
  expect(conversationLayout(source).rows).toEqual(source.map(row =>
    row.kind === "tool" ? { ...row, standaloneStep: true } : row));
  expect(conversationLayout([first, other]).layoutAt(0).joinsNext).toBe(false);
  expect(conversationLayout([first, blank, { ...final, turnId: "next" }]).rows).toHaveLength(3);
});

test("empty thinking and completed status take no space above the answer; files share its footer", () => {
  const source = conversationRows(detail([thinking("empty", " "), answer("text", "Done")], [
    meta("turn", { artifacts: [{ artifact_id: "file", name: "result.csv", turn_id: "turn", tool_call_id: "call" }] }),
  ]), [], []);
  expect(source.map(row => row.kind)).toEqual(["status", "message", "artifacts", "answer_meta"]);
  const { rows, layoutAt } = conversationLayout(source);
  expect(rows.map(row => row.kind)).toEqual(["message", "artifacts", "answer_meta"]);
  expect(rows.map((_, index) => layoutAt(index).paddingBottom)).toEqual([14, 12, 12]);
  const footer = rows.at(-1)!.id;
  expect(rows.map((_, index) => layoutAt(index).answerId)).toEqual([footer, footer, footer]);
});

test("without a turn ID, display groups keep tools and answer footers separate", () => {
  const group = (row: ConversationRow, groupId = "g") => ({ ...row, turnId: "", groupId });
  const footer: ConversationRow = { ...group(final), presentation: undefined, kind: "answer_meta", id: "footer" };
  const { layoutAt, rows } = conversationLayout([
    group(first), group(last), group(conversationItemRow(tool("c", "read")), "other"),
    group(conversationItemRow(answer("other-reply", "Other")), "other"), group(final), footer,
  ], new Map([[batchId(first.id), true]]));
  expect(rows[0]!.toolBatch?.groupIds).toEqual(["g"]);
  expect(layoutAt(1).joinsNext).toBe(true);
  expect(layoutAt(2).joinsNext).toBe(false);
  expect(layoutAt(4).answerId).toBeUndefined();
  expect(layoutAt(5).answerId).toBe(footer.id);
});

test("running batches open, manual folding keeps the live thought until its last chunk settles", () => {
  const active = conversationItemRow(tool("b", "exec", { status: "running" }));
  const failed = conversationItemRow(tool("b", "exec", { status: "error" }));
  const note = conversationItemRow(thinking("note", "Checking."));
  const live = conversationItemRow(thinking("more", "More", { status: "streaming" }));
  const id = batchId(first.id);
  const closed = new Map([[id, false]]);
  expect(conversationLayout([first, active]).rows.map(row => row.id)).toEqual([id, first.id, active.id]);
  expect(conversationLayout([first, active], closed).rows.map(row => row.id)).toEqual([id]);
  const after = [first, failed, note, live];
  expect(conversationLayout(after).rows.map(row => row.id)).toEqual([id, first.id, failed.id, note.id]);
  const folded = conversationLayout(after, closed).rows;
  expect(folded.map(row => row.id)).toEqual([id, note.id]);
  expect(folded[0]?.toolBatch).toMatchObject({ failures: 1, expanded: false });
  expect(folded[1]?.thinkingParts).toEqual([note.item!, live.item!]);
  const end = [first, failed, note];
  expect(conversationLayout(end).rows.map(row => row.id)).toEqual([id]);
  expect(conversationLayout(end, new Map([[id, true]])).rows.slice(1)).toEqual(end);
});

test("isolated steps, questions, and user messages never get absorbed", () => {
  const note = conversationItemRow(thinking("note", "Looking"));
  expect(conversationLayout([first]).rows).toEqual([{ ...first, standaloneStep: true }]);
  expect(conversationLayout([note]).rows).toEqual([{ ...note, standaloneStep: true }]);
  for (const separator of [
    conversationItemRow(tool("ask", "ask_user_question")),
    conversationItemRow(user("user", "Wait", { steering: true })),
    final,
  ]) {
    const rows = conversationLayout([first, note, separator, last]).rows;
    expect(rows.map(row => row.id)).toEqual([batchId(first.id), separator.id, last.id]);
    expect(rows[1]?.standaloneStep).toBeUndefined();
    expect(rows[2]?.standaloneStep).toBe(true);
  }
});

test("removing the live status keeps the user bubble spacing before any step summary", () => {
  const input = conversationItemRow(user("u", "Check"));
  const note = conversationItemRow(thinking("note", "Looking"));
  const status: ConversationRow = { id: "status", kind: "status", status: "running", turnId: "turn", groupId: "g", createdAt: 1 };
  for (const steps of [[note], [first], [note, first]]) {
    const live = conversationLayout([input, status, ...steps]);
    const done = conversationLayout([input, { ...status, status: "completed" }, ...steps]);
    expect(done.layoutAt(0).paddingBottom).toBe(live.layoutAt(0).paddingBottom);
  }
});

test("a standalone tool or thought keeps its detail key when a later step joins it", () => {
  for (const item of [first, conversationItemRow(thinking("note", "Checking"))]) {
    const single = conversationLayout([item, final]);
    expect(single.rows[0]).toEqual({ ...item, standaloneStep: true });
    expect(single.layoutAt(0).paddingBottom).toBe(4);
    const group = conversationLayout([item, last, final], new Map([[batchId(item.id), true]]));
    expect(group.rows[1]).toBe(item);
    expect(group.rows[1]?.standaloneStep).toBeUndefined();
    expect(group.batchOwners.get(item.id)).toBe(batchId(item.id));
  }
});
