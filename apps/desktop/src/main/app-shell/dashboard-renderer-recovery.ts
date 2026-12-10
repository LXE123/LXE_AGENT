import type { BrowserWindow } from "electron";
import type { Logger } from "@lxe/core";

const AUTO_RELOAD_INTERVAL_MS = 60_000;

export function trackDashboardRendererRecovery(
  window: BrowserWindow,
  dashboardUrl: string,
  options: {
    shuttingDown(): boolean;
    logger: Pick<Logger, "error">;
    confirmReload(detail: string): Promise<boolean>;
    showReloadFailure(detail: string): Promise<void>;
  },
): void {
  let lastReloadAt = -Infinity;
  let recovering = false;
  const available = () => !options.shuttingDown() && !window.isDestroyed();

  const reload = async () => {
    lastReloadAt = performance.now();
    await window.loadURL(dashboardUrl);
  };

  window.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3 && available()) {
      options.logger.error("desktop_dashboard_load_failed", { code, description });
    }
  });
  window.webContents.on("render-process-gone", async (_event, details) => {
    if (!available()) return;
    options.logger.error("desktop_dashboard_renderer_gone", { reason: details.reason, exit_code: details.exitCode });
    if (recovering) return;
    recovering = true;
    let detail = `${details.reason} (${details.exitCode})`;
    try {
      if (performance.now() - lastReloadAt >= AUTO_RELOAD_INTERVAL_MS) {
        try {
          await reload();
          return;
        } catch (error) {
          options.logger.error("desktop_dashboard_reload_failed", { error });
          detail += `\n${String(error)}`;
        }
      }
      if (!available() || !await options.confirmReload(detail) || !available()) return;
      try {
        await reload();
      } catch (error) {
        options.logger.error("desktop_dashboard_reload_failed", { error });
        if (available()) await options.showReloadFailure(String(error));
      }
    } catch (error) {
      options.logger.error("desktop_dashboard_recovery_failed", { error });
    } finally {
      recovering = false;
    }
  });
}
