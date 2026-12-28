import type { BrowserWindow, WebContents } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserInput } from "../gateway/browser-tools";
import { currentFrame, framePoint, type Point } from "./browser-coordinates";
import { borrowView, hidden, watchVisibility } from "./browser-capture";
import { modifiers, parseKeys } from "./browser-keys";
import { CoveredTarget, interruptible, operatePage, typingNoticeCode } from "./browser-page";
import type { Browser } from "./browsers";

const inputWorld = 1004;
let nextObservation = 0;

function evaluate(wc: WebContents, code: string, signal: AbortSignal) {
  signal.throwIfAborted();
  return interruptible(wc.executeJavaScriptInIsolatedWorld(inputWorld, [{ code }]), signal);
}

async function paint(wc: WebContents, signal: AbortSignal, background: boolean) {
  await evaluate(wc, "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))", signal);
  signal.throwIfAborted();
  // A hidden window may run animation callbacks without actually updating its surface.
  if (background) await interruptible(wc.capturePage({ x: 0, y: 0, width: 1, height: 1 }), signal);
}

// sendInputEvent returns void. Check delivery in the target document, never
// replay a potentially successful action on a timeout.
async function observed(wc: WebContents, signal: AbortSignal, event: string, dispatch: () => void) {
  const id = ++nextObservation;
  try {
    await evaluate(wc, `(() => {
      const name = ${JSON.stringify(event)};
      globalThis.inputObserver?.abort();
      const observer = globalThis.inputObserver = new AbortController();
      observer.id = ${id};
      observer.armed = name !== "wheel";
      observer.signal.onabort = () => { delete globalThis.inputObserver; };
      window.addEventListener(name, e => {
        if (observer.armed && e.isTrusted && !observer.event) observer.event = e;
      }, { capture: true, passive: false, signal: observer.signal });
    })()`, signal);
    // Commit the non-passive listener's hit-test region before dispatch. A
    // background paint can take seconds. Ignore user input during that wait.
    if (event === "wheel") {
      await paint(wc, signal, true);
      const armed = await evaluate(wc, `(() => {
        const observer = globalThis.inputObserver;
        if (observer?.id !== ${id}) return false;
        observer.armed = true;
        return true;
      })()`, signal);
      if (!armed) throw new Error("Lost wheel observer before dispatch");
    }
    signal.throwIfAborted();
    dispatch();
    const until = Date.now() + 1500;
    do {
      const received = await evaluate(wc, `(() => {
        const observer = globalThis.inputObserver;
        if (observer?.id !== ${id} || !observer.event) return null;
        observer.abort();
        return { prevented: observer.event.defaultPrevented };
      })()`, signal);
      if (received) return received;
      await delay(15, undefined, { signal });
    } while (Date.now() < until);
    throw new Error(`Could not confirm ${event} delivery. Check the page before retrying.`);
  } catch (error) {
    // A cancelled operation must not wait for a stalled guest or cancel its successor.
    if (!wc.isDestroyed()) {
      const code = `if (globalThis.inputObserver?.id === ${id}) globalThis.inputObserver.abort()`;
      void wc.executeJavaScriptInIsolatedWorld(inputWorld, [{ code }]).catch(() => {});
    }
    throw error;
  }
}

const selectText = `(() => {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (el?.matches('input:not([type=password]):not([type=file]),textarea')) el.select();
  else if (el?.isContentEditable) window.getSelection()?.selectAllChildren(el);
  else throw new Error("Select all requires a focused text field or editor");
})()`;

