import type { TokenCounts } from "../../shared/token-usage";

export type DailyPoint = { day: string; value: number; tokens?: TokenCounts };

const CHART_TICK_COUNT = 4;

export function chartTicks(maxValue: number): { max: number; ticks: number[] } {
  // Pick a 1/2/5 step so the axis tops out at four clean, integer-labelled ticks.
  if (maxValue <= CHART_TICK_COUNT) {
    return { max: CHART_TICK_COUNT, ticks: [1, 2, 3, 4] };
  }
  const roughStep = maxValue / CHART_TICK_COUNT;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  return {
    max: step * CHART_TICK_COUNT,
    ticks: Array.from({ length: CHART_TICK_COUNT }, (_, index) => step * (index + 1))
  };
}

export function fillDailyRange(
  daily: DailyPoint[],
  days: number,
  endDay: string
): DailyPoint[] {
  // The backend only returns days that have activity; pad the rest of the
  // selected window with zeros so the axis always spans the full range.
  const today = new Date(endDay + "T12:00:00");
  const byDay = new Map(daily.map((entry) => [entry.day, entry]));
  const filled: DailyPoint[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const key = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0")
    ].join("-");
    filled.push(byDay.get(key) ?? { day: key, value: 0 });
  }
  return filled;
}
