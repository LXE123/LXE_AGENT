import type { DesktopHealth } from "@lxe/desktop-protocol";

export const DESKTOP_SUCCESS_NOTICE_MS = 6_000;

export interface DesktopNoticeState {
  id: number;
  message: string;
  dismissible: boolean;
  autoDismissMs?: number;
}

export const desktopSuccessNotice = (id: number, message: string): DesktopNoticeState => ({
  id,
  message,
  dismissible: true,
  autoDismissMs: DESKTOP_SUCCESS_NOTICE_MS,
});

type RuntimeHealth = Pick<DesktopHealth, "gateway" | "agent_cli" | "lxeskill" | "message">;

export const desktopHealthError = (health: RuntimeHealth | null): string =>
  health && [health.gateway, health.agent_cli, health.lxeskill].includes("error") ? health.message : "";

// The health event and the rejected restart IPC can arrive in either order.
export function desktopStatusFeedback(health: RuntimeHealth | null, error: string): string {
  const message = error.replace(/^Error invoking remote method 'lxe:desktop:restart-agent': (?:Error: )?/, "") || error;
  return message === desktopHealthError(health) ? "" : message;
}