export async function runBrowserInput(window: BrowserWindow, tab: Browser, args: BrowserInput,
  request: AbortSignal, check: () => void) {
  const view = tab.view!, wc = view.webContents, revision = tab.revision;
  if (args.coordinate && !tab.frame) await currentFrame(tab, request);
  const interrupted = new AbortController();
  const signal = AbortSignal.any([interrupted.signal, request]);
  const visible = view.getVisible();
  const background = !visible || hidden(window);
  const hostFocused = tab.owner.isFocused();
  const throttle = wc.getBackgroundThrottling();
  const release = background ? borrowView(window, view, true) : undefined;
  const cancel = (closing: boolean) => {
    interrupted.abort(new Error(closing ? "Browser tab was closed or detached" : "Browser layout changed during input. Check the page before retrying."));
    // A new layout must always apply to the main window, even mid-gesture.
    release?.(!closing);
  };
  const changed = () => cancel(false);
  tab.cancelInput = cancel;
  // A parked tab remains on its own hidden surface across host visibility
  // changes. A layout that selects or closes it still cancels the action.
  const stop = visible ? watchVisibility(window, changed) : undefined;
  function current() {
    signal.throwIfAborted();
    check();
    if (tab.revision !== revision || wc.isLoadingMainFrame()) throw new Error("Page changed during input. Check the page before retrying.");
  }
  try {
    // Reapply to the current surface after a window move or renderer swap.
    wc.setBackgroundThrottling(false);
    if (background) await paint(wc, signal, true);
    current();
    return await dispatch(tab, args, signal, current, background);
  } finally {
    stop?.();
    delete tab.cancelInput;
    release?.(tab.view === view);
    if (throttle && !wc.isDestroyed()) wc.setBackgroundThrottling(true);
    if (hostFocused && !window.isDestroyed() && window.isFocused() && !wc.isDestroyed() && wc.isFocused()
      && !tab.owner.isDestroyed()) tab.owner.focus();
  }
}

