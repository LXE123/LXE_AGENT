import type { ConversationItem, DesktopConversationStreamPayload } from "../../api/payloads";

/**
 * Merges two copies of one item from the same source: two history reads, or two stream snapshots.
 * Their revisions share a clock. History revisions count transcript events and stream revisions
 * count display mutations, so never compare across the two; use `preferLiveItem` instead.
 */
export function mergeConversationItem(previous: ConversationItem | undefined, incoming: ConversationItem): ConversationItem {
  if (!previous) return incoming;
  const newest = previous.revision > incoming.revision ? previous : incoming;
  return mergePreferring(newest, newest === previous ? incoming : previous);
}

/** Until history records the turn's end, the live copy of each item is the current one. */
export function preferLiveItem(live: ConversationItem, saved: ConversationItem): ConversationItem {
  return mergePreferring(live, saved);
}

/** A background exec can finish between two model revisions, even after its turn has settled. */
function mergePreferring(newest: ConversationItem, other: ConversationItem): ConversationItem {
  if (newest.kind !== "tool" || other.kind !== "tool") return newest;
  if (newest.tool.name === "exec" && newest.tool.status === "running" && other.tool.status !== "running") {
    return { ...newest, tool: { ...other.tool, input_block: newest.tool.input_block ?? other.tool.input_block } };
  }
  const input = newest.tool.input_block ?? other.tool.input_block;
  const sameStatus = newest.tool.status === other.tool.status;
  const result = newest.tool.result_block ?? (sameStatus ? other.tool.result_block : undefined);
  const error = newest.tool.error_block ?? (sameStatus ? other.tool.error_block : undefined);
  const image = newest.tool.image_view ?? (sameStatus ? other.tool.image_view : undefined);
  if (input !== newest.tool.input_block || result !== newest.tool.result_block ||
    error !== newest.tool.error_block || image !== newest.tool.image_view) {
    return { ...newest, tool: { ...newest.tool, input_block: input, result_block: result, error_block: error, image_view: image } };
  }
  return newest;
}

export function mergeToolStream(previous: DesktopConversationStreamPayload | undefined, incoming: DesktopConversationStreamPayload | undefined) {
  if (!previous) return incoming;
  if (!incoming || incoming.revision < previous.revision || incoming.seq < previous.seq) return previous;
  // A full activity push at the same model revision can carry an exec snapshot.
  // Keep the accepted text and ordering, allowing only a background completion.
  if (incoming.revision === previous.revision) {
    const updates = new Map(incoming.items.map(item => [item.id, item]));
    let changed = false;
    const items = previous.items.map(item => {
      const update = updates.get(item.id);
      if (item.kind !== "tool" || item.tool.name !== "exec" || item.tool.status !== "running"
        || update?.kind !== "tool" || update.tool.status === "running") return item;
      changed = true;
      return { ...item, tool: { ...update.tool, input_block: item.tool.input_block ?? update.tool.input_block } };
    });
    return changed || incoming.seq !== previous.seq ? { ...previous, seq: incoming.seq, items } : previous;
  }
  const old = new Map(previous.items.map(item => [item.id, item]));
  return { ...incoming, items: incoming.items.map(item => mergeConversationItem(old.get(item.id), item)) };
}
