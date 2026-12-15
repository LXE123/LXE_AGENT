import type { ConversationItem, ConversationTurnMeta, DesktopConversationActivityPayload, DesktopConversationSendPayload,
  DesktopConversationTurnPayload, DesktopInputAttachmentPayload, SessionArtifactPayload, SessionDetailPayload } from "../../api/payloads";
import { compactionBoundaries, isTimelineCompaction, restoreCompactionRows, type CompactionBoundary } from "./compaction-markers";
import { isInvisibleThinking } from "./conversation-layout";
import { turnKey, type summarizeTools, type toolOperationPresentation } from "./conversation";
import { preferLiveItem } from "./tool-state";
import { isSettled } from "./model";
import type { ImageSelection, ImageView } from "./image-view-groups";

export interface PendingMessage {
  pendingId: string; sessionId: string; text: string; createdAt: number;
  attachments: DesktopInputAttachmentPayload[];
  turnId?: string; messageId?: string; steering?: boolean; error?: string; draftKey?: string;
}
export type ThinkingItem = Extract<ConversationItem, { kind: "thinking" }>;
export interface ConversationProgress {
  status?: string; phase?: string; startedAt?: number; elapsedMs?: number;
}
export interface ConversationRow extends ConversationProgress {
  id: string; groupId: string; turnId: string; createdAt: number;
  kind: "message" | "tool" | "tool_batch" | "status" | "artifacts" | "answer_meta" | "compaction";
  item?: ConversationItem;
  hidden?: boolean;
  presentation?: "process" | "final";
  answerMeta?: { text: string; createdAt: number; forkable?: boolean };
  imageSelection?: ImageSelection;
  standaloneStep?: boolean;
  toolBatch?: ReturnType<typeof summarizeTools> & {
    expanded: boolean; groupIds: string[]; images: readonly ImageView[];
    progress?: ConversationProgress; currentTool?: ReturnType<typeof toolOperationPresentation>;
  };
  thinkingParts?: readonly ThinkingItem[];
  forkable?: boolean; error?: string; artifacts?: SessionArtifactPayload[];
}
type History = Pick<SessionDetailPayload, "items" | "turns">;
interface TurnRows {
  content: ConversationRow[];
  rows: ConversationRow[];
  start: number;
}
export interface ConversationHistoryProjection {
  source: History;
  byId: Map<string, ConversationRow>;
  users: Map<string, ConversationRow>;
  turns: Map<string, ConversationTurnMeta>;
  groups: Map<string, TurnRows>;
  compactions: CompactionBoundary[];
  rows: ConversationRow[];
}

export function conversationItemRow(item: ConversationItem): ConversationRow {
  const processItem = item.kind === "thinking" || item.kind === "tool" || (item.kind === "compaction" && !!item.turn_id);
  return { id: item.id, groupId: item.display_group_id, turnId: item.turn_id ?? "", createdAt: item.created_at, item,
    kind: item.kind === "tool" || item.kind === "compaction" ? item.kind : "message",
    ...(isInvisibleThinking(item) ? { hidden: true } : {}),
    presentation: item.kind === "text" ? item.presentation : processItem ? "process" : undefined,
    status: "status" in item ? item.status : item.kind === "user" ? "saved" : undefined };
}

function decorate(content: ConversationRow[], meta?: ConversationTurnMeta): TurnRows {
  const first = content[0]!;
  const start = content.reduce((earliest, row) => Math.min(earliest, row.createdAt), first.createdAt);
  // A saved exec may only describe when it yielded. After the turn ends,
  // only a current task snapshot can confirm that it is still running.
  const rows = isSettled(meta?.status) ? content.map(row =>
    row.item?.kind === "tool" && row.item.tool.name === "exec" && row.item.tool.status === "running"
      ? { ...row, status: "unconfirmed" } : row) : [...content];
  const base = { turnId: first.turnId, groupId: first.groupId, createdAt: first.createdAt };
  if (meta?.status && meta.status !== "queued") {
    const status: ConversationRow = { ...base, id: `status:${meta.turn_id}`, kind: "status", status: meta.status,
      phase: meta.phase, elapsedMs: meta.elapsed_ms ?? undefined, startedAt: meta.started_at, forkable: meta.forkable };
    rows.splice(first.item?.kind === "user" && !first.item.steering ? 1 : 0, 0, status);
  }
  const tail = content.at(-1)!;
  const files = new Map(meta?.artifacts.map(file => [file.artifact_id, file]));
  if (files.size) rows.push({ ...base, groupId: tail.groupId, id: `artifacts:${turnKey(tail)}`, kind: "artifacts", artifacts: [...files.values()] });
  const finals = content.filter(row => row.item?.kind === "text" && row.presentation === "final");
  const text = finals.flatMap(row => row.item?.kind === "text" && row.item.text.trim() ? [row.item.text] : []).join("\n\n");
  if (text || meta?.forkable || (files.size && meta?.status === "completed")) {
    const answer = finals.at(-1) ?? tail;
    rows.push({ ...base, groupId: answer.groupId, createdAt: answer.createdAt, id: `answer-meta:${turnKey(tail)}`, kind: "answer_meta",
      answerMeta: { text, createdAt: answer.createdAt, ...(meta?.forkable ? { forkable: true } : {}) } });
  }
  return { content, rows, start };
}

