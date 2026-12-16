import { DESKTOP_MCP_PLATFORMS, isDesktopMcpPlatform, type DesktopMcpCaller, type DesktopMcpPlatform } from "@lxe/desktop-protocol";
import type { DirectGatewayComposition } from "@lxe/gateway/desktop";

export type ActiveRun = DirectGatewayComposition["parts"]["scheduler"]["activeRun"];

/** A shared connection carries calls from different platforms. Check each against the live turn. */
export function checkMcpCaller(value: unknown, activeRun: ActiveRun, signal: AbortSignal,
  platforms: readonly DesktopMcpPlatform[] = DESKTOP_MCP_PLATFORMS) {
  const metadata = value as Partial<DesktopMcpCaller> | undefined;
  if (!isDesktopMcpPlatform(metadata?.platform) || typeof metadata.session_id !== "string" || !metadata.session_id
    || typeof metadata.turn_id !== "string" || !metadata.turn_id
    || typeof metadata.tool_call_id !== "string" || !metadata.tool_call_id) {
    throw new Error("Desktop caller metadata is required");
  }
  const { session_id, turn_id, tool_call_id, platform } = metadata;
  if (!platforms.includes(platform)) throw new Error("This MCP server is not available to this conversation source");
  const assertCurrent = () => {
    signal.throwIfAborted();
    const run = activeRun(session_id);
    if (!run || run.jobId !== turn_id || run.originJob.source.platform !== platform || run.cancelled) {
      throw new Error("MCP caller does not match an active turn");
    }
  };
  assertCurrent();
  return { caller: { session_id, turn_id, tool_call_id, platform }, assertCurrent };
}
