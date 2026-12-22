import { BaseWindow, nativeImage, type BrowserWindow, type WebContentsView } from "electron";
import type { Browser } from "./browsers";
import { interruptible } from "./browser-page";
import { captureMasked } from "./browser-mask";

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
export async function captureBrowserPage(window: BrowserWindow, tab: Browser, request: AbortSignal) {
  const view = tab.view!, emulated = tab.emulation.size;
  const lifetime = new AbortController();
  const wc = view.webContents;
  const throttle = wc.getBackgroundThrottling();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(new Error(
    `Browser screenshot timed out after ${CAPTURE_TIMEOUT_MS} ms. Try read_page or find for page content.`,
  )), CAPTURE_TIMEOUT_MS);
  const signal = AbortSignal.any([request, lifetime.signal, timeout.signal]);
  let resized = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const changed = new AbortController();
      const retry = () => changed.abort();
      const attempt = AbortSignal.any([signal, changed.signal]);
      if (resized && !view.getVisible()) {
        // macOS can defer setBounds on a parked view until it becomes
        // visible. Apply the pending bounds away from the user's window.
        const restore = borrowView(window, view, true);
        restore(true);
      }
      // Hidden Chromium surfaces can stall Page.captureScreenshot on Windows.
      // Present the view at its real bounds in the never-shown helper instead.
      const parked = !!emulated && (hidden(window) || !view.getVisible());
      const release = parked || hidden(window) ? borrowView(window, view, parked) : undefined;
      tab.cancelCapture = closing => {
        if (!closing && !emulated && !tab.emulation.size) {
          // Layout runs synchronously. Give it the real view before retrying
          // the interrupted read under the original capture deadline.
          if (release) {
            release(true);
            retry();
          }
          return;
        }
        lifetime.abort(new Error(closing ? "Browser tab was closed or detached" : "Browser layout changed. Take a new screenshot."));
        // Restore the borrowed view before a layout can write new bounds.
        release?.(!closing);
      };
      // Reattach immediately on restore, and retry a stalled foreground capture
      // on hide. All attempts share the same deadline.
      const stop = watchVisibility(window, retry);
      try {
        wc.setBackgroundThrottling(false);
        // A parked renderer can run animation callbacks while the compositor
        // still has its previous surface. Invalidate before waiting for paint.
        if (!view.getVisible()) wc.invalidate();
        await interruptible(wc.executeJavaScriptInIsolatedWorld(1004, [{
          code: "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
        }]), attempt);
        attempt.throwIfAborted();
        if (!release && !view.getVisible()) {
          await interruptible(wc.capturePage({ x: 0, y: 0, width: 1, height: 1 }), attempt);
        }
        const capture = await captureMasked(wc, attempt, async () => {
          // Avoid allocating an unbounded full-device bitmap for custom sizes.
          if (emulated && !parked && view.getBounds().width < emulated.width) {
            const ratio = await interruptible(wc.executeJavaScriptInIsolatedWorld(1004, [{ code: "devicePixelRatio" }]), attempt);
            const density = Math.max(1, ratio, ratio / wc.getZoomFactor());
            if (emulated.width * emulated.height * density ** 2 <= 12_000_000) {
              attempt.throwIfAborted();
              const { data } = await wc.debugger.sendCommand("Page.captureScreenshot", { format: "png" });
              attempt.throwIfAborted();
              return nativeImage.createFromBuffer(Buffer.from(data, "base64"));
            }
          }
          return wc.capturePage();
        });
        const raw = capture.image.getSize(), bounds = view.getBounds();
        if (Math.abs(raw.height * bounds.width - raw.width * bounds.height) <= 2 * Math.max(bounds.width, bounds.height, raw.width, raw.height)) {
          return capture;
        }
        if (resized) throw new Error("Captured image does not match the viewport size. Take a new screenshot.");
        resized = true;
      } catch (error) {
        if (!changed.signal.aborted) throw error;
      } finally {
        stop();
        delete tab.cancelCapture;
        release?.(tab.view === view);
      }
    }
  } finally {
    clearTimeout(timer);
    if (throttle && !wc.isDestroyed()) wc.setBackgroundThrottling(true);
  }
}
