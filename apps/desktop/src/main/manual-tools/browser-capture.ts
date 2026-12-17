import { BaseWindow, type BrowserWindow, type WebContentsView } from "electron";
import { interruptible } from "./browser-page";

const CAPTURE_TIMEOUT_MS = 5_000;

export function hidden(window: BrowserWindow) {
  return window.isDestroyed() || !window.isVisible() || window.isMinimized();
}

export function watchVisibility(window: BrowserWindow, changed: () => void) {
  const initial = hidden(window);
  // On macOS showInactive()/hide() can change isVisible without a matching
  // event while the window is occluded. Only poll while an operation is pending.
  const check = () => { if (hidden(window) !== initial) changed(); };
  const timer = setInterval(check, 100);
  window.on("show", check).on("restore", check).on("hide", check).on("minimize", check);
  return () => {
    clearInterval(timer);
    window.off("show", check).off("restore", check).off("hide", check).off("minimize", check);
  };
}

/** Borrow the existing surface. Never copy a page or show the helper. */
export function borrowView(window: BrowserWindow, view: WebContentsView, forInput: boolean) {
  const bounds = view.getBounds(), visible = view.getVisible();
  const helper = new BaseWindow({ show: false, focusable: false, skipTaskbar: true,
    width: forInput ? bounds.width : 64, height: forInput ? bounds.height : 64 });
  function release(reattach: boolean) {
    if (helper.isDestroyed()) return;
    try {
      helper.contentView.removeChildView(view);
      if (reattach && !window.isDestroyed() && !view.webContents.isDestroyed()) {
        if (forInput) {
          view.setVisible(visible);
          view.setBounds(bounds);
        }
        window.contentView.addChildView(view);
      }
    } finally { helper.destroy(); }
  }
  try {
    window.contentView.removeChildView(view);
    helper.contentView.addChildView(view);
    if (forInput) {
      view.setBounds({ ...bounds, x: 0, y: 0 });
      view.setVisible(true);
    }
    return release;
  } catch (error) {
    release(true);
    throw error;
  }
}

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
      const release = hidden(window) ? borrowView(window, view, false) : undefined;
      // Reattach immediately on restore, and retry a stalled foreground capture
      // on hide. All attempts share the same deadline.
      const stop = watchVisibility(window, retry);
      try {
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
        stop();
        release?.(!lifetime.aborted);
      }
    }
  } finally {
    clearTimeout(timer);
    if (throttle && !wc.isDestroyed()) wc.setBackgroundThrottling(true);
  }
}
