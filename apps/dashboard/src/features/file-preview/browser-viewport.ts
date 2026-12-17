import type { BrowserLayout, BrowserMount, ManualToolsBridge } from "@lxe/desktop-protocol";

// Native children sit above the entire document, including the HTML top layer.
// Auto popovers also need the first outside click for light dismissal.
const overlays = ':popover-open, [role="dialog"]:not([popover]), .app-sidebar.is-peek, .sidebar-dismiss, .ui-toast';

function covered(rect: DOMRect) {
  if (document.querySelector('dialog[open], [popover="auto"]:popover-open')) return true;
  for (const layer of document.querySelectorAll(overlays)) {
    const box = layer.getBoundingClientRect();
    if (box.width && box.height && box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top) return true;
  }
  return false;
}

export function bindBrowserViewport(
  element: HTMLElement, mount: BrowserMount, api: ManualToolsBridge,
  expired: () => void, fail: (cause: unknown) => void,
) {
  const { sessionId, id, viewId } = mount;
  const send = (layout: BrowserLayout | null) => api.call({ operation: "browser.layout", input: { sessionId, id, viewId, layout } });
  let disposed = false, pending = 0, generation = 0, previous: BrowserLayout | undefined;
  let scale = window.devicePixelRatio;
  const canvas = element.closest(".app-content-frame");
  const clear = () => { element.style.backgroundImage = ""; };

  function update() {
    if (disposed || !element.isConnected) return;
    const rect = element.getBoundingClientRect();
    const { x, y, width, height } = rect;
    const radius = canvas ? parseFloat(getComputedStyle(canvas).borderBottomRightRadius) || 0 : 0;
    const hidden = element.hasAttribute("data-blank") || !element.checkVisibility({ visibilityProperty: true });
    const layout = { x, y, width, height, radius, covered: hidden || covered(rect) };
    if (previous && scale === window.devicePixelRatio && previous.covered === layout.covered &&
      previous.x === x && previous.y === y && previous.width === width && previous.height === height && previous.radius === radius) return;
    scale = window.devicePixelRatio;
    if (!layout.covered || !previous?.covered) { generation++; clear(); }
    const current = generation;
    previous = layout;
    void send(layout).then(result => {
      if (disposed || current !== generation) return;
      if (!result) { expired(); return; }
      if (result.frame && layout.covered) element.style.backgroundImage = `url("${result.frame}")`;
    }).catch(cause => { if (!disposed) fail(cause); });
  }
  function schedule() {
    if (pending || disposed) return;
    pending = requestAnimationFrame(() => { pending = 0; update(); });
  }
  // A popover changes its top-layer state without changing any DOM attribute.
  function toggling() { queueMicrotask(update); }
  const size = new ResizeObserver(update);
  size.observe(element);
  // Keep streamed conversation content out of layout measurement. Dialogs can
  // also unmount without a final toggle event, including while a menu is open.
  const mutations = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "attributes" || record.target === document.body) return schedule();
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node instanceof Element && node.matches("dialog, [popover], [role=dialog], .sidebar-dismiss, .ui-toast")) return schedule();
      }
    }
  });
  mutations.observe(document.body, { subtree: true, childList: true });
  mutations.observe(element, { attributes: true, attributeFilter: ["data-blank"] });
  const sidebar = document.querySelector(".app-sidebar");
  if (sidebar) mutations.observe(sidebar, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("resize", schedule);
  document.addEventListener("beforetoggle", toggling, true);
  document.addEventListener("toggle", update, true);
  document.addEventListener("transitionend", schedule, true);
  update();
  return () => {
    disposed = true;
    cancelAnimationFrame(pending);
    size.disconnect();
    mutations.disconnect();
    window.removeEventListener("resize", schedule);
    document.removeEventListener("beforetoggle", toggling, true);
    document.removeEventListener("toggle", update, true);
    document.removeEventListener("transitionend", schedule, true);
    clear();
    void send(null).catch(() => {});
  };
}
