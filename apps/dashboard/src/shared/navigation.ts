export type DashboardSection = "home" | "sessions" | "workbench" | "capabilities" | "activity" | "automations" | "team-skills";

export type CapabilityView = "models" | "skills" | "tools" | "connections";

export type ActivityView = "stats";

/**
 * Workbench opens on skill tasks, which run in background conversations; settings and tools that act
 * directly sit on a second sub-page. Each tool belongs to one sub-page and returns to it.
 * Skill tasks come from the skills' own `agents/lxe.yaml`, so their views are named by skill and task id.
 */
export type WorkbenchIndexView = "tasks" | "tools";
export type WorkbenchToolView = "synthetic-performer" | "input-assets" | "vietnam-settings" | "amazon-v2-settings";
export type WorkbenchTaskView = `task:${string}/${string}`;
export type WorkbenchView = WorkbenchIndexView | WorkbenchToolView | WorkbenchTaskView;

export type DashboardRouteSelection = {
  section: DashboardSection;
  capabilityView: CapabilityView;
  activityView: ActivityView;
  workbenchView: WorkbenchView;
};

export const CAPABILITY_VIEW_STORAGE_KEY = "lxe.window.main.capability-view.v1";
const LEGACY_CAPABILITY_VIEW_STORAGE_KEY = "lxe-dashboard-capability-view";

const DASHBOARD_SECTIONS = new Set<DashboardSection>([
  "automations",
  "home",
  "sessions",
  "workbench",
  "capabilities",
  "activity",
  "team-skills",
]);

const CAPABILITY_VIEWS = new Set<CapabilityView>([
  "models",
  "skills",
  "tools",
  "connections",
]);

const ACTIVITY_VIEWS = new Set<ActivityView>(["stats"]);

const WORKBENCH_TOOL_PARENTS: Record<WorkbenchToolView, WorkbenchIndexView> = {
  "vietnam-settings": "tools",
  "amazon-v2-settings": "tools",
  "synthetic-performer": "tools",
  "input-assets": "tools",
};

const WORKBENCH_VIEWS = new Set<WorkbenchView>(["tasks", "tools", ...Object.keys(WORKBENCH_TOOL_PARENTS) as WorkbenchToolView[]]);

const TASK_VIEW = /^task:([^/\s]+)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;

export function workbenchTaskView(skill: string, task: string): WorkbenchTaskView {
  return `task:${skill}/${task}`;
}

/** The skill and task a task view names, or null for any other view. */
export function parseWorkbenchTaskView(view: unknown): { skill: string; task: string } | null {
  const match = typeof view === "string" ? TASK_VIEW.exec(view) : null;
  return match ? { skill: match[1]!, task: match[2]! } : null;
}

export function workbenchParent(view: WorkbenchView): WorkbenchIndexView {
  if (view === "tasks" || view === "tools") return view;
  return parseWorkbenchTaskView(view) ? "tasks" : WORKBENCH_TOOL_PARENTS[view as WorkbenchToolView];
}

export function workbenchTools(index: WorkbenchIndexView): WorkbenchToolView[] {
  return (Object.keys(WORKBENCH_TOOL_PARENTS) as WorkbenchToolView[]).filter(view => WORKBENCH_TOOL_PARENTS[view] === index);
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function normalizeCapabilityView(value: unknown): CapabilityView {
  return typeof value === "string" && CAPABILITY_VIEWS.has(value as CapabilityView)
    ? value as CapabilityView
    : "skills";
}

export function readStoredCapabilityView(
  storage?: Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>,
): CapabilityView {
  if (!storage) return "skills";
  try {
    const current = storage.getItem(CAPABILITY_VIEW_STORAGE_KEY);
    if (current !== null) return normalizeCapabilityView(current);
    const legacy = storage.getItem(LEGACY_CAPABILITY_VIEW_STORAGE_KEY);
    const migrated = normalizeCapabilityView(legacy);
    if (legacy !== null && storage.setItem) storage.setItem(CAPABILITY_VIEW_STORAGE_KEY, migrated);
    return migrated;
  } catch {
    return "skills";
  }
}

export function storeCapabilityView(
  view: CapabilityView,
  storage?: Pick<Storage, "setItem">,
): void {
  if (!storage) return;
  try {
    storage.setItem(CAPABILITY_VIEW_STORAGE_KEY, view);
  } catch {
    // The in-memory selection remains usable when storage is unavailable.
  }
}

export function normalizeWorkbenchView(value: unknown): WorkbenchView {
  return typeof value === "string" && (WORKBENCH_VIEWS.has(value as WorkbenchView) || parseWorkbenchTaskView(value))
    ? value as WorkbenchView
    : "tasks";
}

export function dashboardRouteFromHistory(
  historyState: unknown,
  storedCapabilityView: CapabilityView,
): DashboardRouteSelection {
  const state = objectRecord(historyState);
  const section = state.section === "workbench" && state.workbenchView === "team-skills"
    ? "team-skills"
    : state.section;
  if (typeof section === "string" && DASHBOARD_SECTIONS.has(section as DashboardSection)) {
    return {
      section: section as DashboardSection,
      capabilityView: section === "capabilities"
        ? normalizeCapabilityView(state.capabilityView ?? storedCapabilityView)
        : storedCapabilityView,
      activityView: section === "activity" && typeof state.activityView === "string"
        && ACTIVITY_VIEWS.has(state.activityView as ActivityView)
        ? state.activityView as ActivityView
        : "stats",
      workbenchView: section === "workbench"
        ? normalizeWorkbenchView(state.workbenchView)
        : "tasks",
    };
  }

  switch (state.tab) {
    case "sessions":
      return { section: "sessions", capabilityView: storedCapabilityView, activityView: "stats", workbenchView: "tasks" };
    case "models":
      return { section: "capabilities", capabilityView: "models", activityView: "stats", workbenchView: "tasks" };
    case "skills":
      return { section: "capabilities", capabilityView: "skills", activityView: "stats", workbenchView: "tasks" };
    case "tools":
      return { section: "capabilities", capabilityView: "tools", activityView: "stats", workbenchView: "tasks" };
    case "mcp":
    case "connectors":
      return { section: "capabilities", capabilityView: "connections", activityView: "stats", workbenchView: "tasks" };
    case "background-tasks":
    case "stats":
      return {
        section: "activity",
        capabilityView: storedCapabilityView,
        activityView: "stats",
        workbenchView: "tasks",
      };
    default:
      return { section: "home", capabilityView: storedCapabilityView, activityView: "stats", workbenchView: "tasks" };
  }
}
