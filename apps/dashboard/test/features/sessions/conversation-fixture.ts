import type { ConversationItem, ConversationTurnMeta, DesktopConversationStreamPayload, DesktopConversationTurnPayload,
  SessionDetailPayload, ToolStep } from "../../../src/api/payloads";

type Item<K> = Extract<ConversationItem, { kind: K }>;
const origin = { display_group_id: "g", turn_id: "turn", created_at: 1000, revision: 1 };
export function user(id: string, text: string, fields: Partial<Item<"user">> = {}): Item<"user"> {
  return { ...origin, id: "user:" + id, kind: "user", client_message_id: id, text, ...fields };
}
export function answer(id: string, text: string, fields: Partial<Item<"text">> = {}): Item<"text"> {
  return { ...origin, id, kind: "text", text, presentation: "final", status: "completed", ...fields };
}
export function thinking(id: string, text: string, fields: Partial<Item<"thinking">> = {}): Item<"thinking"> {
  return { ...origin, id, kind: "thinking", text, status: "completed", redacted_count: 0, ...fields };
}
export function tool(call: string, name: string, step: Partial<ToolStep> = {}, fields: Partial<Item<"tool">> = {}): Item<"tool"> {
  return { ...origin, id: `tool:${fields.turn_id ?? origin.turn_id}:${call}`, kind: "tool", call_id: call,
    tool: { id: call, name, title: name, status: "success", detail: "", icon_token: "tool", duration_ms: 1, ...step }, ...fields };
}
export function meta(turn_id = "turn", fields: Partial<ConversationTurnMeta> = {}): ConversationTurnMeta {
  return { turn_id, status: "completed", elapsed_ms: 1000, revision: 1, artifacts: [], ...fields };
}
export function detail(items: ConversationItem[] = [], turns: ConversationTurnMeta[] = [], sessionId = "s"): SessionDetailPayload {
  const ids = [...new Set(items.map(item => item.display_group_id))];
  return { session: { session_id: sessionId, permission_mode: "workspace-write", workspace_id: null, title: sessionId, source: {}, source_summary: { platform: "desktop", chat_type: "dm" },
    workspace: { directory: "/fixture", worktree: "/fixture" }, model: "", reasoning_effort: "", model_config: {}, pinned_at: 0,
    created_at: 1, last_active_at: 1, message_count: items.length, tool_call_count: 0, input_tokens: 0, output_tokens: 0, api_call_count: 0 },
    items, turns, messages_page: { group_cursors: ids, total: ids.length, raw_message_total: items.length, limit: 10, fetched_at: 1,
      oldest_cursor: ids[0] ?? null, newest_cursor: ids.at(-1) ?? null, previous_cursor: null, has_previous: false, has_next: false } };
}
export function stream(items: ConversationItem[], fields: Partial<DesktopConversationStreamPayload> = {}): DesktopConversationStreamPayload {
  return { seq: 1, state: "delta", revision: Math.max(1, ...items.map(item => item.revision)), items,
    display_metrics: { status: "running", phase: "generating_answer", elapsed_ms: 0, model: "fixture", input_tokens: 0,
      output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, context_tokens: 0, context_window_tokens: 0 }, ...fields };
}
export function liveTurn(items: ConversationItem[], fields: Partial<DesktopConversationTurnPayload> = {}): DesktopConversationTurnPayload {
  return { turn_id: "turn", message_id: "user", text: "question", state: "running", created_at: 1000, started_at: 1000,
    settled_at: 0, user_persisted_at: 0, stream: stream(items), ...fields };
}
