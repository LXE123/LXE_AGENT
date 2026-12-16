import { DEFAULT_PERMISSION_MODE, parsePermissionMode } from "@lxe/protocol";
import {
  parseAutomationCall, SCHEDULER_MCP_NAME, type AutomationTarget,
} from "@lxe/desktop-protocol";
import type { ProcessAgentRuntime } from "@lxe/gateway/desktop";
import type { DesktopAutomations } from "./automations";
import { desktopHostMcp, type DesktopToolCall } from "./host-mcp";
import { schedulerTools } from "./scheduler-tools";

type Runtime = Pick<ProcessAgentRuntime, "dashboardCall">;
const PERMISSION_RANK = { "read-only": 0, "workspace-write": 1, "danger-full-access": 2 } as const;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Scheduler tool arguments must be an object");
  return value as Record<string, unknown>;
}

async function checkTarget(runtime: Runtime, callerId: string, target: AutomationTarget) {
  const detail = async (session_id: string) => (await runtime.dashboardCall({
    operation: "sessions.detail", input: { session_id, message_limit: 1 },
  })).session;
  const caller = await detail(callerId);
  const own = parsePermissionMode(caller.permission_mode);
  let required;
  if (target.mode === "reuse") {
    const session = target.session_id === callerId ? caller : await detail(target.session_id);
    if (session.source_summary.platform !== "desktop") throw new Error("定时任务只能绑定桌面对话");
    required = parsePermissionMode(session.permission_mode);
  } else {
    required = target.permission_mode ?? DEFAULT_PERMISSION_MODE;
  }
  if (PERMISSION_RANK[required] > PERMISSION_RANK[own]) {
    throw new Error(`This task runs with ${required}, above this chat's ${own}. Use the desktop scheduled task editor.`);
  }
}

function parseToolCall({ name, arguments: args, caller }: DesktopToolCall) {
  switch (name) {
    case "automation_list": return parseAutomationCall("automations.list", args);
    case "automation_runs": return parseAutomationCall("automations.runs", args);
    case "automation_run_now": return parseAutomationCall("automations.run", args);
    case "automation_update": break;
    default: throw new Error(`Unknown scheduler tool: ${name}`);
  }
  const fields = args.mode === "create" ? ["mode", "definition"] : args.mode === "view" ? ["mode", "id"]
    : args.mode === "update" ? ["mode", "id", "version", "definition"] : ["mode", "id", "version"];
  const unsupported = Object.keys(args).filter(key => !fields.includes(key));
  if (unsupported.length) throw new Error(`Unsupported fields: ${unsupported.join(", ")}`);
  switch (args.mode) {
    case "view":
      if (typeof args.id !== "string" || !args.id.trim()) throw new Error("Viewing a task requires id");
      return { operation: "view" as const, id: args.id.trim() };
    case "create":
    case "update": {
      if (args.mode === "update" && (args.id === undefined || args.version === undefined)) {
        throw new Error("Updating a task requires id and version");
      }
      const definition = object(structuredClone(args.definition));
      const target = object(definition.target);
      if ("permission_mode" in target) throw new Error("Only the user can set target.permission_mode in the scheduled task editor");
      if (target.mode === "reuse" && target.session_id === "current") {
        if (caller.platform !== "desktop") throw new Error("定时任务只能绑定桌面对话");
        target.session_id = caller.session_id;
      }
      return parseAutomationCall("automations.save", { definition,
        ...(args.mode === "update" ? { id: args.id, version: args.version } : {}) });
    }
    case "pause":
    case "resume":
      return parseAutomationCall("automations.status", {
        id: args.id, version: args.version, status: args.mode === "pause" ? "paused" : "active",
      });
    case "delete":
      return parseAutomationCall("automations.delete", { id: args.id, version: args.version });
    default: throw new Error("Invalid automation_update mode");
  }
}

async function execute(app: DesktopAutomations, runtime: Runtime, request: DesktopToolCall) {
  const { caller, assertCurrent } = request;
  const call = parseToolCall(request);
  if (call.operation === "view") return app.service.get(call.id);
  if (call.operation === "automations.list") {
    const workspaces = await runtime.dashboardCall({ operation: "sessions.workspaces", input: {} });
    assertCurrent();
    return { items: app.service.list(), workspaces: workspaces.items,
      ...(caller.platform === "desktop" && { current_session_id: caller.session_id }) };
  }
  if (call.operation === "automations.save") {
    const { id, definition: { target } } = call.input;
    if (id && target.mode === "new") {
      const previous = app.service.get(id).target;
      if (previous.mode === "new" && previous.permission_mode) target.permission_mode = previous.permission_mode;
    }
    await checkTarget(runtime, caller.session_id, target);
  } else if (call.operation === "automations.run" || (call.operation === "automations.status" && call.input.status === "active")) {
    const task = app.service.get(call.input.id);
    await checkTarget(runtime, caller.session_id, task.target);
    // run_now has no version parameter. Never dispatch a different target after the async permission lookup.
    if (task.version !== app.service.get(task.id).version) throw new Error("Task changed; refresh before editing");
  }
  return app.call(call, assertCurrent);
}

export function schedulerHostMcp(app: DesktopAutomations, runtime: Runtime, enabled: boolean) {
  return desktopHostMcp({
    name: SCHEDULER_MCP_NAME, title: "定时任务", description: "Manage scheduled tasks in the desktop app.",
    enabled, platforms: ["desktop", "feishu"],
  }, schedulerTools, async request => {
    const result = await execute(app, runtime, request);
    request.assertCurrent();
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  });
}
