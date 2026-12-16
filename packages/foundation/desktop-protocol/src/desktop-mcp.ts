export const BROWSER_MCP_NAME = "browser";
export const SCHEDULER_MCP_NAME = "scheduler";
export const DESKTOP_MCP_META = "lxe.desktop/caller";
export const DESKTOP_MCP_PLATFORMS = ["desktop", "feishu"] as const;
export type DesktopMcpPlatform = typeof DESKTOP_MCP_PLATFORMS[number];
export const isDesktopMcpPlatform = (value: unknown): value is DesktopMcpPlatform =>
  DESKTOP_MCP_PLATFORMS.some(platform => platform === value);

export interface DesktopMcpCaller { session_id: string; turn_id: string; tool_call_id: string; platform: DesktopMcpPlatform }
