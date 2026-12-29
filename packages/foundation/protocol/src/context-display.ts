import type { ContextBreakdown } from "./generated/contracts";

export type { ContextBreakdown };
export const contextCategories = [
  "builtin_tools", "system_prompt", "mcp_tools", "workspace_instructions",
  "skills", "mcp_directory", "messages", "tool_results",
] as const satisfies readonly (keyof ContextBreakdown)[];

/** Durable display data only; never part of a provider request. */
export type ContextDisplayUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
};
export type ContextDisplaySnapshot = ContextDisplayUsage & {
  version: 1;
  turn_id: string;
  updated_at: number;
  model: string;
  context_window_tokens: number;
  context_tokens: number;
  context_source: "estimated" | "usage_calibrated";
  context_breakdown?: ContextBreakdown;
};
export function validContextBreakdown(value: unknown, tokens: number, capacity: number): value is ContextBreakdown {
  if (!value || typeof value !== "object") return false;
  const parts = value as ContextBreakdown;
  const counts = contextCategories.map(key => parts[key]);
  const used = Math.min(tokens, capacity);
  return [...counts, parts.reserved].every(n => Number.isSafeInteger(n) && n >= 0) &&
    counts.reduce((sum, n) => sum + n, 0) === used && parts.reserved <= capacity - used;
}

export function validContextDisplaySnapshot(value: unknown): value is ContextDisplaySnapshot {
  if (!value || typeof value !== "object") return false;
  const s = value as ContextDisplaySnapshot;
  return s.version === 1 && typeof s.turn_id === "string" && s.turn_id.length > 0 &&
    typeof s.model === "string" && Number.isSafeInteger(s.updated_at) && s.updated_at > 0 &&
    (s.context_source === "estimated" || s.context_source === "usage_calibrated") &&
    [s.context_tokens, s.context_window_tokens, s.input_tokens, s.output_tokens,
      s.cache_read_input_tokens, s.cache_creation_input_tokens].every(n => Number.isSafeInteger(n) && n >= 0) &&
    s.context_window_tokens > 0 && (s.context_breakdown === undefined ||
      validContextBreakdown(s.context_breakdown, s.context_tokens, s.context_window_tokens));
}
