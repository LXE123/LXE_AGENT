import { expect, test } from "bun:test";
import { chartTicks, fillDailyRange } from "../../../src/features/stats/usage-chart-model";

test("a sparse activity window includes today, zero-fills missing local days and drops older values", () => {
  const active = { day: "2024-02-29", turns: 3, tool_calls: 12 };
  const older = { day: "2024-02-27", turns: 7, tool_calls: 10 };
  expect(fillDailyRange([active, older], 3, new Date(2024, 2, 1))).toEqual([
    { day: "2024-02-28", turns: 0, tool_calls: 0 },
    active,
    { day: "2024-03-01", turns: 0, tool_calls: 0 },
  ]);
  expect(fillDailyRange([], 90, new Date(2026, 0, 1))).toHaveLength(90);
});

test("tick steps cover the largest day without fractional turn counts", () => {
  expect(chartTicks(0)).toEqual({ max: 4, ticks: [1, 2, 3, 4] });
  expect(chartTicks(8)).toEqual({ max: 8, ticks: [2, 4, 6, 8] });
  expect(chartTicks(9)).toEqual({ max: 20, ticks: [5, 10, 15, 20] });
  expect(chartTicks(401)).toEqual({ max: 800, ticks: [200, 400, 600, 800] });
});
