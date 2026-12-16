import { bindBrowserLayouts, showBrowserGuest, watchBrowserTabs } from "../../../dashboard/src/features/file-preview/browser-guests";
import { emptyLayout, type PreviewLayout } from "../../../dashboard/src/features/file-preview/layout-state";

const api = window.lxe.tools;
const layouts = new Map<string, PreviewLayout>();
let hide: (() => void) | undefined;
const unbind = bindBrowserLayouts((session, update) => {
  const next = update(layouts.get(session) ?? emptyLayout());
  layouts.set(session, next);
  if (session === "local") document.body.dataset.active = next.active;
});
window.addEventListener("leave-conversations", unbind, { once: true });
watchBrowserTabs(api, "Browser");
api.subscribe(event => {
  if (event.kind !== "browser.present" || event.mount.sessionId !== "local" || event.background) return;
  const mount = event.mount;
  hide?.();
  hide = showBrowserGuest(document.querySelector("main")!, mount, api);
  void api.call({ operation: "browser.visible", input: { id: mount.id, sessionId: "local", mountSrc: mount.mountSrc, visible: true } });
});
document.body.dataset.ready = "ok";
