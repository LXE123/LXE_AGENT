import type { ModelStatsPayload } from "@lxe/desktop-protocol";

export const tokenFields = [
  "total_tokens", "input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens",
] as const;

export type TokenCounts = Pick<ModelStatsPayload["daily"][number], typeof tokenFields[number]>;

export function sumTokenCounts(rows: readonly TokenCounts[]): TokenCounts {
  const totals = { total_tokens: 0, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  for (const row of rows) {
    for (const key of tokenFields) totals[key] += row[key];
  }
  return totals;
}

const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });

type InputCounts = Pick<TokenCounts, "input_tokens" | "cache_read_input_tokens" | "cache_creation_input_tokens">;

export function totalInputTokens(counts: InputCounts): number {
  // The runtime separates uncached input, reads and writes into disjoint counters.
  return counts.input_tokens + counts.cache_read_input_tokens + counts.cache_creation_input_tokens;
}

export function formatCacheHitRate(counts: InputCounts): string {
  const input = totalInputTokens(counts);
  return input > 0 ? percent.format(counts.cache_read_input_tokens / input) : "—";
}