function publishRows(groups: Map<string, TurnRows>, boundaries: CompactionBoundary[]) {
  const rows = [...groups.values()].sort((a, b) => a.start - b.start).flatMap(group => group.rows);
  return restoreCompactionRows(rows, boundaries).filter(row => !row.hidden);
}

export function projectConversationHistory(source: History): ConversationHistoryProjection {
  const raw = source.items.map(conversationItemRow);
  const compactions = compactionBoundaries(raw);
  const turns = new Map(source.turns.map(turn => [turn.turn_id, turn]));
  const buckets = new Map<string, ConversationRow[]>();
  for (const row of raw) {
    if (isTimelineCompaction(row)) continue;
    const key = turnKey(row);
    const bucket = buckets.get(key) ?? [];
    bucket.push(row);
    buckets.set(key, bucket);
  }
  const groups = new Map([...buckets].map(([key, rows]) => [key, decorate(rows, turns.get(rows[0]!.turnId))]));
  const users = new Map<string, ConversationRow>();
  for (const row of raw) {
    if (row.item?.kind !== "user") continue;
    if (row.item.client_message_id) users.set(row.item.client_message_id, row);
    if (row.item.message_id) users.set(row.item.message_id, row);
  }
  return { source, turns, groups, users, byId: new Map(raw.map(row => [row.id, row])), compactions, rows: publishRows(groups, compactions) };
}

function userRow(turnId: string, groupId: string, input: { text: string; client_message_id?: string; message_id?: string;
  attachments?: DesktopInputAttachmentPayload[] }, createdAt: number, status: string, steering = false) {
  const item: ConversationItem = { kind: "user", id: `user:${input.client_message_id || input.message_id}`, display_group_id: groupId,
    turn_id: turnId, created_at: createdAt, revision: 0, text: input.text, client_message_id: input.client_message_id,
    message_id: input.message_id, attachments: input.attachments, steering };
  return { ...conversationItemRow(item), status };
}

/** Shared IDs anchor live-only blocks among saved steering inputs and earlier attempts. */
function mergeStreamRows(saved: ConversationRow[], items: ConversationItem[], turnId: string) {
  const byId = new Map(saved.map(row => [row.id, row]));
  const preceding = new Map<string, ConversationRow[]>();
  const replacements = new Map<string, ConversationRow>();
  let unpersisted: ConversationRow[] = [];
  for (const item of items) {
    const row = byId.get(item.id);
    if (!row) {
      unpersisted.push(conversationItemRow(item.turn_id ? item : { ...item, turn_id: turnId }));
      continue;
    }
    if (unpersisted.length) preceding.set(item.id, unpersisted);
    unpersisted = [];
    const merged = preferLiveItem(item, row.item!);
    if (merged !== row.item) replacements.set(item.id, { ...conversationItemRow(merged), turnId, groupId: row.groupId });
  }
  return saved.flatMap(row => [...preceding.get(row.id) ?? [], replacements.get(row.id) ?? row]).concat(unpersisted);
}

