import type { BrowserMount, ManualToolsBridge } from "@lxe/desktop-protocol";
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
      if (!guests.has(mount.mountSrc)) showBrowserGuest(document.body, mount, api)();
      update(mount.sessionId, layout => presentBrowserTab(layout, {
        key: mount.id, kind: "browser", name: mount.title || label, url: mount.url,
      }, background));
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

const guests = new Map<string, HTMLIFrameElement>();

/** Move the connected iframe atomically so switching tabs preserves its guest. */
export function showBrowserGuest(viewport: HTMLElement, mount: BrowserMount, api: ManualToolsBridge): () => void {
  const { mountSrc } = mount;
  let frame = guests.get(mountSrc);
  if (!frame) {
    frame = document.createElement("iframe");
    frame.className = "sidebar-browser-frame";
    frame.title = mount.title || "Browser";
    viewport.appendChild(frame);
    const body = frame.contentDocument!.body;
    body.style.margin = "0";
    const webview = document.createElement("webview");
    webview.setAttribute("allowpopups", "");
    webview.setAttribute("src", mountSrc);
    webview.style.height = "100vh";
    body.appendChild(webview);
    const unsubscribe = api.subscribe(event => {
      if (event.kind !== "browser.release" || event.mountSrc !== mountSrc) return;
      unsubscribe();
      guests.get(mountSrc)?.remove();
      guests.delete(mountSrc);
    });
    guests.set(mountSrc, frame);
  } else viewport.moveBefore(frame, null);
  frame.inert = false;
  return () => {
    if (frame.parentElement !== viewport) return;
    frame.inert = true;
    if (viewport !== document.body) document.body.moveBefore(frame, null);
  };
}
