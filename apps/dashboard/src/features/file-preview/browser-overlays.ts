// One observer per mounted native viewport. Only visible layers count, and a
// modal's backdrop covers the entire window even if its card is on the left.
const layers = [
  "dialog[open]", ":popover-open:not(.ui-toast-region)", '[role="dialog"]:not([popover])',
  '[role="alertdialog"]', '[role="menu"]:not([popover])', '[role="listbox"]',
  ".app-sidebar.is-peek", ".sidebar-dismiss", ".ui-toast:not(:empty)",
].join(", ");
const dismissible = ':popover-open:is([popover="auto"], [popover=""], [popover="hint"])';

export function dismissBrowserMenus() {
  // Let each Popover's native toggle event update its React state.
  for (const layer of document.querySelectorAll<HTMLElement>(dismissible)) {
    if (layer.matches(":popover-open")) layer.hidePopover();
  }
}

export function observeBrowserOverlays(
  viewport: HTMLElement, report: (rect: DOMRect, count: number, menu: boolean) => void,
) {
  let frame = 0, movingFrames = 0, disposed = false;
  let observed = new Set<Element>();
  const resize = new ResizeObserver(update);
  const attributes = new MutationObserver(schedule);

  function update() {
    if (disposed || !viewport.isConnected) return;
    const rect = viewport.getBoundingClientRect();
    const current = new Set(document.querySelectorAll(layers));
    let count = 0, menu = false;
    for (const layer of current) {
      if (!observed.has(layer)) resize.observe(layer);
      if (!layer.checkVisibility({ visibilityProperty: true })) continue;
      const box = layer.getBoundingClientRect();
      if (layer.matches('dialog:modal, [aria-modal="true"]') ||
        box.width && box.height && box.left < rect.right && box.right > rect.left &&
        box.top < rect.bottom && box.bottom > rect.top) count++;
      if (layer.matches(dismissible)) menu = true;
    }
    // Recompute the count from live nodes. Removing a nested portal without
    // a closing toggle must neither leak a blocker nor release its parent.
    for (const layer of observed) if (!current.has(layer)) resize.unobserve(layer);
    if (current.size !== observed.size || [...current].some(layer => !observed.has(layer))) {
      attributes.disconnect();
      for (const layer of current) attributes.observe(layer, { attributeFilter: ["style", "class", "hidden"] });
      observed = current;
    }
    report(rect, count, menu);
    // CSS transforms can cross a pane boundary without any resize. Only track
    // the opening motion, then measure the final position on transitionend.
    if (movingFrames > 0 && observed.size) {
      movingFrames--;
      schedule();
    }
  }

  function schedule() {
    if (frame || disposed) return;
    frame = requestAnimationFrame(() => { frame = 0; update(); });
  }
  function toggling() { queueMicrotask(update); }
  function scrolled() { if (observed.size) schedule(); }
  function moved(event: Event) {
    if (!(event.target instanceof Element) || !observed.has(event.target)) return;
    if (event.type === "transitionrun" || event.type === "animationstart") movingFrames = 15;
    schedule();
  }
  const mutations = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "attributes" || record.target === document.body ||
        record.target instanceof Element && record.target.matches(".ui-toast")) return schedule();
      // Avoid a whole-document measurement for each streamed message delta.
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node instanceof Element && (observed.has(node) || node.matches(layers) ||
          node.querySelector(layers) || [...observed].some(layer => node.contains(layer)))) return schedule();
      }
    }
  });
  mutations.observe(document.body, { subtree: true, childList: true, attributeFilter: ["open", "role", "aria-modal"] });
  mutations.observe(viewport, { attributeFilter: ["data-blank"] });
  const sidebar = document.querySelector(".app-sidebar");
  if (sidebar) mutations.observe(sidebar, { attributeFilter: ["class"] });
  resize.observe(viewport);
  window.addEventListener("resize", schedule);
  document.addEventListener("beforetoggle", toggling, true);
  document.addEventListener("toggle", update, true);
  const motion = ["transitionrun", "transitionend", "animationstart", "animationend"];
  for (const name of motion) document.addEventListener(name, moved, true);
  document.addEventListener("scroll", scrolled, true);
  update();
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    mutations.disconnect();
    attributes.disconnect();
    window.removeEventListener("resize", schedule);
    document.removeEventListener("beforetoggle", toggling, true);
    document.removeEventListener("toggle", update, true);
    for (const name of motion) document.removeEventListener(name, moved, true);
    document.removeEventListener("scroll", scrolled, true);
  };
}