export function composeConversationRows(projection: ConversationHistoryProjection, live: DesktopConversationTurnPayload[], pending: PendingMessage[]): ConversationRow[] {
  if (!live.length && !pending.length) return projection.rows;
  const groups = new Map(projection.groups);
  const metadata = new Map(projection.turns);
  // Unread steering can become a queued turn of its own before the original receipt arrives.
  const inputTurns = new Map(live.map(turn => [turn.client_message_id, turn.turn_id]));
  for (const turn of live) {
    const key = `turn:${turn.turn_id}`;
    const saved = groups.get(key)?.content ?? [];
    const groupId = saved[0]?.groupId ?? `live:${turn.turn_id}`;
    const created = turn.created_at ?? turn.started_at;
    const meta = metadata.get(turn.turn_id);
    const state = isSettled(meta?.status) ? meta!.status! : turn.state;
    const rows = mergeStreamRows(saved, turn.stream?.items ?? [], turn.turn_id);
    const userIndex = rows.findIndex(row => row.item?.kind === "user" && !row.item.steering);
    if (userIndex < 0) rows.unshift(userRow(turn.turn_id, groupId, turn, created, state));
    else if (state === "queued") rows[userIndex] = { ...rows[userIndex]!, status: state };
    // Both the stream and the steering notification can precede the send receipt.
    // Attach the pending input to its existing row before publishing any virtual list keys.
    if (pending.length || turn.steering?.length) {
      for (const { item } of rows) {
        if (item?.kind === "user" && item.client_message_id) inputTurns.set(item.client_message_id, turn.turn_id);
      }
    }
    for (const input of turn.steering ?? []) {
      if (state === "completed" || inputTurns.has(input.client_message_id)) continue;
      inputTurns.set(input.client_message_id, turn.turn_id);
      rows.push(userRow(turn.turn_id, groupId, input, input.created_at, isSettled(state) ? state : "steering", true));
    }
    const liveMeta: ConversationTurnMeta = { ...meta, turn_id: turn.turn_id, status: state, revision: turn.stream?.revision ?? 0,
      started_at: turn.started_at || meta?.started_at, phase: turn.stream?.display_metrics.phase ?? meta?.phase,
      elapsed_ms: turn.settled_at && turn.started_at ? turn.settled_at - turn.started_at : meta?.elapsed_ms ?? turn.stream?.display_metrics.elapsed_ms ?? null,
      artifacts: meta?.artifacts ?? [] };
    metadata.set(turn.turn_id, liveMeta);
    groups.set(key, decorate(rows, liveMeta));
  }
  for (const send of pending) {
    const id = `user:${send.pendingId}`;
    const saved = projection.users.get(send.pendingId) ?? projection.byId.get(id);
    const turnId = saved?.turnId || inputTurns.get(send.pendingId) || send.turnId || "";
    const newRow = userRow(turnId, saved?.groupId ?? `pending:${send.pendingId}`,
      { ...send, client_message_id: send.pendingId, message_id: send.messageId }, send.createdAt,
      send.error ? "error" : send.steering ? "steering" : send.turnId ? "accepted" : "sending", send.steering);
    const key = turnKey(newRow);
    const rows = [...groups.get(key)?.content ?? []];
    const index = rows.findIndex(row => row.id === (saved?.id ?? id) || row.item?.kind === "user" && row.item.client_message_id === send.pendingId);
    const existing = rows[index];
    if (existing?.item?.kind === "user") {
      const attachments = new Map([...send.attachments, ...existing.item.attachments ?? []].map(file => [file.attachment_id, file]));
      rows[index] = { ...existing, item: { ...existing.item, attachments: [...attachments.values()] },
        ...(send.error ? { error: send.error, status: "error" } : {}) };
    } else rows.push({ ...newRow, error: send.error });
    groups.set(key, decorate(rows, metadata.get(turnId)));
  }
  return publishRows(groups, projection.compactions);
}

export function conversationRows(detail: History, live: DesktopConversationTurnPayload[], pending: PendingMessage[]) {
  return composeConversationRows(projectConversationHistory(detail), live, pending);
}

export function acknowledgeConversationSend(current: DesktopConversationActivityPayload | undefined, result: DesktopConversationSendPayload, pendingMessage: PendingMessage): DesktopConversationActivityPayload {

  if (result.state === "steered") return current ?? { session_id: result.session_id, active: null, latest: null, queued: [] };
  const optimisticTurn: DesktopConversationTurnPayload = {
    turn_id: result.turn_id,
    message_id: result.message_id,
    client_message_id: pendingMessage.pendingId,
    created_at: pendingMessage.createdAt,
    text: pendingMessage.text,
    ...(pendingMessage.attachments.length ? { attachments: pendingMessage.attachments } : {}),
    state: result.state,
    started_at: 0,
    user_persisted_at: 0,
    settled_at: 0,
  };
  const activity = current ?? {
    session_id: result.session_id,
    active: null,
    queued: [],
    latest: null,
  };
  if ([activity.active, activity.latest, ...activity.queued].some((turn) => turn?.turn_id === result.turn_id)) return activity;
  if (result.state === "running") {
    return {
      ...activity,
      active: optimisticTurn,
      queued: activity.queued.filter((turn) => turn.turn_id !== result.turn_id),
    };
  }
  return {
    ...activity,
    queued: activity.queued.some((turn) => turn.turn_id === result.turn_id)
      ? activity.queued
      : [...activity.queued, optimisticTurn],
  };

}
