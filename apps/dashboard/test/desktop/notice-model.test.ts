import { describe, expect, test } from "bun:test";
import {
  DESKTOP_SUCCESS_NOTICE_MS,
  desktopHealthError,
  desktopStatusFeedback,
  desktopSuccessNotice,
} from "../../src/desktop/notice-model";

describe("desktop notice model", () => {
  test("shows the restart failure once while preserving independent status errors", () => {
    const message = "taskkill.exe /PID 42 /T /F (exit 5): 拒绝访问。";
    const error = "Error invoking remote method 'lxe:desktop:restart-agent': Error: " + message;
    const health = { gateway: "error", agent_cli: "error", lxeskill: "starting", message } as const;
    expect(desktopStatusFeedback(null, error)).toBe(message);
    expect(desktopHealthError(health)).toBe(message);
    expect(desktopStatusFeedback(health, error)).toBe("");
    expect(desktopStatusFeedback(health, message)).toBe("");
    expect(desktopStatusFeedback(health, "EIO: separate failure")).toBe("EIO: separate failure");
    expect(desktopStatusFeedback({ ...health, gateway: "ready", agent_cli: "ready" }, error)).toBe(message);
  });

  test("creates a dismissible success notice", () => {
    expect(desktopSuccessNotice(2, "完成")).toEqual({
      id: 2,
      message: "完成",
      dismissible: true,
      autoDismissMs: DESKTOP_SUCCESS_NOTICE_MS,
    });
  });
});
