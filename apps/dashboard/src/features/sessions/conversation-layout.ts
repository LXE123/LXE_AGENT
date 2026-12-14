import type { ConversationItem } from "../../api/payloads";
import { displayToolStep, summarizeTools, toolOperationPresentation, turnKey, type DisplayToolStep } from "./conversation";
import { deduplicateImageReads, rowImageView, type ImageView } from "./image-view-groups";
import type { ConversationRow, ThinkingItem } from "./presentation";

// Empty thinking must not create a disclosure or split neighboring tools.
export function isInvisibleThinking(item: ConversationItem) {
  return item.kind === "thinking" && item.status !== "error" && !item.redacted_count && !item.text.trim();
}

type ThoughtRow = ConversationRow & { item: ThinkingItem };

function isThinkingRow(row: ConversationRow | undefined): row is ThoughtRow {
  return row?.kind === "message" && row.item?.kind === "thinking";
}

function processCardGroup(row: ConversationRow | undefined) {
  if (isThinkingRow(row)) return turnKey(row);
  if (row?.kind !== "tool") return;
  const tool = row.item?.kind === "tool" ? row.item.tool : undefined;
  // Questions can turn into a standalone answer summary when the user replies.
  if (tool && tool.name !== "ask_user_question") return turnKey(row);
}

function rowBottomPadding(row: ConversationRow, next: ConversationRow | undefined) {
  // A finished turn loses its status row. Keep the preceding bubble's height stable.
  if (row.item?.kind === "user") return 12;
  if (row.kind === "compaction" || next?.kind === "compaction") return 12;
  if (row.standaloneStep && next?.presentation === "final") return 4;
  if (row.kind === "tool_batch" && next?.presentation === "final") return 10;
  if (row.kind === "tool_batch" || next?.kind === "tool_batch" || row.standaloneStep || next?.standaloneStep) return 6;
  if (next?.presentation === "final" && processCardGroup(row) === turnKey(next)) return 13;
  if (next && row.turnId === next.turnId) {
    if (row.kind === "status" && next.presentation === "final") return 6;
    if (row.presentation === "final" && next.kind === "artifacts") return 14;
  }
  if (row.kind === "status" || row.presentation === "final") return 8;
  return row.presentation === "process" ? 6 : 12;
}

function isBlankTextRow(row: ConversationRow) {
  return row.item?.kind === "text" && row.item.status !== "error" && !row.item.text.trim();
}

function liveStatus(row: ConversationRow | undefined, group: string | undefined) {
  if (row?.kind === "status" && (row.status === "running" || row.status === "stopping") && turnKey(row) === group) return row;
}

// A provider can finish several summaries during one thinking phase. Only the
// trailing preview stays live across those boundaries. Older streams may lack a phase.
function thinkingStatus(row: ThoughtRow, turn: ConversationRow | undefined, next: ConversationRow | undefined) {
  if (!turn || row.item.status === "error") return row.item.status;
  const key = turnKey(row);
  if (turnKey(turn) !== key) return row.item.status;
  if (!liveStatus(turn, key)) return "completed";
  if (!turn.phase) return row.item.status;
  const latest = !next || next.kind === "answer_meta" || turnKey(next) !== key;
  return latest && turn.phase === "thinking" ? "streaming" : "completed";
}

// Keep the first thought's row key as later parts stream in. Only group visible
// neighbors in the same process, never the underlying transcript items.
function groupProcessCards(source: readonly ConversationRow[]) {
  const rows: ConversationRow[] = [];
  const progress = new Map<string, { row: ConversationRow; after: number }>();
  let turn: ConversationRow | undefined;
  let merged: (ConversationRow & { thinkingParts: ThinkingItem[] }) | undefined;
  for (let i = 0; i < source.length; i++) {
    const row = source[i]!;
    const previous = rows.at(-1);
    const group = row.kind === "status" ? turnKey(row) : processCardGroup(row);
    if (row.kind === "status") turn = row;
    let next = i + 1;
    if (group) {
      while (next < source.length && isBlankTextRow(source[next]!) && turnKey(source[next]!) === group) next++;
    }
    const following = source[next];
    if (isThinkingRow(row)) {
      const status = thinkingStatus(row, turn, following);
      if (isThinkingRow(previous) && group === turnKey(previous)) {
        if (!merged) {
          merged = { ...previous, thinkingParts: [previous.item] };
          rows[rows.length - 1] = merged;
        }
        merged.thinkingParts.push(row.item);
        if (merged.status !== "error") merged.status = status;
      } else {
        merged = undefined;
        rows.push(status === row.status ? row : { ...row, status });
      }
    } else {
      merged = undefined;
      // Keep source order for unread tracking. Only live status follows the turn's content.
      if (liveStatus(row, group)) progress.set(turnKey(row), { row, after: rows.length });
      else if (row.kind !== "status" || row.status !== "completed") rows.push(row);
    }
    const active = progress.size ? progress.get(turnKey(row)) : undefined;
    if (active && row.kind !== "answer_meta" && !isBlankTextRow(row)) active.after = rows.length;
    if (!group) continue;
    if (processCardGroup(following) === group ||
      (row.kind !== "status" && following?.presentation === "final" && turnKey(following) === group)) i = next - 1;
  }
  // Insert from the end so offsets for earlier turns remain valid.
  for (const { row, after } of [...progress.values()].reverse()) rows.splice(after, 0, row);
  return rows;
}

