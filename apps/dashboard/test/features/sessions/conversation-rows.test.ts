import { expect, test } from "bun:test";
import { sameConversationRowProps } from "../../../src/features/sessions/ConversationRows";
import { conversationItemRow, type ConversationRow } from "../../../src/features/sessions/presentation";
import { answer, tool } from "./conversation-fixture";

const open = async () => {};
const actions = { onOpenFile: open, onRevealFile: open, onOpenAttachment: open, onToggle: () => {} };
const props = (row: ConversationRow) => ({ row, expanded: false, attachmentSessionId: "s", ...actions });

test("stream ticks reuse a shared item without walking its text", () => {
  const item = answer("a", "unchanged");
  const row = conversationItemRow(item);
  Object.defineProperty(item, "text", { get() { throw new Error("read a shared message"); } });
  expect(sameConversationRowProps(props(row), props({ ...row }))).toBe(true);
});

test("a fresh copy is reusable, but changed output under the same tool id and revision is not", () => {
  const result = (content: string) => props(conversationItemRow(tool("t", "read", {
    result_block: { language: "text", content },
  })));
  expect(sameConversationRowProps(result("one"), result("one"))).toBe(true);
  expect(sameConversationRowProps(result("one"), result("two"))).toBe(false);
});

test("streaming text, delivery errors and reply metadata update independently of the row id", () => {
  const row = conversationItemRow(answer("a", "one", { status: "streaming" }));
  const next = conversationItemRow(answer("a", "two", { status: "streaming" }));
  expect(sameConversationRowProps(props(row), props(next))).toBe(false);
  expect(sameConversationRowProps(props(row), props({ ...row, error: "failed" }))).toBe(false);
  const footer = (forkable: boolean) => props({ ...row, kind: "answer_meta", item: undefined,
    answerMeta: { text: "two", createdAt: row.createdAt, forkable } });
  expect(sameConversationRowProps(footer(false), footer(true))).toBe(false);
});

test("a reused row still observes expansion, session and action changes", () => {
  const base = props(conversationItemRow(answer("a", "text")));
  for (const change of [
    { expanded: true }, { attachmentSessionId: "other" }, { forkDisabled: true }, { onFork: () => {} },
    { onToggle: () => {} }, { onOpenFile: async () => {} }, { onRevealFile: async () => {} },
    { onOpenAttachment: async () => {} },
  ]) {
    expect(sameConversationRowProps(base, { ...base, ...change })).toBe(false);
  }
});
