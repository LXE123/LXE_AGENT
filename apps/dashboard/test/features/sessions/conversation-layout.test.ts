import { expect, test } from "bun:test";
import { conversationLayout } from "../../../src/features/sessions/conversation-layout";
import { conversationItemRow, conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { processHeaders, visibleProcessRows } from "../../../src/features/sessions/process";
import { answer, detail, meta, thinking, tool } from "./conversation-fixture";
import { turnCompaction } from "./compaction-fixture-data";

const first = conversationItemRow(tool("a", "read"));
const last = conversationItemRow(tool("b", "exec"));
const blank = conversationItemRow(answer("empty", " \n", { presentation: "process" }));
const final = conversationItemRow(answer("reply", "Done"));

test("only visible neighbors determine tool joins and padding after process folding", () => {
  const middle = conversationItemRow(tool("middle", "write"));
  const source = [blank, first, { ...blank, id: "gap" }, { ...blank, id: "gap2" }, middle, last, { ...blank, id: "tail" }, final];
  const headers = processHeaders(source);
  const expanded = visibleProcessRows(source, headers, new Map([["process:turn", { status: "completed", expanded: true }]]));
  const { rows, layoutAt } = conversationLayout(expanded);
  expect(rows.map(row => row.id)).toEqual(["process:turn", first.id, middle.id, last.id, final.id]);
  expect(rows[2]).toBe(middle);
  expect(rows.map((_, index) => layoutAt(index).paddingBottom)).toEqual([14, 0, 0, 13, 8]);
  expect(layoutAt(1)).toMatchObject({ joinsPrevious: false, joinsNext: true });
  expect(layoutAt(2)).toMatchObject({ joinsPrevious: true, joinsNext: true });
  expect(layoutAt(3)).toMatchObject({ joinsPrevious: true, joinsNext: false });

  const collapsed = conversationLayout(visibleProcessRows(source, headers, new Map()));
  expect(collapsed.rows.map(row => row.id)).toEqual(["process:turn", final.id]);
  expect(collapsed.layoutAt(0).paddingBottom).toBe(6);
});

test("content, questions and compaction interrupt tool cards even in the same turn", () => {
  for (const item of [
    answer("progress", "Checking", { presentation: "process" }),
    answer("failed", " ", { presentation: "process", status: "error" }),
    thinking("note", "Checking"), thinking("hidden", "", { redacted_count: 1 }),
    tool("ask", "ask_user_question"), turnCompaction(),
  ]) {
    const separator = conversationItemRow(item);
    const { rows, layoutAt } = conversationLayout([first, separator, last]);
    expect(rows[1]).toBe(separator);
    expect(layoutAt(0).joinsNext).toBe(false);
    expect(layoutAt(2).joinsPrevious).toBe(false);
    if (item.kind === "compaction") expect([layoutAt(0).paddingBottom, layoutAt(1).paddingBottom]).toEqual([12, 12]);
  }
});

test("whitespace never connects different turns and survives without a matching neighbor", () => {
  const other = { ...last, turnId: "next" };
  const source = [blank, first, { ...blank, id: "gap" }, other, { ...blank, id: "tail", turnId: "next" }];
  expect(conversationLayout(source).rows).toEqual(source);
  expect(conversationLayout([first, other]).layoutAt(0).joinsNext).toBe(false);
  expect(conversationLayout([first, blank, { ...final, turnId: "next" }]).rows).toHaveLength(3);
});

test("empty thinking disappears before headers, and the answer and files share their footer", () => {
  const rows = conversationRows(detail([thinking("empty", " "), answer("text", "Done")], [
    meta("turn", { artifacts: [{ artifact_id: "file", name: "result.csv", turn_id: "turn", tool_call_id: "call" }] }),
  ]), [], []);
  expect(processHeaders(rows)).toHaveLength(0);
  expect(rows.map(row => row.kind)).toEqual(["status", "message", "artifacts", "answer_meta"]);
  const { layoutAt } = conversationLayout(rows);
  expect(rows.map((_, index) => layoutAt(index).paddingBottom)).toEqual([6, 14, 12, 12]);
  const footer = rows.at(-1)!.id;
  expect(rows.map((_, index) => layoutAt(index).answerId)).toEqual([undefined, footer, footer, footer]);
});

test("without a turn ID, display groups keep tools and answer footers separate", () => {
  const group = (row: ConversationRow, groupId = "g") => ({ ...row, turnId: "", groupId });
  const footer: ConversationRow = { ...group(final), presentation: undefined, kind: "answer_meta", id: "footer" };
  const { layoutAt } = conversationLayout([
    group(first), group(last), group(conversationItemRow(tool("c", "read")), "other"),
    group(conversationItemRow(answer("other-reply", "Other")), "other"), group(final), footer,
  ]);
  expect(layoutAt(0).joinsNext).toBe(true);
  expect(layoutAt(1).joinsNext).toBe(false);
  expect(layoutAt(3).answerId).toBeUndefined();
  expect(layoutAt(4).answerId).toBe(footer.id);
});
