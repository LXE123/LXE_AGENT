import type { ImageStatPayload, ImageStatsPayload, ModelStatsPayload, SkillStatPayload } from "@lxe/desktop-protocol";

// Dates are relative so range changes exercise the complete local window.
export function activityFixture(operation: string, days: number, source?: unknown): unknown {
  if (!operation.startsWith("stats.")) return undefined;
  const mode = new URLSearchParams(location.search).get("stats");
  if (mode === "loading") return new Promise(() => {});
  const now = new Date();
  const dates = Array.from({ length: days }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + index);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  });
  const period = { days, start_day: dates[0]!, end_day: dates.at(-1)! };
  if (mode === "empty") return operation === "stats.summary"
    ? { ...period, total_tokens: 0, skill_uses: 0, generated_images: 0 }
    : { ...period, daily: [], items: [], totals: { generated_images: 0 } };
  // The runtime recovery fixture expects a single active day with seven turns.
  const daily = dates.map((day, index) => {
    const age = days - index;
    const turns = age % 3 === 0 ? 0 : (age * 7) % 34;
    return { day, turns };
  }).filter(row => row.turns && (mode || row.day === period.end_day));
  const chat = (turns: number) => ({
    llm_calls: turns * 2, input_tokens: turns * 800, output_tokens: turns * 1200,
    cache_read_input_tokens: turns * 16000, cache_creation_input_tokens: turns * 1200, total_tokens: turns * 19200,
  });
  const turns = daily.reduce((n, row) => n + row.turns, 0);
  const last_used_at = now.getTime() / 1000;
  if (operation === "stats.summary") return {
    ...period, total_tokens: chat(turns).total_tokens, skill_uses: 4, generated_images: days,
  };
  const secondary = Math.min(10, Math.floor(turns / 2));
  if (operation === "stats.models" && source === "unknown") return { ...period, items: [], daily: [] };
  if (operation === "stats.models") return {
    ...period, daily: daily.map(row => ({ day: row.day, ...chat(row.turns) })),
    items: [
      { provider: "openai", model: "gpt-6-luna", ...chat(turns - secondary) },
      { provider: "gemini", model: "gemini-2.5-pro", ...chat(secondary) },
    ],
  } satisfies ModelStatsPayload;
  if (operation === "stats.images") {
    if (source === "personal" && days === 7) {
      return { ...period, daily: [], items: [], totals: { generated_images: 0 } };
    }
    const calls = days === 7 ? days : days - 3;
    const noDetails = { input_image_tokens: null, input_text_tokens: null, output_image_tokens: null, output_text_tokens: null };
    const items = ([
      { provider: "openai", model: "gpt-image-2.6-flare", credential_source: "company",
        calls, errors: 0, duration_ms: calls * 32100, input_images: 2, generated_images: calls,
        input_tokens: 500, output_tokens: 23450, total_tokens: 23950,
        input_image_tokens: 300, input_text_tokens: 200, output_image_tokens: 23450, output_text_tokens: 0 },
      { provider: "volcengine", model: "doubao-seedream-5-5-261028", credential_source: "personal",
        calls: 2, errors: 0, duration_ms: 22300, input_images: 1, generated_images: 2,
        input_tokens: null, output_tokens: 32768, total_tokens: 32768, ...noDetails },
      { provider: "openai", model: "gpt-image-2.6-flare", credential_source: "personal",
        calls: 1, errors: 0, duration_ms: 29500, input_images: 0, generated_images: 1,
        input_tokens: null, output_tokens: null, total_tokens: null, ...noDetails },
    ] satisfies ImageStatPayload[]).filter(row => (days !== 7 || row.credential_source === "company") && (!source || source === row.credential_source));
    const totals = items.reduce((result, row) => ({
      calls: result.calls + row.calls, input_images: result.input_images + row.input_images,
      generated_images: result.generated_images + row.generated_images, duration_ms: result.duration_ms + row.duration_ms,
    }), { calls: 0, input_images: 0, generated_images: 0, duration_ms: 0 });
    return {
      ...period, totals, items,
      daily: dates.slice(-totals.calls).map((day, index) => ({
        day, input_images: index < totals.input_images ? 1 : 0, generated_images: 1, calls: 1, duration_ms: totals.duration_ms / totals.calls,
      })),
    } satisfies ImageStatsPayload;
  }
  if (operation === "stats.skills.list") return {
    ...period, daily: [{ day: period.end_day, uses: 4, activations: 7 }], items: [
      { name: "imagegen", module: "default", uses: 3, activations: 4, last_used_at },
      { name: "frontend-design", module: "default", uses: 1, activations: 1, last_used_at },
      { name: "read-only-legacy", module: "default", uses: 0, activations: 2, last_used_at },
    ] satisfies SkillStatPayload[],
  };
  return undefined;
}
