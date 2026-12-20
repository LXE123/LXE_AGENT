import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve, sep } from "node:path";

import { initialLanguage, LANGUAGE_STORAGE_KEY, UI_TEXT } from "../src/shared/i18n";

describe("Dashboard language persistence", () => {
  test("migrates the legacy language key into the window-scoped key", () => {
    const values = new Map<string, string>([["agent-dashboard-language", "en"]]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
    expect(initialLanguage(storage)).toBe("en");
    expect(values.get(LANGUAGE_STORAGE_KEY)).toBe("en");
  });

  test("formats completed process durations without inventing missing precision", () => {
    expect(UI_TEXT.zh.conversation.elapsedDuration(200)).toBe("不足1秒");
    expect(UI_TEXT.zh.conversation.elapsedDuration(80_000)).toBe("1分20秒");
    expect(UI_TEXT.en.conversation.elapsedDuration(3_661_000)).toBe("1h 1m 1s");
  });
});

test("each text section is defined by exactly one module file", async () => {
  // i18n.tsx merges module tables with spreads, so a repeated section name would silently replace another.
  const root = resolve(import.meta.dirname, "../src/shared/text");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts")).map(file => file.split(sep).join("/"));
  const owners = new Map<string, string>();
  for (const file of files) {
    const module = await import(resolve(root, file));
    for (const [name, table] of Object.entries(module)) {
      const language = name.endsWith("Zh") ? "zh" : name.endsWith("En") ? "en" : null;
      if (!language) continue;
      for (const section of Object.keys(table as object)) {
        const key = `${language}:${file.startsWith("desktop/") ? "desktop." : ""}${section}`;
        expect(owners.get(key), `${key} is defined in both ${owners.get(key)} and ${file}`).toBeUndefined();
        owners.set(key, file);
      }
    }
  }
  expect(files.length).toBeGreaterThan(10);
  for (const language of ["zh", "en"] as const) {
    expect([...owners.keys()].filter(key => key.startsWith(`${language}:`) && !key.startsWith(`${language}:desktop.`)).length + 1)
      .toBe(Object.keys(UI_TEXT[language]).length);
    expect([...owners.keys()].filter(key => key.startsWith(`${language}:desktop.`)).length).toBe(Object.keys(UI_TEXT[language].desktop).length);
  }
});
