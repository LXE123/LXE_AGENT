import type { ManualToolsBridge } from "@lxe/desktop-protocol";
import { dismissBrowserTab, presentBrowserTab, restoreLayout, type PreviewLayout } from "./layout-state";

type Change = (layout: PreviewLayout) => PreviewLayout;
let updateLayout: ((session: string, change: Change) => void) | undefined;

export function bindBrowserLayouts(update: NonNullable<typeof updateLayout>) {
  updateLayout = update;
  return () => { if (updateLayout === update) updateLayout = undefined; };
}

// The conversation page can be unmounted while a Feishu or background turn is running.
export function watchBrowserTabs(api: ManualToolsBridge, label: string) {
  function update(session: string, change: Change) {
    if (updateLayout) return updateLayout(session, change);
    try {
      const next = change(restoreLayout(window.localStorage, session));
      window.localStorage.setItem(`lxe.file-preview.v1.${session}`, JSON.stringify(next));
    } catch { /* Optional view preferences. */ }
  }
  return api.subscribe(event => {
    if (event.kind === "browser.present") {
      const { mount, background } = event;
      update(mount.sessionId, layout => presentBrowserTab(layout, {
        key: mount.id, kind: "browser", name: mount.title || label, url: mount.url,
      }, background, event.reveal));
    } else if (event.kind === "browser.open") {
      // A popup is mounted lazily on selection. A hidden opener must not replace the current view.
      update(event.sessionId, layout => presentBrowserTab(layout, {
        key: event.id, name: label, kind: "browser", url: event.url,
      }, event.background));
    } else if (event.kind === "browser.state" && !updateLayout) {
      const { sessionId, id, title, url } = event.snapshot;
      update(sessionId, layout => ({ ...layout, tabs: layout.tabs.map(tab =>
        tab.key === id ? { ...tab, name: title || label, url } : tab) }));
    } else if (event.kind === "browser.dismiss") {
      update(event.sessionId, layout => dismissBrowserTab(layout, event.id));
    }
  });
}
