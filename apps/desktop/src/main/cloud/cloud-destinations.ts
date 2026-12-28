import type {
  DesktopCloudConnectionState,
  DesktopCloudDestination,
} from "@lxe/desktop-protocol";

const WORKBENCH_MODULES = {
  agent_dashboard: "statistics",
  erp_dashboard: "erp",
  admin_dashboard: "admin",
} as const satisfies Record<DesktopCloudDestination, string>;

export interface CloudDestinationUrlInput {
  configured: boolean;
  connection: DesktopCloudConnectionState;
  dataServerUrl: string;
  destination: DesktopCloudDestination;
  desktopFeatures: readonly string[];
  allowedDestinations?: readonly DesktopCloudDestination[] | undefined;
  isAdmin?: boolean;
}

export function resolveCloudDestinationUrl(input: CloudDestinationUrlInput): string {
  if (!input.configured) throw new Error("公司云端尚未配置");
  if (input.connection !== "connected") throw new Error("公司云端当前未连接");
  if (input.allowedDestinations !== undefined && !input.allowedDestinations.includes(input.destination)) {
    throw new Error("该网页当前未在公网开放或当前账号没有访问权限");
  }
  if (input.destination === "erp_dashboard"
    && !input.desktopFeatures.includes("*")
    && !input.desktopFeatures.includes("erp_dashboard")) {
    throw new Error("当前账号或设备没有 FBA ERP 访问权限");
  }
  // Only a signed-in account supplies the server's list. Devices and legacy servers keep the admin check.
  if (input.destination === "agent_dashboard" && input.allowedDestinations === undefined && input.isAdmin !== true) {
    throw new Error("只有管理员可以打开 Agent 数据看板");
  }
  if (input.destination === "admin_dashboard" && input.isAdmin !== true) {
    throw new Error("只有管理员可以打开云端管理后台");
  }

  return workbenchUrl(input.dataServerUrl, WORKBENCH_MODULES[input.destination]);
}

// The browser resolves the module after sign-in. Only a validated single-use
// device handoff may go in the fragment, never in a request or login redirect.
export function workbenchUrl(serverUrl: string, module: "statistics" | "admin" | "erp", handoff?: string): string {
  let target: URL;
  try {
    target = new URL(serverUrl.trim());
  } catch {
    throw new Error("公司云端服务器地址无效");
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error("公司云端服务器地址协议不受支持");
  }

  const url = new URL("/workbench", target.origin);
  url.searchParams.set("open", module);
  if (handoff) url.hash = "handoff=" + encodeURIComponent(handoff);
  return url.toString();
}
