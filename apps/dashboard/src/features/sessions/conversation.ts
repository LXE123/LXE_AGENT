import type { ToolStep } from "../../api/payloads";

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

const fileBasename = (value: string): string => {
  const normalized = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized.split("/").at(-1) || normalized;
};

export function toolOperationPresentation({ name, detail: argument }: ToolStep): {
  action: ToolAction;
  target: string;
} {
  const normalizedName = name.trim().toLowerCase();
  const action = TOOL_ACTIONS[normalizedName] ?? "tool";
  if (action === "tool") return { action, target: name.trim() || "tool" };
  if (["read", "edit", "write", "list", "send"].includes(action)) {
    return { action, target: fileBasename(argument) };
  }
  return { action, target: argument.trim() };
}
