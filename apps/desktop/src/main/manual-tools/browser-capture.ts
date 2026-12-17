import { BaseWindow, type BrowserWindow, type WebContentsView } from "electron";
import { interruptible } from "./browser-page";

const CAPTURE_TIMEOUT_MS = 5_000;

// A window hidden after being shown can stop submitting compositor frames even
// when the page still runs animation callbacks. A never-shown BaseWindow can
// host the same view without loading another renderer or activating the app.
export async function captureBrowserPage(window: BrowserWindow, view: WebContentsView,
  lifetime: AbortSignal, request: AbortSignal) {
  const wc = view.webContents;
  const throttle = wc.getBackgroundThrottling();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(new Error(
    `Browser screenshot timed out after ${CAPTURE_TIMEOUT_MS} ms. Try read_page or find for page content.`,
  )), CAPTURE_TIMEOUT_MS);
  const signal = AbortSignal.any([request, lifetime, timeout.signal]);
  try {
    for (;;) {
      signal.throwIfAborted();
      const changed = new AbortController();
      const retry = () => changed.abort();
      const attempt = AbortSignal.any([signal, changed.signal]);
      const helper = !window.isVisible() || window.isMinimized()
        ? new BaseWindow({ show: false, focusable: false, skipTaskbar: true, width: 64, height: 64 })
        : undefined;
      // Reattach immediately on restore, and retry a stalled foreground capture
      // on hide. All attempts share the same deadline.
      window.on("show", retry).on("restore", retry).on("hide", retry).on("minimize", retry);
      try {
        if (helper) {
          window.contentView.removeChildView(view);
          helper.contentView.addChildView(view);
        }
        if (throttle) wc.setBackgroundThrottling(false);
        // Wait for the latest input to be painted before reading the surface.
        await interruptible(wc.executeJavaScriptInIsolatedWorld(1004, [{
          code: "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
        }]), attempt);
        attempt.throwIfAborted();
        return await interruptible(wc.capturePage(), attempt);
      } catch (error) {
        if (!changed.signal.aborted) throw error;
      } finally {
        window.off("show", retry).off("restore", retry).off("hide", retry).off("minimize", retry);
        if (helper && !helper.isDestroyed()) {
          helper.contentView.removeChildView(view);
          helper.destroy();
        }
        if (helper && !lifetime.aborted && !wc.isDestroyed() && !window.isDestroyed()) {
          window.contentView.addChildView(view);
        }
      }
    }
  } finally {
    clearTimeout(timer);
    if (throttle && !wc.isDestroyed()) wc.setBackgroundThrottling(true);
  }
}
