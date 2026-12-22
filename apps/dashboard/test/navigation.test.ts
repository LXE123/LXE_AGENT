import { describe, expect, test } from "bun:test";

import {
  CAPABILITY_VIEW_STORAGE_KEY,
  dashboardRouteFromHistory,
  readStoredCapabilityView,
  storeCapabilityView,
  parseWorkbenchTaskView,
  workbenchParent,
  workbenchTaskView,
  workbenchTools,
} from "../src/shared/navigation";

describe("Dashboard information architecture", () => {
  test("maps every legacy first-level page into its new parent and child view", () => {
    for (const tab of ["models", "skills", "tools"]) {
      expect(dashboardRouteFromHistory({ tab }, "skills")).toEqual({ section: "capabilities", view: tab });
    }
    for (const tab of ["mcp", "connectors"]) {
      expect(dashboardRouteFromHistory({ tab }, "models")).toEqual({ section: "capabilities", view: "connections" });
    }
    for (const tab of ["background-tasks", "stats"]) {
      expect(dashboardRouteFromHistory({ tab }, "tools")).toStrictEqual({ section: "activity", view: undefined });
    }
    expect(dashboardRouteFromHistory({ tab: "sessions" }, "skills")).toStrictEqual({ section: "sessions", view: undefined });
    expect(dashboardRouteFromHistory({ section: "home" }, "models")).toStrictEqual({ section: "sessions", view: undefined });
    expect(dashboardRouteFromHistory({ tab: "unknown" }, "models")).toStrictEqual({ section: "sessions", view: undefined });
    expect(dashboardRouteFromHistory(null, "models")).toStrictEqual({ section: "sessions", view: undefined });
  });

  test("restores the previous history shape and rejects invalid child views", () => {
    expect(dashboardRouteFromHistory({ section: "workbench" }, "skills")).toEqual({ section: "workbench", view: "home" });
    expect(dashboardRouteFromHistory({
      section: "capabilities", capabilityView: "connections", activityView: "removed-view", workbenchView: "tasks",
    }, "skills")).toEqual({ section: "capabilities", view: "connections" });
    expect(dashboardRouteFromHistory({ section: "capabilities", capabilityView: "unknown" }, "skills").view).toBe("skills");
    expect(dashboardRouteFromHistory({ section: "activity", activityView: "unknown" }, "tools"))
      .toStrictEqual({ section: "activity", view: undefined });
  });

  test("restores section/view entries, defaults invalid views and remembers a missing capability view", () => {
    for (const view of ["models", "skills", "tools", "connections"]) {
      expect(dashboardRouteFromHistory({ section: "capabilities", view }, "skills")).toEqual({ section: "capabilities", view });
    }
    for (const view of ["home", "home-task:demo/test", "tasks", "tools", "input-assets", "amazon-v2-settings", "task:skill/test-id"]) {
      expect(dashboardRouteFromHistory({ section: "workbench", view }, "skills")).toEqual({ section: "workbench", view });
    }
    expect(dashboardRouteFromHistory({ section: "capabilities" }, "tools").view).toBe("tools");
    expect(dashboardRouteFromHistory({ section: "capabilities", view: "input-assets" }, "tools").view).toBe("skills");
    expect(dashboardRouteFromHistory({ section: "workbench", view: "models" }, "tools").view).toBe("home");
    expect(dashboardRouteFromHistory({ section: "home", view: "models" }, "skills")).toStrictEqual({ section: "sessions", view: undefined });
  });

  test("opens the catalog as a standalone page from both current and old history entries", () => {
    for (const entry of [{ section: "team-skills" }, { section: "workbench", workbenchView: "team-skills" }]) {
      expect(dashboardRouteFromHistory(entry, "tools")).toEqual({
        section: "team-skills", view: undefined,
      });
    }
  });

  test("team skill routes only accept recommendations or a skill ID", () => {
    const restore = (view: unknown) => dashboardRouteFromHistory({ section: "team-skills", view }, "tools").view;
    const detail = "skill:2b98062f-213a-41f1-b983-145ece4c1eca";
    expect(restore(detail)).toBe(detail);
    expect(restore("recommendations")).toBe("recommendations");
    for (const target of [detail + "/edit", "skill:../new", "https://example.com", {}]) expect(restore(target)).toBeUndefined();
  });

  test("persists only valid capability views and fails safely without storage", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };

    expect(readStoredCapabilityView()).toBe("skills");
    expect(readStoredCapabilityView(storage)).toBe("skills");
    storeCapabilityView("models", storage);
    expect(readStoredCapabilityView(storage)).toBe("models");
    storeCapabilityView("connections", storage);
    expect(values.get(CAPABILITY_VIEW_STORAGE_KEY)).toBe("connections");
    expect(readStoredCapabilityView(storage)).toBe("connections");
    values.set(CAPABILITY_VIEW_STORAGE_KEY, "invalid");
    expect(readStoredCapabilityView(storage)).toBe("skills");

    expect(readStoredCapabilityView({ getItem: () => { throw new Error("blocked"); } })).toBe("skills");
    expect(() => storeCapabilityView("tools", { setItem: () => { throw new Error("full"); } })).not.toThrow();
  });

  test("migrates the legacy capability key into the window-scoped key", () => {
    const values = new Map<string, string>([["lxe-dashboard-capability-view", "skills"]]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
    expect(readStoredCapabilityView(storage)).toBe("skills");
    expect(values.get(CAPABILITY_VIEW_STORAGE_KEY)).toBe("skills");
  });

  test("workbench opens on Home and each tool returns to its own sub-page", () => {
    expect(dashboardRouteFromHistory({ section: "workbench" }, "skills").view).toBe("home");
    expect(dashboardRouteFromHistory({ section: "workbench", workbenchView: "tools" }, "skills").view).toBe("tools");
    expect(dashboardRouteFromHistory({ section: "workbench", workbenchView: "index" }, "skills").view).toBe("home");
    expect(workbenchParent(workbenchTaskView("demo", "run", "home"))).toBe("home");
    expect(workbenchParent("home")).toBe("home");
    expect(workbenchTools("home")).toEqual([]);
    expect(workbenchTools("tasks")).toEqual([]);
    expect(workbenchTools("tools")).toEqual(["amazon-v2-settings", "input-assets"]);
    expect(workbenchParent(workbenchTaskView("mabang-delivery-data", "packing-list"))).toBe("tasks");
    expect(workbenchParent("input-assets")).toBe("tools");
    expect(workbenchParent("tools")).toBe("tools");
  });

  test("skill task views name a skill and a task id", () => {
    const view = workbenchTaskView("amazon-fba-capacity-report", "capacity-report");
    expect(view).toBe("task:amazon-fba-capacity-report/capacity-report");
    expect(parseWorkbenchTaskView(view)).toEqual({ skill: "amazon-fba-capacity-report", task: "capacity-report" });
    expect(dashboardRouteFromHistory({ section: "workbench", workbenchView: view }, "skills").view).toBe(view);
    expect(parseWorkbenchTaskView("task:skill/Bad_Id")).toBeNull();
  });
});
