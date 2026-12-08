import type {
  DesktopConversationActivityPayload,
  DesktopConversationStreamBatch,
  DesktopConversationStreamPayload,
  DesktopConversationTurnPayload,
} from "../../api/payloads";

export type StreamBatchApplyResult =
  | { status: "applied"; activity: DesktopConversationActivityPayload }
  | { status: "ignored"; activity: DesktopConversationActivityPayload }
  | { status: "gap"; activity: DesktopConversationActivityPayload };

function applyToTurn(
  turn: DesktopConversationTurnPayload,
  batch: DesktopConversationStreamBatch,
): { status: StreamBatchApplyResult["status"]; turn: DesktopConversationTurnPayload } {
  if (turn.turn_id !== batch.turn_id) return { status: "ignored", turn };
  const currentSeq = turn.stream?.seq ?? 0;
  if (batch.seq <= currentSeq) return { status: "ignored", turn };
  if (batch.seq !== currentSeq + 1) return { status: "gap", turn };

  const items = new Map(turn.stream?.items.map(item => [item.id, item]));
  let revision = turn.stream?.revision ?? 0;
  let persisted = turn.stream?.persisted_revision;
  let state = turn.stream?.state ?? "delta";
  let metrics = turn.stream?.display_metrics;
  for (const mutation of batch.mutations) {
    const next = mutation.kind === "item_upsert" ? mutation.item.revision : mutation.revision;
    if (!Number.isSafeInteger(next) || next <= revision) return { status: "gap", turn };
    revision = next;
    if (mutation.kind === "item_upsert") {
      const item = mutation.item;
      const previous = items.get(item.id);
      if ((item.turn_id && item.turn_id !== turn.turn_id) || (previous && previous.kind !== item.kind)) return { status: "gap", turn };
      items.set(item.id, item);
    } else if (mutation.kind === "item_delta") {
      const item = items.get(mutation.item_id);
      if (!item || (item.kind !== "thinking" && item.kind !== "text") || !mutation.delta) return { status: "gap", turn };
      items.set(item.id, { ...item, text: item.text + mutation.delta, revision });
    } else {
      if (mutation.persisted_revision !== undefined && mutation.persisted_revision < (persisted ?? 0)) return { status: "gap", turn };
      persisted = mutation.persisted_revision ?? persisted;
      state = mutation.state;
      metrics = mutation.display_metrics;
    }
  }
  if (!metrics) return { status: "gap", turn };
  const stream: DesktopConversationStreamPayload = { seq: batch.seq, revision, state, items: [...items.values()],
    display_metrics: metrics, ...(persisted !== undefined ? { persisted_revision: persisted } : {}) };
  return { status: "applied", turn: { ...turn, stream } };
}

export function applyDesktopStreamBatch(
  activity: DesktopConversationActivityPayload,
  batch: DesktopConversationStreamBatch,
): StreamBatchApplyResult {
  if (activity.session_id !== batch.session_id) return { status: "ignored", activity };
  const candidates = [activity.active, activity.latest, ...activity.queued].filter(
    (turn): turn is DesktopConversationTurnPayload => Boolean(turn && turn.turn_id === batch.turn_id),
  );
  if (!candidates.length) return { status: "gap", activity };
  const result = applyToTurn(candidates[0]!, batch);
  if (result.status !== "applied") return { status: result.status, activity };
  const replace = (turn: DesktopConversationTurnPayload | null) =>
    turn?.turn_id === batch.turn_id ? result.turn : turn;
  return {
    status: "applied",
    activity: {
      ...activity,
      active: replace(activity.active),
      latest: replace(activity.latest),
      queued: activity.queued.map((turn) => replace(turn)!),
    },
  };
}
