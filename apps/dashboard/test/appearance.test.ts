import { describe, expect, test } from "bun:test";

import {
  COMPANION_STORAGE_KEY,
  DEFAULT_DASHBOARD_FONT_SIZE,
  initialDashboardFontSize,
  initialMotion,
  isDashboardFontSize,
  MOTION_STORAGE_KEY,
} from "../src/shared/appearance";

describe("Dashboard appearance persistence", () => {
  test("motion defaults on and an explicit choice supersedes the companion preview", () => {
    const prefs = new Map<string, string>();
    const storage = { getItem: (key: string) => prefs.get(key) ?? null };
    expect(initialMotion(storage)).toBe(true);
    prefs.set(COMPANION_STORAGE_KEY, "{");
    expect(initialMotion(storage)).toBe(true);
    prefs.set(COMPANION_STORAGE_KEY, JSON.stringify({ motion: false }));
    expect(initialMotion(storage)).toBe(false);
    prefs.set(MOTION_STORAGE_KEY, "on");
    expect(initialMotion(storage)).toBe(true);
    prefs.delete(COMPANION_STORAGE_KEY);
    prefs.set(MOTION_STORAGE_KEY, "off");
    expect(initialMotion(storage)).toBe(false);
    expect(initialMotion({ getItem() { throw new Error("storage disabled"); } })).toBe(true);
  });

  test("restores only supported font-size choices", () => {
    const storage = (value: string | null) => ({ getItem: () => value });

    expect(initialDashboardFontSize(storage("small"))).toBe("small");
    expect(initialDashboardFontSize(storage("large"))).toBe("large");
    expect(initialDashboardFontSize(storage("125%"))).toBe(DEFAULT_DASHBOARD_FONT_SIZE);
    expect(initialDashboardFontSize(storage(null))).toBe("standard");
    expect(isDashboardFontSize("standard")).toBe(true);
    expect(isDashboardFontSize("medium")).toBe(false);
  });

  test("falls back safely when local storage is unavailable", () => {
    expect(initialDashboardFontSize({
      getItem: () => { throw new Error("storage disabled"); },
    })).toBe("standard");
  });
});
