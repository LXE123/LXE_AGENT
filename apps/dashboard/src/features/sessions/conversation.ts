import type { ToolStep } from "../../api/payloads";

export type DisplayToolStep = ToolStep | (Omit<ToolStep, "status"> & { status: "unconfirmed" });

export function displayToolStep(step: ToolStep, rowStatus?: string): DisplayToolStep {
  return rowStatus === "unconfirmed" ? { ...step, status: "unconfirmed" } : step;
}

export const turnKey = (row: { turnId: string; groupId: string }) => row.turnId ? `turn:${row.turnId}` : `group:${row.groupId}`;

export function toolImageView(tool: DisplayToolStep) {
  return tool.name === "read" && tool.status === "success" ? tool.image_view : undefined;
}

export type ToolAction =
  | "read"
  | "edit"
  | "write"
  | "search"
  | "list"
  | "run"
  | "send"
  | "web"
  | "tool";

const TOOL_ACTIONS: Record<string, ToolAction> = {
  read: "read",
  read_file: "read",
  edit: "edit",
  edit_file: "edit",
  write: "write",
  write_file: "write",
  grep: "search",
  find: "search",
  search: "search",
  tool_search: "search",
  ls: "list",
  list: "list",
  list_files: "list",
  exec: "run",
  process: "run",
  send_file: "send",
  send_files: "send",
  web_search: "web",
  web_fetch: "web",
};

const FILE_ACTIONS = new Set<ToolAction>(["read", "edit", "write", "list", "send"]);

const fileBasename = (value: string): string => {
  const normalized = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized.split("/").at(-1) || normalized;
};

function toolAction(name: string): ToolAction {
  const key = name.trim().toLowerCase();
  return Object.hasOwn(TOOL_ACTIONS, key) ? TOOL_ACTIONS[key]! : "tool";
}

export function toolOperationPresentation(step: DisplayToolStep, summary = false): {
  action: ToolAction;
  target: string;
} {
  const { name, detail: argument } = step;
  const action = toolAction(name);
  if (summary) return { action, target: toolSummaryTarget(step, action) };
  if (action === "tool") return { action, target: name.trim() || "tool" };
  if (FILE_ACTIONS.has(action)) {
    return { action, target: fileBasename(argument) };
  }
  return { action, target: argument.trim() };
}

interface ToolBatchAction {
  action: ToolAction | "images";
  count: number;
  target?: string;
}

function toolSummaryTarget(step: DisplayToolStep, action: ToolAction): string {
  if (action === "tool") return step.name.trim();
  return FILE_ACTIONS.has(action) && !/[\r\n]/.test(step.detail) ? fileBasename(step.detail) : "";
}

// Only look at the display name and short file targets. Commands and result
// blocks can be large and already have a dedicated detail view.
export function summarizeTools(steps: readonly DisplayToolStep[]) {
  const byAction = new Map<ToolBatchAction["action"], ToolBatchAction>();
  let failures = 0;
  let running = false;
  for (const step of steps) {
    if (step.status === "error") failures++;
    if (step.status === "running") running = true;
    const action = toolImageView(step) ? "images" : toolAction(step.name);
    const entry = byAction.get(action);
    if (entry) {
      entry.count++;
      entry.target = undefined;
      continue;
    }
    const target = action === "images" ? "" : toolSummaryTarget(step, action);
    byAction.set(action, { action, count: 1, target: target || undefined });
  }
  const actions = [...byAction.values()].slice(0, 2);
  const more = steps.length - actions.reduce((sum, entry) => sum + entry.count, 0);
  return { actions, more, failures, running };
}
