import type { BrowserLayout, BrowserMount, ManualToolsBridge } from "@lxe/desktop-protocol";
import { dismissBrowserMenus, observeBrowserOverlays } from "./browser-overlays";

export function bindBrowserViewport(
  element: HTMLElement, mount: BrowserMount, api: ManualToolsBridge,
  expired: () => void, fail: (cause: unknown) => void,
) {
  const { sessionId, id, viewId } = mount;
  const send = (layout: BrowserLayout | null) => api.call({ operation: "browser.layout", input: { sessionId, id, viewId, layout } });
  const canvas = element.closest(".app-content-frame");
  const clear = () => { element.style.backgroundImage = ""; element.style.backgroundSize = ""; };
  let previous: BrowserLayout | undefined, scale = window.devicePixelRatio;
  let generation = 0, timeout = 0, frame = 0;
  function cancel() {
    generation++;
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
  }

  function cover(layout: BrowserLayout) {
    const current = generation;
    const hide = () => {
      if (generation !== current) return;
      cancel();
      void place({ ...layout, mode: "covered" });
    };
    // A slow compositor or a failed decode must not keep a native view on top
    // of a dialog. The host blocks input from the start of capture.
    timeout = window.setTimeout(hide, 500);
    void send(layout).then(async result => {
      if (generation !== current) return;
      if (!result) { cancel(); expired(); return; }
      if (!result.frame) { hide(); return; }
      const image = new Image();
      image.src = result.frame;
      await image.decode();
      if (generation !== current) return;
      if (result.size) element.style.backgroundSize = `${result.size.width}px ${result.size.height}px`;
      element.style.backgroundImage = `url("${result.frame}")`;
      // Give the Dashboard a paint between installing the JPEG and hiding the guest.
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(hide); });
    }).catch(hide);
  }

  async function place(layout: BrowserLayout) {
    const current = generation;
    try {
      const result = await send(layout);
      if (current !== generation) return;
      if (!result) { expired(); return; }
      if (layout.mode !== "covered" && element.style.backgroundImage) frame = requestAnimationFrame(clear);
    } catch (cause) { if (current === generation) fail(cause); }
  }

  const unsubscribe = api.subscribe(event => {
    if (event.kind === "browser.press" && event.sessionId === sessionId && event.id === id &&
      event.viewId === viewId && previous?.mode === "menu") dismissBrowserMenus();
  });
  const stop = observeBrowserOverlays(element, (rect, count, menu) => {
    const { x, y, width, height } = rect;
    const hidden = !width || !height || element.hasAttribute("data-blank") || !element.checkVisibility({ visibilityProperty: true });
    const mode = hidden ? "hidden" : count > 0 ? "capture" : menu ? "menu" : "live";
    // One capture for the entire interval, including nested layers and resizes.
    // Restoration always uses the latest measured bounds.
    if (mode === "capture" && previous?.mode === "capture") return;
    const radius = canvas ? parseFloat(getComputedStyle(canvas).borderBottomRightRadius) || 0 : 0;
    if (previous?.mode === mode && scale === window.devicePixelRatio && previous.x === x && previous.y === y &&
      previous.width === width && previous.height === height && previous.radius === radius) return;
    scale = window.devicePixelRatio;
    cancel();
    previous = { x, y, width, height, radius, mode };
    if (mode === "capture") cover(previous);
    else {
      if (hidden) clear();
      void place(previous);
    }
  });
  return () => {
    stop();
    unsubscribe();
    cancel();
    clear();
    void send(null).catch(() => {});
  };
}
