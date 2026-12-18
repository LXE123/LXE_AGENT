import { bindBrowserLayouts, watchBrowserTabs } from "../../../dashboard/src/features/file-preview/browser-guests";
import { bindBrowserViewport } from "../../../dashboard/src/features/file-preview/browser-viewport";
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
window.addEventListener("collapse", () => {
  layouts.get("local")!.shown = false;
  hide?.();
  hide = undefined;
});
api.subscribe(event => {
  if (event.kind !== "browser.present" || event.mount.sessionId !== "local" || event.background) return;
  if (!layouts.get("local")?.shown) return;
  const mount = event.mount;
  hide?.();
  const fail = (error?: unknown) => { throw new Error(String(error ?? "unexpected stale view")); };
  hide = bindBrowserViewport(document.querySelector("main")!, mount, api, fail, fail);
});
document.body.dataset.ready = "ok";
