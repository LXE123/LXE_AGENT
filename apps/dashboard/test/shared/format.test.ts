import { describe, expect, test } from "bun:test";

import {
  formatCompactNumber,
  formatMessageTime,
  formatNumber,
  groupSkillsByType,
  skillTypeDisplay,
} from "../../src/shared/format";
import { UI_TEXT } from "../../src/shared/i18n";

describe("formatCompactNumber", () => {
  test.each([
    [0, "0"],
    [999, "999"],
    [1_000, "1K"],
    [32_768, "32.8K"],
    [256_000, "256K"],
    [384_000, "384K"],
    [999_949, "999.9K"],
    [999_950, "1M"],
    [1_000_000, "1M"],
    [1_250_000, "1.3M"]
  ])("formats %d as %s", (value, expected) => {
    expect(formatCompactNumber(value)).toBe(expected);
  });

  test("normalizes invalid and negative values", () => {
    expect(formatCompactNumber(Number.NaN)).toBe("0");
    expect(formatCompactNumber(-1)).toBe("0");
  });

  test("keeps an exact value available for accessible labels", () => {
    expect(formatNumber(1_000_000)).toBe("1,000,000");
    expect(formatNumber(32_768)).toBe("32,768");
  });
});

describe("formatMessageTime", () => {
  test("formats a transcript timestamp as local clock time", () => {
    const timestamp = 1_800_000_000;
    expect(formatMessageTime(timestamp)).toBe(new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(timestamp * 1000)));
    expect(formatMessageTime(0)).toBe("");
  });
});

describe("Skill type display", () => {
  const catalog = [
    { id: "operations", name_zh: "运营组", name_en: "Operations team", description: "", sort_order: -1 },
    { id: "default", name_zh: "办公室", name_en: "Office", description: "", sort_order: 1 },
  ];
  test.each(["zh", "en"] as const)("uses the server name and marks only unregistered types in %s", language => {
    const t = UI_TEXT[language];
    expect(skillTypeDisplay(t, catalog).label("operations")).toBe(language === "zh" ? "运营组" : "Operations team");
    expect(skillTypeDisplay(t, []).label("productivity")).toBe(language === "zh" ? "productivity · 未登记" : "productivity · Unregistered");
    expect(skillTypeDisplay(t).label("default")).toBe("default");
  });

  test("sorts registered types by server order and keeps other types in first-seen order", () => {
    const types = ["z", "default", "a", "operations", "z"];
    const groups = groupSkillsByType(types.map(type => ({ type, name: type })), UI_TEXT.zh, catalog);
    expect(groups.map(group => group.type)).toEqual(["operations", "default", "z", "a"]);
  });
});
