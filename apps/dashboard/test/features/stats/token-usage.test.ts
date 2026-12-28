import { expect, test } from "bun:test";
import { formatCacheHitRate, sumTokenCounts } from "../../../src/features/stats/token-usage";

const counts = (input: number, read: number, write: number, output: number) => ({
  input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write,
  output_tokens: output, total_tokens: input + read + write + output,
});

test("cache hit rate includes writes and uncached input but excludes output", () => {
  expect(formatCacheHitRate(counts(1, 4, 1, 60))).toBe("66.67%");
  expect(formatCacheHitRate(counts(0, 0, 0, 9))).toBe("—");
  expect(formatCacheHitRate(counts(0, 0, 2, 0))).toBe("0%");
  expect(formatCacheHitRate(counts(0, 8, 0, 1))).toBe("100%");
});

test("the period hit rate weights each model by its input volume", () => {
  const total = sumTokenCounts([counts(0, 900, 0, 30), counts(70, 0, 30, 5)]);
  expect(total).toEqual(counts(70, 900, 30, 35));
  expect(formatCacheHitRate(total)).toBe("90%");
  expect(formatCacheHitRate(sumTokenCounts([]))).toBe("—");
});
