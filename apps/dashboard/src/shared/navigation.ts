import { teamDestinationUrl, type TeamDestination } from "@lxe/desktop-protocol/team-skills";

// Layouts group pages for rendering. History still addresses each page directly.
export const HOME_ENTRY = "sessions";
export const HOME_SHORTCUT_IDS = ["workbench"] as const;
export const HOME_PAGE_IDS = [HOME_ENTRY, ...HOME_SHORTCUT_IDS] as const;
export const STANDALONE_PAGE_IDS = ["automations", "capabilities", "activity", "team-skills"] as const;
export const PRIMARY_NAV_IDS = [HOME_ENTRY, ...STANDALONE_PAGE_IDS] as const;
export const DASHBOARD_SECTION_IDS = [...HOME_PAGE_IDS, ...STANDALONE_PAGE_IDS] as const;

export type DashboardSection = typeof DASHBOARD_SECTION_IDS[number];
export type HomePage = typeof HOME_PAGE_IDS[number];
export type PrimarySection = typeof PRIMARY_NAV_IDS[number];

export function isHomePage(section: DashboardSection): section is HomePage {
  return HOME_PAGE_IDS.some(id => id === section);
}

export function primarySectionFor(section: DashboardSection): PrimarySection {
  return isHomePage(section) ? HOME_ENTRY : section;
}

type HistoryFields = Record<string, unknown>;

const CAPABILITY_VIEWS = ["models", "skills", "tools", "connections"] as const;
export type CapabilityView = typeof CAPABILITY_VIEWS[number];
const DEFAULT_CAPABILITY_VIEW = "skills";

function normalizeCapabilityView(value: unknown): CapabilityView {
  return CAPABILITY_VIEWS.find(view => view === value) ?? DEFAULT_CAPABILITY_VIEW;
}

function restoreCapabilityView(state: HistoryFields, last: CapabilityView): CapabilityView {
  return normalizeCapabilityView("view" in state ? state.view : state.capabilityView ?? last);
}

export const CAPABILITY_VIEW_STORAGE_KEY = "lxe.window.main.capability-view.v1";
const LEGACY_CAPABILITY_VIEW_STORAGE_KEY = "lxe-dashboard-capability-view";

export function readStoredCapabilityView(
  storage?: Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>,
): CapabilityView {
  if (!storage) return DEFAULT_CAPABILITY_VIEW;
  try {
    const current = storage.getItem(CAPABILITY_VIEW_STORAGE_KEY);
    if (current !== null) return normalizeCapabilityView(current);
    const legacy = storage.getItem(LEGACY_CAPABILITY_VIEW_STORAGE_KEY);
    const migrated = normalizeCapabilityView(legacy);
    if (legacy !== null && storage.setItem) storage.setItem(CAPABILITY_VIEW_STORAGE_KEY, migrated);
    return migrated;
  } catch {
    return DEFAULT_CAPABILITY_VIEW;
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

export const WORKBENCH_INDEX_VIEWS = ["home", "tasks", "tools"] as const;
export type WorkbenchIndexView = typeof WORKBENCH_INDEX_VIEWS[number];

const WORKBENCH_TOOL_PARENTS = {
  "amazon-v2-settings": "tools",
  "input-assets": "tools",
} satisfies Record<string, WorkbenchIndexView>;
export type WorkbenchToolView = keyof typeof WORKBENCH_TOOL_PARENTS;
export type WorkbenchTaskView = `${"task" | "home-task"}:${string}/${string}`;
export type WorkbenchView = WorkbenchIndexView | WorkbenchToolView | WorkbenchTaskView;

const TASK_VIEW = /^(?:home-)?task:([^/\s]+)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;

export function workbenchTaskView(skill: string, task: string, from: "tasks" | "home" = "tasks"): WorkbenchTaskView {
  return `${from === "home" ? "home-task" : "task"}:${skill}/${task}`;
}

/** The skill and task a task view names, or null for any other view. */
export function parseWorkbenchTaskView(view: unknown): { skill: string; task: string } | null {
  const match = typeof view === "string" ? TASK_VIEW.exec(view) : null;
  return match ? { skill: match[1]!, task: match[2]! } : null;
}

export function workbenchParent(view: WorkbenchView): WorkbenchIndexView {
  if (view === "home" || view === "tasks" || view === "tools") return view;
  if (view.startsWith("home-task:")) return "home";
  return parseWorkbenchTaskView(view) ? "tasks" : WORKBENCH_TOOL_PARENTS[view as WorkbenchToolView];
}

export function workbenchTools(index: WorkbenchIndexView): WorkbenchToolView[] {
  return (Object.keys(WORKBENCH_TOOL_PARENTS) as WorkbenchToolView[]).filter(view => WORKBENCH_TOOL_PARENTS[view] === index);
}

function restoreWorkbenchView(state: HistoryFields): WorkbenchView {
  const value = "view" in state ? state.view : state.workbenchView;
  if (typeof value === "string" && Object.hasOwn(WORKBENCH_TOOL_PARENTS, value)) return value as WorkbenchToolView;
  const task = parseWorkbenchTaskView(value);
  if (task) return workbenchTaskView(task.skill, task.task, String(value).startsWith("home-task:") ? "home" : "tasks");
  return WORKBENCH_INDEX_VIEWS.find(view => view === value) ?? "home";
}

const noView = () => undefined;
const restoreView = {
  sessions: noView,
  workbench: restoreWorkbenchView,
  automations: noView,
  capabilities: restoreCapabilityView,
  activity: noView,
  "team-skills": ({ view }: HistoryFields) => teamDestinationUrl(view) ? view as TeamDestination : undefined,
} satisfies Record<DashboardSection, (state: HistoryFields, last: CapabilityView) => unknown>;

type SectionView<S extends DashboardSection> = ReturnType<(typeof restoreView)[S]>;
export type DashboardRoute = {
  [S in DashboardSection]: { section: S; view: SectionView<S> }
}[DashboardSection];

export type Navigate = (...args: [section: DashboardSection] | {
  [S in DashboardSection]: [section: S, view?: SectionView<S>]
}[DashboardSection]) => void;

function isSection(value: unknown): value is DashboardSection {
  return typeof value === "string" && Object.hasOwn(restoreView, value);
}

function historyEntry(state: HistoryFields): HistoryFields & { section: DashboardSection } {
  const section = state.section;
  if (section === "workbench" && !("view" in state) && state.workbenchView === "team-skills") {
    return { section: "team-skills" };
  }
  if (isSection(section)) {
    return { ...state, section };
  }

  switch (state.tab) {
    case "models":
    case "skills":
    case "tools":
      return { section: "capabilities", view: state.tab };
    case "mcp":
    case "connectors":
      return { section: "capabilities", view: "connections" };
    case "background-tasks":
    case "stats":
      return { section: "activity" };
    default:
      return { section: "sessions" };
  }
}

export function dashboardRouteFromHistory(historyState: unknown, last: CapabilityView): DashboardRoute {
  const entry = historyEntry(historyState && typeof historyState === "object" ? historyState as HistoryFields : {});
  const section = entry.section;
  // Both fields come from the same section's restorer.
  return { section, view: restoreView[section](entry, last) } as DashboardRoute;
}