export const batchId = (firstId: string) => `tool-batch:${firstId}`;

// An active run gets a disclosure from its first step. Once the next message
// arrives, it reverts to the usual summary or standalone card with the same keys.
function groupSteps(source: readonly ConversationRow[], choices: ReadonlyMap<string, boolean>) {
  const rows: ConversationRow[] = [];
  const batchOwners = new Map<string, string>();
  for (let i = 0; i < source.length;) {
    const first = source[i]!;
    const group = processCardGroup(first);
    const next = source[i + 1];
    if (!group || (processCardGroup(next) !== group && !liveStatus(next, group))) {
      // Keep the same row key and open details if a tool or thought later joins a group.
      const image = rowImageView(first);
      rows.push(group ? { ...first, standaloneStep: true,
        ...(image && { imageSelection: { views: [image], index: 0 } }) } : first);
      i++;
      continue;
    }
    const id = batchId(first.id);
    const start = i;
    const steps: DisplayToolStep[] = [];
    let current: DisplayToolStep | undefined;
    const images: ImageView[] = [];
    const liveThoughts: ConversationRow[] = [];
    let thinkingErrors = 0;
    const groupIds = new Set<string>();
    while (processCardGroup(source[i]) === group) {
      const row = source[i++]!;
      if (row.item?.kind === "tool") {
        const step = displayToolStep(row.item.tool, row.status);
        steps.push(step);
        if (step.status === "running") current = step;
      }
      const image = rowImageView(row);
      if (image) images.push(image);
      if (isThinkingRow(row)) {
        const parts = row.thinkingParts ?? [row.item];
        if (row.status === "streaming") liveThoughts.push(row);
        if (row.status === "error") thinkingErrors++;
        for (const part of parts) groupIds.add(part.display_group_id);
      }
      groupIds.add(row.groupId);
      batchOwners.set(row.id, id);
    }
    const progress = liveStatus(source[i], group);
    const summary = summarizeTools(steps);
    const expanded = choices.get(id) ?? (!!progress || summary.running || liveThoughts.length > 0);
    rows.push({ id, kind: "tool_batch", presentation: "process", groupId: first.groupId,
      turnId: first.turnId, createdAt: first.createdAt, toolBatch: {
        ...summary, failures: summary.failures + thinkingErrors, expanded, groupIds: [...groupIds], images, progress,
        currentTool: progress?.phase === "running_tool" && current ? toolOperationPresentation(current, true) : undefined,
      } });
    if (expanded) {
      // A single ordered list covers the entire run, including reads separated by thoughts.
      let index = 0;
      for (let j = start; j < i; j++) {
        const row = source[j]!;
        rows.push(rowImageView(row) ? { ...row, imageSelection: { views: images, index: index++ } } : row);
      }
    } else if (i - start > 1) {
      rows.push(...liveThoughts);
    }
    if (progress) i++;
  }
  return { rows, batchOwners };
}

// Use the full visible sequence for adjacency, even when only part of it is mounted.
export function conversationLayout(source: readonly ConversationRow[], choices: ReadonlyMap<string, boolean> = new Map()) {
  // Deduplicate image reads before finding adjacent thoughts and forming batches.
  const { rows, batchOwners } = groupSteps(groupProcessCards(deduplicateImageReads(source)), choices);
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
    const group = processCardGroup(row);
    const joinsPrevious = group !== undefined && group === processCardGroup(rows[index - 1]);
    const joinsNext = group !== undefined && group === processCardGroup(next);
    return {
      joinsPrevious, joinsNext,
      paddingBottom: joinsNext ? 0 : rowBottomPadding(row, next),
      answerId: answerId(row),
    };
  }

  return { rows, layoutAt, batchOwners };
}
