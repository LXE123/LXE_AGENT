import type { WebContents } from "electron";
import { interruptible } from "./browser-page";
import type { Browser } from "./browsers";

export const TOOL_LINGER_MS = 30_000;

// Keep a sequence of MCP steps responsive even while the view is hidden.
export class BrowserActivity {
  private timer?: NodeJS.Timeout;
  private guest?: WebContents;
  private restoreThrottle = false;

  get active() { return !!this.guest; }

  begin(wc: WebContents) {
    clearTimeout(this.timer);
    if (this.guest === wc) return;
    this.clear();
    this.guest = wc;
    this.restoreThrottle = wc.getBackgroundThrottling();
    if (this.restoreThrottle) wc.setBackgroundThrottling(false);
  }

  end(enforce: () => void) {
    if (!this.guest) return;
    this.timer = setTimeout(() => { this.clear(); enforce(); }, TOOL_LINGER_MS);
    this.timer.unref();
  }

  clear() {
    clearTimeout(this.timer);
    const guest = this.guest;
    delete this.guest;
    if (guest && !guest.isDestroyed() && this.restoreThrottle) guest.setBackgroundThrottling(true);
  }
}

// Runs in an isolated world. No field values, file names or markup leave it.
function mayHaveEdits() {
  function edited(root: Document | ShadowRoot): boolean {
    const doc = root.ownerDocument ?? (root as Document);
    const realm = doc.defaultView;
    if (!realm || doc.designMode === "on") return true;
    const tree = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = tree.nextNode(); node; node = tree.nextNode()) {
      const el = node as Element;
      if (el instanceof realm.HTMLElement && el.isContentEditable) return true;
      if (el instanceof realm.HTMLInputElement) {
        if (el.type === "file" && el.files?.length) return true;
        if (el.type === "radio" || el.type === "checkbox") {
          if (el.checked !== el.defaultChecked) return true;
        } else if (!["hidden", "submit", "reset", "button", "image"].includes(el.type) && el.value !== el.defaultValue) return true;
      }
      if (el instanceof realm.HTMLTextAreaElement && el.value !== el.defaultValue) return true;
      if (el instanceof realm.HTMLSelectElement) {
        const options = Array.from(el.options);
        if (el.multiple ? options.some(o => o.selected !== o.defaultSelected)
          : el.selectedIndex !== Math.max(0, options.map(o => o.defaultSelected).lastIndexOf(true))) return true;
      }
      if (el.shadowRoot && edited(el.shadowRoot)) return true;
      if (el instanceof realm.HTMLIFrameElement) {
        if (el.contentDocument ? edited(el.contentDocument) : root.activeElement === el) return true;
      }
    }
    return false;
  }
  return edited(document);
}

export async function canSuspendBrowser(tab: Browser) {
  const wc = tab.contents, revision = tab.revision;
  if (!wc || wc.isDestroyed() || wc.isDevToolsOpened()) return false;
  if (!tab.snapshot.url) return true;
  const signal = AbortSignal.timeout(1500);
  const changed = () => tab.contents !== wc || wc.isDestroyed() || tab.revision !== revision || wc.isLoading();
  const edited = await interruptible(wc.executeJavaScriptInIsolatedWorld(1004, [
    { code: `(${mayHaveEdits.toString()})()` },
  ]), signal);
  if (edited !== false || changed()) return false;
  // Never attach a debugger or resume one in cooldown for a budget check.
  if (tab.cdp?.connected && wc.debugger.isAttached()) {
    const debug = wc.debugger;
    const group = "sidebar-suspension";
    try {
      const { result } = await interruptible(debug.sendCommand("Runtime.evaluate",
        { expression: "window", objectGroup: group, timeout: 500 }), signal);
      if (!result?.objectId || changed()) return false;
      const { listeners } = await interruptible(debug.sendCommand("DOMDebugger.getEventListeners",
        { objectId: result.objectId }), signal);
      if (listeners.some((item: { type: string }) => item.type === "beforeunload")) return false;
    } finally {
      if (!wc.isDestroyed() && debug.isAttached()) void debug.sendCommand("Runtime.releaseObjectGroup", { objectGroup: group }).catch(() => {});
    }
  }
  return !changed();
}
