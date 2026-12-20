import type {
  AgentEvent,
  DashboardRpcCall,
  DashboardRpcOperation,
  DesktopDashboardDataDomain,
  DesktopDashboardInvalidation,
} from "@lxe/desktop-protocol";

export const ALL_DASHBOARD_DATA_DOMAINS: readonly DesktopDashboardDataDomain[] = [
  "automations",
  "sessions",
  "stats",
  "channels",
  "models",
  "skills",
  "tools",
];

export interface DashboardInvalidationDraft {
  domains: DesktopDashboardDataDomain[];
  sessionIds: string[];
}

export function dashboardInvalidationForAgentEvent(
  event: AgentEvent,
): DashboardInvalidationDraft | undefined {
  if (event.type === "skills.changed") return { domains: ["skills"], sessionIds: [] };
  if (event.type === "session.changed") {
    return {
      domains: ["sessions"],
      sessionIds: event.thread_id.trim() ? [event.thread_id] : [],
    };
  }
  if (event.type === "turn.completed" || event.type === "turn.failed") {
    return {
      domains: ["stats"],
      sessionIds: [],
    };
  }
  if (event.type === "background_task.changed" && event.payload.task.status !== "running") {
    return {
      domains: ["sessions"],
      sessionIds: [event.thread_id],
    };
  }
  return undefined;
}

export function dashboardDomainsForMutation(operation: DashboardRpcOperation): DesktopDashboardDataDomain[] {
  switch (operation) {
    case "skills.user.setEnabled":
    case "skills.user.delete":
      return ["skills"];
    case "models.update":
    case "models.thinking.update":
      return ["models"];
    case "mcp.servers.add":
    case "mcp.servers.update":
      return ["tools"];
    case "sessions.fork":
    case "sessions.create":
    case "sessions.send":
    case "sessions.answer":
    case "sessions.permission.set":
    case "sessions.approval.decide":
    case "sessions.stop":
    case "sessions.pin":
    case "sessions.rename":
    case "workspaces.register":
    case "workspaces.rename":
    case "workspaces.delete":
    case "sessions.delete":
      return ["sessions"];
    default:
      return [];
  }
}

type Schedule = (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
type CancelSchedule = (handle: ReturnType<typeof setTimeout>) => void;

export class DashboardInvalidationBatcher {
  private readonly domains = new Set<DesktopDashboardDataDomain>();
  private readonly sessionIds = new Set<string>();
  private revision = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly publish: (invalidation: DesktopDashboardInvalidation) => void,
    private readonly delayMs = 2_000,
    private readonly schedule: Schedule = setTimeout,
    private readonly cancelSchedule: CancelSchedule = clearTimeout,
  ) {}

  pushMutation(call: DashboardRpcCall): void {
    // The write acknowledgement and session.changed can arrive in either order.
    const ids = call.operation === "sessions.permission.set" ? [call.input.session_id] : [];
    this.push(dashboardDomainsForMutation(call.operation), ids);
  }

  push(domains: Iterable<DesktopDashboardDataDomain>, sessionIds: Iterable<string> = []): void {
    for (const domain of domains) this.domains.add(domain);
    for (const sessionId of sessionIds) {
      const normalized = sessionId.trim();
      if (normalized) this.sessionIds.add(normalized);
    }
    if (!this.domains.size || this.timer) return;
    this.timer = this.schedule(() => {
      this.timer = undefined;
      this.flush();
    }, this.delayMs);
  }

  flush(): void {
    if (!this.domains.size) return;
    if (this.timer) {
      this.cancelSchedule(this.timer);
      this.timer = undefined;
    }
    this.revision += 1;
    const domains = ALL_DASHBOARD_DATA_DOMAINS.filter((domain) => this.domains.has(domain));
    const invalidation: DesktopDashboardInvalidation = {
      revision: this.revision,
      domains,
      // A session event in the same batch must not narrow a runtime restart.
      session_ids: domains.length === ALL_DASHBOARD_DATA_DOMAINS.length ? [] : [...this.sessionIds],
    };
    this.domains.clear();
    this.sessionIds.clear();
    this.publish(invalidation);
  }

  dispose(): void {
    if (this.timer) this.cancelSchedule(this.timer);
    this.timer = undefined;
    this.domains.clear();
    this.sessionIds.clear();
  }
}
