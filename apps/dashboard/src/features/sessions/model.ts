import { mergeConversationItem } from "./tool-state";
import type {
  SessionDetailPayload,
  SessionListPayload,
  ConversationItem,
  ConversationTurnMeta,
  MessagesPagePayload,
  SessionPayload,
  SessionSummaryPayload,
} from "../../api/payloads";

export const EMPTY_SESSION_SUMMARY: SessionSummaryPayload = {
  total_sessions: 0,
  tool_call_count: 0,
  token_count: 0
};

export function normalizeSessionList(payload: SessionListPayload, pageSize: number): SessionListPayload {
  const summary = payload.summary || EMPTY_SESSION_SUMMARY;
  return {
    ...payload,
    items: Array.isArray(payload.items) ? payload.items : [],
    total: Math.max(0, Number(payload.total) || 0),
    limit: Math.max(1, Number(payload.limit) || pageSize),
    offset: Math.max(0, Number(payload.offset) || 0),
    summary: {
      total_sessions: Math.max(0, Number(summary.total_sessions) || 0),
      tool_call_count: Math.max(0, Number(summary.tool_call_count) || 0),
      token_count: Math.max(0, Number(summary.token_count) || 0)
    }
  };
}

export function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}...${value.slice(-4)}` : value;
}

export function groupSidebarSessions(
  sessions: SessionPayload[],
  searching: boolean,
): { pinned: SessionPayload[]; recent: SessionPayload[] } {
  if (searching) return { pinned: [], recent: sessions };
  return {
    pinned: sessions.filter((session) => session.pinned_at > 0),
    recent: sessions.filter((session) => session.pinned_at <= 0),
  };
}

export const CONVERSATION_GROUP_BUDGET = 60;
export const CONVERSATION_BYTE_BUDGET = 16 * 1024 * 1024;
export const pageGroups = (page: SessionDetailPayload): string[] => page.messages_page.group_cursors
  ?? [...new Set(page.items.map(item => item.display_group_id))];

function retainedTurns(items: ConversationItem[], turns: ConversationTurnMeta[]) {
  const ids = new Set(items.map(item => item.turn_id));
  return turns.filter(turn => ids.has(turn.turn_id));
}

/** The cursor list also includes groups whose contents were entirely internal. */
function mergePage(base: SessionDetailPayload, current: SessionDetailPayload, incoming: SessionDetailPayload,
  groups: string[], paging: Partial<MessagesPagePayload>): SessionDetailPayload {
  const byId = new Map(current.items.map(item => [item.id, item]));
  // Insert previously loaded items at their next shared anchor. A stale page may
  // omit a steering message between two generations whose IDs it already knows.
  const incomingIds = new Set(incoming.items.map(item => item.id));
  const before = new Map<string, ConversationItem[]>();
  let remaining: ConversationItem[] = [];
  for (const item of current.items) {
    if (!incomingIds.has(item.id)) remaining.push(item);
    else if (remaining.length) {
      before.set(item.id, remaining);
      remaining = [];
    }
  }
  const ordered = incoming.items.flatMap(item => [...before.get(item.id) ?? [], mergeConversationItem(byId.get(item.id), item)]);
  const itemsByGroup = new Map<string, ConversationItem[]>();
  for (const merged of ordered.concat(remaining)) {
    const bucket = itemsByGroup.get(merged.display_group_id) ?? [];
    bucket.push(merged);
    itemsByGroup.set(merged.display_group_id, bucket);
  }
  const items = groups.flatMap(group => itemsByGroup.get(group) ?? []);
  const turns = new Map(current.turns.map(turn => [turn.turn_id, turn]));
  for (const turn of incoming.turns) {
    const previous = turns.get(turn.turn_id);
    if (previous && (turn.revision < previous.revision ||
      isSettled(previous.status) && !isSettled(turn.status) ||
      turn.revision === previous.revision && (turn.persisted_revision ?? 0) < (previous.persisted_revision ?? 0))) continue;
    turns.set(turn.turn_id, turn);
  }
  return { ...base, items, turns: retainedTurns(items, [...turns.values()]),
    messages_page: { ...base.messages_page, ...paging, group_cursors: groups } };
}

export function isSettled(status: ConversationTurnMeta["status"] | undefined) {
  return status === "completed" || status === "error" || status === "cancelled";
}

export function mergeLatestConversationWindow(current: SessionDetailPayload | undefined, latest: SessionDetailPayload,
  following = false): SessionDetailPayload {
  if (!current || current.session.session_id !== latest.session.session_id) return latest;
  const loaded = pageGroups(current), tail = pageGroups(latest);
  if (!loaded.length) return latest;
  if (!tail.length) return latest.messages_page.total === 0 ? latest : current;
  const overlap = tail.find(id => loaded.includes(id));
  if (overlap === undefined) {
    if (following) return latest;
    return { ...current, session: latest.session, has_forkable_turn: latest.has_forkable_turn,
      context_display: latest.context_display, context_reset_at: latest.context_reset_at, latest_turn_usage: latest.latest_turn_usage,
      messages_page: { ...current.messages_page, total: latest.messages_page.total, has_next: true, next_cursor: current.messages_page.newest_cursor } };
  }
  const prefix = loaded.slice(0, loaded.indexOf(overlap));
  const groups = [...prefix, ...tail.slice(tail.indexOf(overlap))];
  return mergePage(latest, current, latest, groups, { oldest_cursor: current.messages_page.oldest_cursor,
    previous_cursor: current.messages_page.previous_cursor, has_previous: current.messages_page.has_previous });
}

/** Keep the latest page independently usable when the reading window is detached. */
export function refreshLatestPage(current: SessionDetailPayload | undefined, latest: SessionDetailPayload) {
  const page = current ? mergePage(latest, current, latest, pageGroups(latest), {}) : latest;
  return boundConversationWindow(page);
}

export function prependConversationWindow(current: SessionDetailPayload, earlier: SessionDetailPayload): SessionDetailPayload {
  if (current.session.session_id !== earlier.session.session_id) return current;
  const groups = [...new Set([...pageGroups(earlier), ...pageGroups(current)])];
  return mergePage(current, current, earlier, groups, { oldest_cursor: groups[0] ?? null,
    previous_cursor: earlier.messages_page.previous_cursor, has_previous: earlier.messages_page.has_previous });
}

export function appendConversationWindow(current: SessionDetailPayload, later: SessionDetailPayload): SessionDetailPayload {
  if (current.session.session_id !== later.session.session_id) return current;
  const groups = [...new Set([...pageGroups(current), ...pageGroups(later)])];
  return mergePage(current, current, later, groups, { newest_cursor: groups.at(-1) ?? null,
    total: later.messages_page.total, next_cursor: later.messages_page.next_cursor, has_next: later.messages_page.has_next });
}

/** Evict only whole, non-visible groups. The current visible group may exceed the budget. */
export function boundConversationWindow(
  page: SessionDetailPayload, visible: readonly string[] = [], direction: "older" | "newer" = "newer",
  budget = { groups: CONVERSATION_GROUP_BUDGET, bytes: CONVERSATION_BYTE_BUDGET },
  latest?: SessionDetailPayload,
): SessionDetailPayload {
  const groups = pageGroups(page).slice();
  const protectedIds = new Set(visible);
  const latestGroups = new Set(latest ? pageGroups(latest) : []);
  let retainedGroups = new Set([...latestGroups, ...groups]).size;
  const encoder = new TextEncoder();
  const size = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;
  const sizes = new Map<string, number>();
  const turnGroups = new Map<string, Set<string>>();
  const turnSizes = new Map<string, number>();
  const retainedIds = new Set<string>();
  for (const item of [...page.items, ...latest?.items ?? []]) {
    if (retainedIds.has(item.id)) continue;
    retainedIds.add(item.id);
    const group = item.display_group_id;
    sizes.set(group, (sizes.get(group) ?? 0) + size(item));
    if (item.turn_id) {
      const owners = turnGroups.get(item.turn_id) ?? new Set<string>();
      owners.add(group);
      turnGroups.set(item.turn_id, owners);
    }
  }
  for (const turn of [...page.turns, ...latest?.turns ?? []]) {
    if (!turnSizes.has(turn.turn_id)) turnSizes.set(turn.turn_id, size(turn));
  }
  let bytes = [...sizes.values(), ...turnSizes.values()].reduce((sum, value) => sum + value, 0);
  let removedStart = false, removedEnd = false;
  while (groups.length > 1 && (retainedGroups > budget.groups || bytes > budget.bytes)) {
    const first = groups[0]!, last = groups.at(-1)!;
    const removeStart = direction === "newer" ? !protectedIds.has(first) : protectedIds.has(last);
    const candidate = removeStart ? first : last;
    if (protectedIds.has(candidate)) break;
    if (!latestGroups.has(candidate)) {
      retainedGroups--;
      bytes -= sizes.get(candidate) ?? 0;
      for (const [id, owners] of turnGroups) {
        if (owners.delete(candidate) && !owners.size) bytes -= turnSizes.get(id) ?? 0;
      }
    }
    if (removeStart) { groups.shift(); removedStart = true; } else { groups.pop(); removedEnd = true; }
  }
  const ids = new Set(groups);
  if (!removedStart && !removedEnd) return page;
  const items = page.items.filter(item => ids.has(item.display_group_id));
  return { ...page, items, turns: retainedTurns(items, page.turns), messages_page: {
    ...page.messages_page, group_cursors: groups,
    oldest_cursor: groups[0] ?? null, newest_cursor: groups.at(-1) ?? null,
    previous_cursor: removedStart ? groups[0]! : page.messages_page.previous_cursor,
    has_previous: removedStart || page.messages_page.has_previous,
    next_cursor: removedEnd ? groups.at(-1)! : page.messages_page.next_cursor,
    has_next: removedEnd || page.messages_page.has_next,
  } };
}
