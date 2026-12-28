import type { SkillStatPayload, StatsOverviewPayload, ToolStatPayload } from "@lxe/desktop-protocol";

// Local rendering data only. Dates are relative so range changes exercise real bars.
export function activityFixture(operation: string, days: number): unknown {
  if (!operation.startsWith("stats.")) return undefined;
  const mode = new URLSearchParams(location.search).get("stats");
  if (mode === "loading") return new Promise(() => {});
  if (mode === "empty") {
    if (operation !== "stats.overview") return { days, items: [] };
    return { days, peak_hour: null, daily: [], totals: { turns: 0, error_turns: 0, tool_calls: 0,
      llm_calls: 0, input_tokens: 0, output_tokens: 0, skill_activations: 0 } } satisfies StatsOverviewPayload;
  }
  const now = new Date();
  const daily: StatsOverviewPayload["daily"] = Array.from({ length: days }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + index);
    const age = days - index;
    const turns = age % 3 === 0 ? 0 : (age * 7) % 34;
    return { day: [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-"),
      turns, tool_calls: turns * 4, generated_images: age % 3 };
  });
  const totals = { turns: 0, error_turns: days >= 13 ? 2 : 0, tool_calls: 0, llm_calls: 0, input_tokens: 0, output_tokens: 0, skill_activations: 3 };
  for (const row of daily) {
    totals.turns += row.turns;
    totals.tool_calls += row.tool_calls; totals.llm_calls += row.turns * 2;
    totals.input_tokens += row.turns * 18000; totals.output_tokens += row.turns * 1200;
  }
  const last_used_at = now.getTime() / 1000;
  const generated_images = daily.reduce((total, entry) => total + (entry.generated_images ?? 0), 0);
  const calls = generated_images - 3;
  const noDetails = { input_image_tokens: null, input_text_tokens: null, output_image_tokens: null, output_text_tokens: null };
  if (operation === "stats.overview") return {
    days, peak_hour: 14, totals: { ...totals, generated_images }, daily,
    images: [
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
    ],
  } satisfies StatsOverviewPayload;
  if (operation === "stats.skills.list") return { days, items: [
    { name: "frontend-design", module: "default", activations: 3, last_used_at },
  ] satisfies SkillStatPayload[] };
  if (operation === "stats.tools.list") return { days, items: [
    { name: "read_file", calls: totals.tool_calls, errors: 0, turns: totals.turns, duration_ms: totals.tool_calls * 80, last_used_at },
  ] satisfies ToolStatPayload[] };
  return undefined;
}
