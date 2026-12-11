import type { ConversationItem } from "../../api/payloads";
import type { ConversationRow } from "./presentation";

export const processId = (row: ConversationRow): string => `process:${row.turnId || row.groupId}`;

// Decide this before building process headers so an empty thought cannot create a disclosure.
export function isInvisibleThinking(item: ConversationItem) {
  return item.kind === "thinking" && item.status !== "error" && !item.redacted_count && !item.text.trim();
}

function toolCardGroup(row: ConversationRow | undefined) {
  if (row?.kind !== "tool") return;
  const tool = row.item?.kind === "tool" ? row.item.tool : undefined;
  // Questions can turn into a standalone answer summary when the user replies.
  if (tool && tool.name !== "ask_user_question") return processId(row);
}

function rowBottomPadding(row: ConversationRow, next: ConversationRow | undefined) {
  if (row.kind === "compaction" || next?.kind === "compaction") return 12;
  // The label and the first answer line have different insets inside their rows.
  if (row.kind === "process" && toolCardGroup(next) === row.id) return 14;
  if (next?.presentation === "final" && toolCardGroup(row) === processId(next)) return 13;
  // The status control and the first text line already have vertical insets.
  if (next && row.turnId === next.turnId) {
    if ((row.kind === "process" || row.kind === "status") && next.presentation === "final") return 6;
    if (row.presentation === "final" && next.kind === "artifacts") return 14;
  }
  if (row.kind === "process" || row.presentation === "final") return 8;
  return row.presentation === "process" ? 6 : 12;
}

function isBlankTextRow(row: ConversationRow) {
  return row.item?.kind === "text" && row.item.status !== "error" && !row.item.text.trim();
}

// Only bridge whitespace within a process, after expanding or folding its rows.
function omitBlankRowsAroundTools(source: readonly ConversationRow[]) {
  const rows: ConversationRow[] = [];
  for (let i = 0; i < source.length; i++) {
    const row = source[i]!;
    rows.push(row);
    const group = row.kind === "process" ? row.id : toolCardGroup(row);
    if (!group) continue;
    let next = i + 1;
    while (next < source.length && isBlankTextRow(source[next]!) && processId(source[next]!) === group) next++;
    const following = source[next];
    if (toolCardGroup(following) === group ||
      (row.kind === "tool" && following?.presentation === "final" && processId(following) === group)) i = next - 1;
  }
  return rows;
}

// Use the full visible sequence for adjacency, even when only part of it is mounted.
export function conversationLayout(source: readonly ConversationRow[]) {
  const rows = omitBlankRowsAroundTools(source);
  const answerByTurn = new Map<string, string>();
  const answerByGroup = new Map<string, string>();
  for (const row of rows) if (row.kind === "answer_meta") {
    if (row.turnId) answerByTurn.set(row.turnId, row.id);
    answerByGroup.set(row.groupId, row.id);
  }
  const answerId = (row: ConversationRow) => row.presentation === "final" || row.kind === "artifacts" || row.kind === "answer_meta"
    ? answerByTurn.get(row.turnId) ?? answerByGroup.get(row.groupId) : undefined;

  function layoutAt(index: number) {
    const row = rows[index]!;
    const next = rows[index + 1];
    const group = toolCardGroup(row);
    const joinsPrevious = group !== undefined && group === toolCardGroup(rows[index - 1]);
    const joinsNext = group !== undefined && group === toolCardGroup(next);
    return {
      joinsPrevious, joinsNext,
      paddingBottom: joinsNext ? 0 : rowBottomPadding(row, next),
      answerId: answerId(row),
    };
  }

  return { rows, layoutAt };
}