async function dispatch(tab: Browser, args: BrowserInput, signal: AbortSignal, current: () => void, background: boolean) {
  const wc = tab.contents!, revision = tab.revision, action = args.action!;
  const page = (input: BrowserInput, point?: Point) => {
    current();
    return interruptible(operatePage(wc, "computer", input, revision, point), signal);
  };
  if (action === "scroll_to") {
    return page(args);
  }
  if (action === "type" || action === "key") {
    const sequence = action === "key" ? parseKeys(args.text!, args.repeat ?? 1) : [];
    const { beforeTyping } = await page(args.ref ? { action, ref: args.ref } : { action });
    current();
    if (action === "type") {
      await interruptible(wc.insertText(args.text!), signal);
      // A page can navigate, move focus or hang after accepting the input.
      // Only the observation is optional. Never repeat the insertion.
      if (beforeTyping) {
        try {
          current();
          const timeout = AbortSignal.any([signal, AbortSignal.timeout(700)]);
          const typingNotice = await evaluate(wc, typingNoticeCode(beforeTyping, revision, args.text!), timeout);
          current();
          if (typingNotice) return { ok: true, typingNotice };
        } catch { signal.throwIfAborted(); }
      }
      return { ok: true };
    }
    for (const [i, { down, char, selectAll }] of sequence.entries()) {
      // Tab and page handlers may move focus between presses.
      if (i) await page({ action: "key" });
      const result = await observed(wc, signal, "keydown", () => {
        current();
        tab.userInput.send(wc, down);
        try {
          if (char) tab.userInput.send(wc, { ...down, type: "char", keyCode: char });
        } finally {
          if (!wc.isDestroyed()) tab.userInput.send(wc, { ...down, type: "keyUp" });
        }
      });
      // macOS normally implements Cmd+A via the focused application menu.
      if (selectAll && !result.prevented && process.platform === "darwin") {
        current();
        await evaluate(wc, selectText, signal);
      }
    }
    return { ok: true, pressed: sequence.length };
  }

  const mods = modifiers(args.modifiers);
  const frame = args.coordinate ? await currentFrame(tab, signal) : undefined;
  // Electron routes view-local DIPs through Chromium's device emulation.
  // Only DOM hit tests and ref centers need the CSS-to-view transform.
  const viewport = tab.emulation.size ? await evaluate(wc,
    "[visualViewport.scale,visualViewport.offsetLeft,visualViewport.offsetTop]", signal) as number[] : undefined;
  const zoom = wc.getZoomFactor() * tab.emulation.scale * (viewport?.[0] ?? 1);
  const dx = viewport?.[1] ?? 0, dy = viewport?.[2] ?? 0;
  const css = ([x, y]: Point): Point => [x / zoom + dx, y / zoom + dy];
  const target = async (coordinate?: Point): Promise<Point> => {
    if (frame && coordinate) {
      const [x, y] = framePoint(frame, coordinate);
      await page(args, css([x, y]));
      return [x, y];
    }
    const { point: [x, y] } = await page(args);
    const point: Point = [Math.floor((x - dx) * zoom), Math.floor((y - dy) * zoom)];
    if (viewport) {
      const { width, height } = tab.view!.getBounds();
      if (point[0] < 0 || point[1] < 0 || point[0] >= width || point[1] >= height) {
        throw new Error("Target is outside the simulated viewport. Scroll to the element first.");
      }
    }
    return point;
  };
  const move = ([x, y]: Point, pressed = false) => {
    current();
    tab.userInput.send(wc, { type: "mouseMove", x, y, ...(pressed && { button: "left", modifiers: ["leftbuttondown"] }) });
  };
  // Only retry locating a covered ref. Recompute its position each time,
  // including after hover, and never replay a press or follow a replacement.
  async function locate() {
    for (let attempt = 0; ; attempt++) {
      try {
        const end = await target(args.coordinate);
        const start = args.start_coordinate ? await target(args.start_coordinate) : end;
        if (action !== "hover" && action !== "scroll") {
          move(start);
          await page(args, css(start));
        }
        return { start, end };
      } catch (error) {
        if (!(error instanceof CoveredTarget) || !args.ref || attempt >= 3) throw error;
        await delay(200, undefined, { signal });
      }
    }
  }
  const { start, end } = await locate();
  const [x, y] = start;
  if (action === "hover") {
    await observed(wc, signal, "mousemove", () => move(end));
    await paint(wc, signal, background);
    return { ok: true };
  }
  if (action === "scroll") {
    const dir = args.scroll_direction!;
    const delta = Math.round((args.scroll_amount ?? 3) * 100) * (dir === "up" || dir === "left" ? 1 : -1);
    const horizontal = dir === "left" || dir === "right";
    await observed(wc, signal, "wheel", () => {
      current();
      tab.userInput.send(wc, { type: "mouseWheel", x, y, canScroll: true, hasPreciseScrollingDeltas: true,
        deltaX: horizontal ? delta : 0, deltaY: horizontal ? 0 : delta });
    });
    await paint(wc, signal, background);
    return { ok: true };
  }
  const button = action === "right_click" ? "right" : "left";
  const count = action === "triple_click" ? 3 : action === "double_click" ? 2 : 1;
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    if (clickCount > 1) await page(args, css(start));
    if (frame) await currentFrame(tab, signal);
    current();
    let last = start;
    let pressed = false;
    try {
      await observed(wc, signal, "mousedown", () => {
        current();
        if (button === "right") tab.suppressMenuUntil = Date.now() + 500;
        tab.userInput.send(wc, { type: "mouseDown", x, y, button, clickCount, modifiers: mods });
        pressed = true;
      });
      if (action === "left_click_drag") {
        const dx = end[0] - x, dy = end[1] - y;
        const steps = Math.min(20, Math.max(2, Math.ceil(Math.hypot(dx, dy) / 20)));
        for (let i = 1; i < steps; i++) {
          const point: Point = [x + Math.round(dx * i / steps), y + Math.round(dy * i / steps)];
          move(point, true);
          last = point;
          await delay(16, undefined, { signal });
        }
        await page(args, css(end));
        await currentFrame(tab, signal);
        move(end, true);
        last = end;
      }
    } finally {
      if (pressed && !wc.isDestroyed()) tab.userInput.send(wc, { type: "mouseUp", x: last[0], y: last[1], button, clickCount, modifiers: mods });
    }
  }
  return { ok: true };
}
