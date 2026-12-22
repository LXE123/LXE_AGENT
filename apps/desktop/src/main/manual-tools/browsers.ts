import { BrowserWindow, Menu, WebContentsView, type NavigationEntry, type Session, type WebContents } from "electron";
import { BrowserStorage } from "./browser-storage";
import { randomUUID } from "node:crypto";
import type { BrowserLayout, BrowserMount, BrowserSize, BrowserSnapshot, ManualToolEvent } from "@lxe/desktop-protocol";
import { BrowserEmulation } from "./browser-emulation";
import { BrowserActivity, canSuspendBrowser } from "./browser-activity";
import { captureBrowserPage } from "./browser-capture";
import { fitsFrame, type Frame } from "./browser-coordinates";
import { runBrowserInput } from "./browser-input";
import { BrowserUserInput } from "./browser-user-input";
import { evaluatePage } from "./browser-javascript";
import { BrowserCdp } from "./browser-cdp";
import type { BrowserInput } from "../gateway/browser-tools";
import { watchFavicons } from "./favicon";
import { WindowTabBudget, type TrackedPage } from "./tab-budget";

export interface Browser {
  emulation: BrowserEmulation;
  userInput: BrowserUserInput;
  activity: BrowserActivity;
  navigation?: Navigation;
  cdp?: BrowserCdp;
  agentCreated?: boolean;
  selected?: boolean;
  operating?: boolean;
  cancelCapture?: (closing: boolean) => void;
  frame?: Frame;
  cancelInput?: (closing: boolean) => void;
  suppressMenuUntil?: number;
  revision: number;
  ready: boolean;
  owner: WebContents;
  profile: Session;
  snapshot: BrowserSnapshot;
  favicon: string | null;
  view?: WebContentsView;
  display?: BrowserLayout["mode"];
  readonly contents: WebContents | undefined;
  history?: { entries: NavigationEntry[]; index: number };
  restoring: boolean;
  budgetPage: TrackedPage;
}

export function browserUrl(raw: string): string {
  const value = raw.trim();
  const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Browser URLs must use HTTP or HTTPS without embedded credentials");
  return url.href;
}

// A new load displaces the previous ticket even for a reload of the same URL.
interface Navigation {
  target: string;
  started?: boolean;
  committed?: boolean;
  failure?: string;
}

export class ManualBrowsers {
  private recording?: AbortSignal;
  private readonly items = new Map<string, Browser>();
  readonly storage = new BrowserStorage(profile => this.configureProfile(profile));
  private readonly windows = new Map<WebContents, WindowTabBudget>();
  constructor(private readonly window: () => BrowserWindow | undefined, private readonly emit: (event: ManualToolEvent) => void) {}

  recordDiagnostics(lifetime: AbortSignal) {
    if (lifetime.aborted) return;
    this.recording = lifetime;
    for (const tab of this.items.values()) {
      if (!tab.contents) continue;
      if (tab.cdp && !tab.cdp.diagnostics) tab.cdp.close();
      if (!tab.cdp?.diagnostics) tab.cdp = new BrowserCdp(tab.contents);
      this.prepare(tab);
    }
    lifetime.addEventListener("abort", () => {
      if (this.recording !== lifetime) return;
      delete this.recording;
      for (const tab of this.items.values()) {
        tab.activity.clear();
        tab.userInput = new BrowserUserInput();
        tab.cdp?.close();
        delete tab.cdp;
        tab.emulation.reset();
        tab.emulation.scheme = undefined;
        delete tab.frame;
        delete tab.snapshot.viewportError;
        tab.cancelCapture?.(false);
        if (tab.contents) {
          if (tab.emulation.active) {
            tab.cdp = new BrowserCdp(tab.contents, false);
            this.prepare(tab);
          }
          tab.view?.setBounds(tab.emulation.geometry().bounds);
        }
        this.publish(tab);
      }
      for (const budget of this.windows.values()) budget.enforce();
    }, { once: true });
  }

  private configureProfile(profile: Session) {
    profile.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    profile.setPermissionCheckHandler(() => false);
    profile.setDevicePermissionHandler(() => false);
    profile.setDisplayMediaRequestHandler((_request, callback) => callback({}));
    profile.on("will-download", (event, item, contents) => {
      const url = item.getURL();
      event.preventDefault();
      const entry = [...this.items.values()].find(item => item.contents === contents);
      if (entry) {
        entry.snapshot.warning = "Downloads are disabled in this browser";
        if (entry.navigation && !entry.navigation.committed && entry.navigation.target === url) {
          entry.navigation.failure = entry.snapshot.warning;
        }
        this.publish(entry);
      }
    });
  }

  storageKey(sessionId: string, id: string) {
    const tab = this.owned(sessionId, id);
    return tab && this.storage.keyOf(tab.profile);
  }

  resetStorage(mode: BrowserStorage["mode"], key?: string) {
    return this.storage.reset(mode, key, profiles => {
      for (const tab of this.items.values()) {
        if (!profiles.has(tab.profile)) continue;
        const { sessionId, id, url } = tab.snapshot;
        this.close(sessionId, id);
        // Keep the saved URL, but never replay a navigation after signing out.
        this.emit({ kind: "browser.reset", sessionId, id, url });
      }
    });
  }

  private owned(sessionId: string, id: string) {
    const tab = this.items.get(id);
    if (tab && tab.snapshot.sessionId !== sessionId) throw new Error("Browser belongs to another session");
    return tab;
  }

  private validate(raw: string): string {
    const url = browserUrl(raw), renderer = this.window()?.webContents.getURL();
    if (renderer && new URL(url).origin === new URL(renderer).origin) throw new Error("The application renderer cannot be opened in the browser panel");
    return url;
  }

  get(sessionId: string, id: string): BrowserSnapshot | null {
    const tab = this.owned(sessionId, id);
    return tab ? { ...tab.snapshot } : null;
  }

  tabs(sessionId: string): Browser[] {
    return [...this.items.values()].filter(tab => tab.snapshot.sessionId === sessionId);
  }

  private select(tab: Browser) {
    for (const other of this.tabs(tab.snapshot.sessionId)) other.selected = other === tab;
  }

  presentCreated(mount: BrowserMount, background: boolean): Browser {
    const tab = this.owned(mount.sessionId, mount.id);
    if (!tab || tab.contents?.id !== mount.viewId) throw new Error("Browser mount expired");
    tab.agentCreated = true;
    if (!background) this.select(tab);
    this.emit({ kind: "browser.present", mount, background });
    return tab;
  }

  resume(tab: Browser, reveal: boolean) {
    const mount = this.mount(tab);
    this.select(tab);
    this.emit({ kind: "browser.present", mount, background: false, reveal });
  }

  paneState(tab: Browser) {
    const window = this.window();
    if (!tab.view) return "suspended";
    if (!tab.selected) return "background";
    if (!window || window.isDestroyed() || !window.isVisible() || window.isMinimized() || !tab.budgetPage.visible) return "hidden";
    if (tab.display === "capture" || tab.display === "covered") return "covered";
    return tab.display !== "hidden" && tab.view.getVisible() && tab.snapshot.url ? "displayed" : "hidden";
  }

  dismiss(tab: Browser): void {
    if (!tab.agentCreated) throw new Error("Only browser tabs created by the agent can be closed");
    const { sessionId, id } = tab.snapshot;
    this.close(sessionId, id);
    this.emit({ kind: "browser.dismiss", sessionId, id });
  }

  finishOperation(tab: Browser) {
    tab.operating = false;
    tab.activity.end(() => this.windows.get(tab.owner)?.enforce());
    this.windows.get(tab.owner)?.enforce();
  }

  async capture(tab: Browser, signal: AbortSignal) {
    const window = this.window();
    if (!window || window.isDestroyed() || window.webContents !== tab.owner || !tab.view) {
      throw new Error("Browser tab was closed or detached");
    }
    return captureBrowserPage(window, tab, signal);
  }

  javascript(tab: Browser, text: string, signal: AbortSignal, check: () => void) {
    return evaluatePage(tab, text, signal, check);
  }

  input(tab: Browser, args: BrowserInput, signal: AbortSignal, check: () => void) {
    const window = this.window();
    if (!window || window.isDestroyed() || window.webContents !== tab.owner || !tab.view) {
      throw new Error("Browser tab was closed or detached");
    }
    return runBrowserInput(window, tab, args, signal, check);
  }

  private newTab(owner: WebContents, profile: Session, sessionId: string, id: string, url: string): Browser {
    const tab: Browser = { owner, profile, emulation: new BrowserEmulation(), get contents() { return this.view?.webContents; },
      activity: new BrowserActivity(), userInput: new BrowserUserInput(), restoring: false, favicon: null, revision: 0, ready: false,
      budgetPage: this.budgetFor(owner).track(`chat:${sessionId}`, {
        isLive: () => !!tab.contents && !tab.contents.isDestroyed(),
        isBusy: () => !!tab.operating || tab.activity.active || tab.emulation.syncing ||
          tab.restoring || !!tab.contents?.isLoading() || !!tab.contents?.isCurrentlyAudible(),
        canSuspend: () => canSuspendBrowser(tab),
        suspend: () => this.suspend(tab),
      }),
      snapshot: { id, sessionId, url, title: "", loading: false, canGoBack: false, canGoForward: false, error: "" } };
    this.items.set(id, tab);
    return tab;
  }

  create(sessionId: string, id: string, directory: string, initial?: string): BrowserMount {
    const owner = this.window()?.webContents;
    if (!owner || owner.isDestroyed()) throw new Error("Desktop window is unavailable");
    let tab = this.owned(sessionId, id);
    if (!tab) {
      const url = initial ? this.validate(initial) : "";
      tab = this.newTab(owner, this.storage.open(this.storage.key(sessionId, directory)), sessionId, id, url);
    }
    return this.mount(tab);
  }

  mountExisting(sessionId: string, id: string) {
    const tab = this.owned(sessionId, id);
    return tab ? this.mount(tab) : null;
  }

  private mount(tab: Browser): BrowserMount {
    const window = this.window();
    if (!window || tab.owner !== window.webContents || tab.owner.isDestroyed()) throw new Error("Browser belongs to another window");
    if (!tab.view) {
      const view = new WebContentsView({ webPreferences: {
        session: tab.profile, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
        webviewTag: false, disableDialogs: true,
      } });
      tab.view = view;
      // A background turn can run before the Dashboard has ever shown this session.
      view.setBounds(tab.emulation.geometry().bounds);
      view.setVisible(false);
      window.contentView.addChildView(view);
      tab.ready = false;
      this.bind(tab, view.webContents);
    }
    return { ...tab.snapshot, viewId: tab.view.webContents.id };
  }

  private bind(tab: Browser, wc: WebContents): void {
    if (this.recording || tab.emulation.active) tab.cdp = new BrowserCdp(wc, !!this.recording);
    const { id, sessionId } = tab.snapshot;
    const fail = (cause: unknown) => {
      if (tab.contents !== wc) return;
      tab.snapshot.error = String(cause); this.publish(tab);
    };
    const warn = (cause: unknown) => {
      if (tab.contents !== wc) return;
      tab.snapshot.warning = String(cause);
      this.publish(tab);
    };
    const guard = (event: { preventDefault(): void; url: string }) => { try { this.validate(event.url); } catch (error) { event.preventDefault(); warn(error); } };
    wc.on("will-navigate", guard);
    wc.on("will-redirect", guard);
    wc.setWindowOpenHandler(({ url, postBody }) => {
      // A URL-only sidebar tab cannot carry the original form data.
      if (postBody !== undefined || tab.contents !== wc) return { action: "deny" };
      try {
        const target = this.validate(url);
        const childId = `browser:${randomUUID()}`;
        this.newTab(tab.owner, tab.profile, sessionId, childId, target);
        this.emit({ kind: "browser.open", sessionId, id: childId, url: target, background: !tab.budgetPage.visible });
      } catch (error) { warn(error); }
      return { action: "deny" };
    });
    wc.on("input-event", (_event, input) => {
      if (tab.contents === wc && tab.display !== "capture") tab.userInput.observe(input.type);
    });
    wc.on("before-mouse-event", (event, input) => {
      if (tab.contents !== wc) return;
      // The JPEG is still being prepared. The native child must not consume a
      // click intended for the overlay, even though it is still on screen.
      if (tab.display === "capture") { event.preventDefault(); return; }
      if (!tab.cancelInput && tab.display === "menu" && input.type === "mouseDown" && tab.view?.getVisible()) {
        this.emit({ kind: "browser.press", sessionId, id, viewId: wc.id });
      }
    });
    wc.on("before-input-event", (event, input) => {
      if (tab.contents === wc && tab.display === "capture") { event.preventDefault(); return; }
      const refreshModifier = process.platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
      if (input.type !== "keyDown" || input.key.toLowerCase() !== "r" || !refreshModifier || input.alt || input.shift) return;
      if (tab.contents !== wc || !tab.budgetPage.visible) return;
      event.preventDefault();
      if (!input.isAutoRepeat) this.command(sessionId, id, "reload", "toolbar");
    });
    wc.on("context-menu", (_event, params) => {
      if (tab.suppressMenuUntil && Date.now() < tab.suppressMenuUntil) {
        delete tab.suppressMenuUntil;
        return;
      }
      const window = this.window();
      if (!window || window.isDestroyed()) return;
      Menu.buildFromTemplate(params.isEditable ? [{ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] : [{ role: "copy", enabled: Boolean(params.selectionText) }, { role: "selectAll" }]).popup({ window });
    });
    const update = () => { if (tab.contents === wc) this.publish(tab); };
    watchFavicons(wc, url => this.validate(url), data => {
      if (tab.contents !== wc) return;
      tab.favicon = data;
      this.emit({ kind: "browser.favicon", sessionId, id, data });
    });
    wc.on("did-start-navigation", event => {
      if (tab.contents === wc && event.isMainFrame) {
        const nav = tab.navigation;
        if (!nav || nav.started || nav.target !== event.url) tab.navigation = { target: event.url, started: true };
        else nav.started = true;
        delete tab.frame;
        delete tab.snapshot.warning;
        tab.snapshot.error = "";
      }
    });
    wc.on("did-redirect-navigation", event => {
      if (tab.contents === wc && event.isMainFrame && tab.navigation) tab.navigation.target = event.url;
    });
    wc.on("did-start-loading", update);
    wc.on("page-title-updated", update);
    const commit = (url: string) => {
      if (tab.navigation?.target === url) tab.navigation.committed = true;
      tab.revision++;
      update();
    };
    wc.on("did-navigate", (_event, url) => {
      if (tab.contents !== wc) return;
      tab.userInput.leftPage();
      tab.ready = false; commit(url);
    });
    wc.on("dom-ready", () => { if (tab.contents === wc) tab.ready = true; });
    wc.on("did-navigate-in-page", (_event, url, main) => {
      if (main && tab.contents === wc) commit(url);
    });
    wc.on("did-stop-loading", () => { update(); this.budgetFor(tab.owner).enforce(); });
    wc.on("audio-state-changed", () => this.budgetFor(tab.owner).enforce());
    wc.on("did-fail-load", (_event, code, description, url, main) => {
      if (main && code !== -3 && (!tab.navigation || tab.navigation.target === url)) fail(`${description} (${code}): ${url}`);
    });
    wc.on("render-process-gone", (_event, details) => {
      if (tab.contents !== wc) return;
      tab.cdp?.close();
      if (this.recording || tab.emulation.active) tab.cdp = new BrowserCdp(wc, !!this.recording);
      else delete tab.cdp;
      fail(`${details.reason} (exit ${details.exitCode})`);
    });
    wc.once("destroyed", () => {
      if (tab.contents === wc) this.release(tab);
    });
    const history = tab.history;
    if (history) {
      tab.restoring = true;
      this.prepare(tab);
      // restore() throws synchronously for an out-of-range index; keep that inside the
      // promise so it reaches the tab error instead of the main process.
      void Promise.resolve().then(() => {
        if (tab.contents === wc && tab.history === history) return wc.navigationHistory.restore(history);
      }).then(() => {
        if (tab.contents === wc && tab.history === history) delete tab.history;
      }).catch(fail).finally(() => {
        if (tab.contents !== wc) return;
        tab.restoring = false; update(); this.budgetFor(tab.owner).enforce();
      });
    } else if (tab.snapshot.url) {
      this.navigate(sessionId, id, tab.snapshot.url);
    }
    update();
  }

  private publish(tab: Browser): void {
    if (tab.emulation.size) tab.snapshot.viewport = tab.emulation.size;
    else delete tab.snapshot.viewport;
    if (tab.emulation.scheme) tab.snapshot.colorScheme = tab.emulation.scheme;
    else delete tab.snapshot.colorScheme;
    const wc = tab.contents;
    if (wc && !wc.isDestroyed()) {
      const url = wc.getURL();
      if (url && !url.startsWith("about:blank")) {
        const index = wc.navigationHistory.getActiveIndex();
        Object.assign(tab.snapshot, { url, title: wc.getTitle(), canGoBack: index > 0, canGoForward: index + 1 < wc.navigationHistory.length() });
      }
      tab.snapshot.loading = wc.isLoading();
    }
    this.emit({ kind: "browser.state", snapshot: { ...tab.snapshot } });
  }

  navigate(sessionId: string, id: string, raw: string, source?: "toolbar"): void {
    const tab = this.owned(sessionId, id);
    if (!tab) throw new Error("Browser tab not found");
    const url = this.validate(raw);
    if (source === "toolbar") tab.userInput.usedToolbar();
    tab.snapshot.url = url; tab.snapshot.error = "";
    const wc = tab.contents;
    if (wc) {
      this.prepare(tab);
      const nav: Navigation = { target: url };
      tab.navigation = nav;
      void wc.loadURL(url).catch(error => {
        if (tab.contents !== wc || wc.isDestroyed() || tab.navigation !== nav || nav.committed) return;
        nav.failure ??= String(error);
        if (error?.code !== "ERR_ABORTED") tab.snapshot.error = nav.failure;
        else if (wc.getURL()) tab.snapshot.warning = nav.failure;
        this.publish(tab);
      });
    } else delete tab.history;
  }

  command(sessionId: string, id: string, command: "back" | "forward" | "reload", source?: "toolbar"): void {
    const tab = this.owned(sessionId, id);
    if (!tab) throw new Error("Browser tab not found");
    const wc = tab.contents;
    if (!wc || wc.isDestroyed()) return;
    if (source === "toolbar") tab.userInput.usedToolbar();
    tab.snapshot.error = "";
    this.prepare(tab);
    if (command === "reload") { tab.navigation = { target: wc.getURL() }; wc.reload(); return; }
    const history = wc.navigationHistory;
    const index = history.getActiveIndex() + (command === "back" ? -1 : 1);
    if (index >= 0 && index < history.length()) {
      tab.navigation = { target: history.getEntryAtIndex(index)!.url };
      history.goToIndex(index);
    }
  }

  private prepare(tab: Browser) {
    const cdp = tab.cdp;
    if (cdp) void cdp.prepare().then(() => {
      if (cdp === tab.cdp && tab.emulation.active) this.refreshViewport(tab);
    });
  }

  private refreshViewport(tab: Browser) {
    void this.syncViewport(tab, false).catch(() => { /* Published in the toolbar. */ });
  }

  async syncViewport(tab: Browser, explicit = true) {
    if (!tab.emulation.needsSync || !tab.contents) return;
    const view = tab.view;
    try {
      await tab.emulation.sync(tab, explicit);
      if (tab.view === view && tab.snapshot.viewportError) {
        delete tab.snapshot.viewportError;
        this.publish(tab);
      }
    } catch (error) {
      if (tab.view === view) {
        tab.snapshot.viewportError = error instanceof Error ? error.message : String(error);
        this.publish(tab);
      }
      throw error;
    } finally {
      if (tab.view === view) this.windows.get(tab.owner)?.enforce();
    }
  }

  async chooseSize(sessionId: string, id: string, size: BrowserSize | null) {
    const tab = this.owned(sessionId, id);
    if (!tab?.contents) throw new Error("Browser tab is not active");
    return this.resize(tab, size);
  }

  async resize(tab: Browser, size: BrowserSize | null | undefined, turn?: string, scheme?: "light" | "dark") {
    const wc = tab.contents!;
    const rollback = tab.emulation.change(size, turn, scheme);
    delete tab.frame;
    tab.cancelInput?.(false);
    tab.cancelCapture?.(false);
    tab.cdp ??= new BrowserCdp(wc, !!this.recording);
    try {
      await this.syncViewport(tab);
    } catch (error) {
      rollback();
      if (wc === tab.contents) {
        tab.view?.setBounds(tab.emulation.geometry().bounds);
        // The original CDP rollback may have reapplied a now-expired size.
        await this.syncViewport(tab, false).catch(() => {});
        this.publish(tab);
      }
      throw error;
    }
    if (wc !== tab.contents) throw new Error("Browser tab was closed or detached");
    delete tab.snapshot.viewportError;
    if (!this.recording && !tab.emulation.active) {
      tab.cdp.close();
      delete tab.cdp;
    }
    this.publish(tab);
  }

  endTurn(sessionId: string, turnId: string) {
    for (const tab of this.tabs(sessionId)) {
      if (!tab.emulation.reset(turnId)) continue;
      delete tab.frame;
      tab.cancelInput?.(false);
      tab.cancelCapture?.(false);
      tab.view?.setBounds(tab.emulation.geometry().bounds);
      this.refreshViewport(tab);
      this.publish(tab);
    }
  }

  layout(sessionId: string, id: string, viewId: number, layout: BrowserLayout | null) {
    const tab = this.owned(sessionId, id), window = this.window();
    if (!tab) return {}; // A late layout must not ask the renderer to recreate a closed tab.
    if (!window || window.isDestroyed() || window.webContents !== tab.owner) throw new Error("Browser belongs to another window");
    if (!tab.view || tab.view.webContents.id !== viewId) return null;
    const view = tab.view;
    if (!layout) {
      this.park(tab);
      return {};
    }
    tab.cancelInput?.(false);
    tab.cancelCapture?.(false);
    if (!tab.budgetPage.visible) {
      this.select(tab);
      tab.budgetPage.setVisible(true);
      for (const other of this.items.values()) {
        if (other !== tab && other.owner === tab.owner && other.budgetPage.visible) this.park(other);
      }
      if (tab.favicon) this.emit({ kind: "browser.favicon", sessionId, id, data: tab.favicon });
    }
    const zoom = tab.owner.getZoomFactor(), { width: w, height: h } = window.getContentBounds();
    const x = Math.max(0, Math.round(layout.x * zoom)), y = Math.max(0, Math.round(layout.y * zoom));
    const width = Math.min(w, Math.round((layout.x + layout.width) * zoom)) - x;
    const height = Math.min(h, Math.round((layout.y + layout.height) * zoom)) - y;
    tab.display = layout.mode;
    if (layout.mode === "hidden" || layout.mode === "covered" || width <= 0 || height <= 0 || !tab.snapshot.url) {
      view.setVisible(false);
      return {};
    }
    if (layout.mode === "capture") {
      if (!view.getVisible()) return {};
      return view.webContents.capturePage().then(image => {
        if (tab.view !== view || tab.display !== "capture" || image.isEmpty()) return {};
        const size = image.getSize();
        if (Math.max(size.width, size.height) > 1440) image = image.resize(size.width > size.height ? { width: 1440 } : { height: 1440 });
        const bounds = view.getBounds();
        return { frame: "data:image/jpeg;base64," + image.toJPEG(80).toString("base64"),
          size: { width: bounds.width / zoom, height: bounds.height / zoom } };
      }).catch(() => ({}));
    }
    if (tab.emulation.layout({ x, y, width, height, zoom })) {
      delete tab.frame;
      this.publish(tab);
    }
    const { bounds } = tab.emulation.geometry();
    if (tab.frame && !fitsFrame(tab.frame, bounds.width, bounds.height)) delete tab.frame;
    view.setBounds(bounds);
    view.setBorderRadius(Math.round(Math.min(layout.radius * zoom, bounds.width / 2, bounds.height / 2)));
    if (tab.emulation.needsSync) this.refreshViewport(tab);
    view.setVisible(true);
    return {};
  }

  private park(tab: Browser) {
    tab.cancelInput?.(false);
    tab.cancelCapture?.(false);
    tab.display = "hidden";
    tab.view?.setVisible(false);
    tab.budgetPage.setVisible(false);
    tab.emulation.park();
    if (tab.emulation.active) {
      delete tab.frame;
      tab.view?.setBounds(tab.emulation.geometry().bounds);
      this.refreshViewport(tab);
    }
  }

  private budgetFor(owner: WebContents): WindowTabBudget {
    let budget = this.windows.get(owner);
    if (!budget) {
      budget = new WindowTabBudget();
      this.windows.set(owner, budget);
    }
    return budget;
  }

  private suspend(tab: Browser): void {
    const wc = tab.contents;
    const history = wc && !wc.isDestroyed() ? wc.navigationHistory : undefined;
    if (!tab.restoring && history && history.length() > 0) {
      const entries = history.getAllEntries(), index = history.getActiveIndex();
      // A page that never committed can report no entries or index -1; reload its URL instead.
      if (index >= 0 && index < entries.length) tab.history = { entries, index };
      else delete tab.history;
    }
    this.release(tab);
    tab.budgetPage.setVisible(false);
  }

  watchWindow(owner: WebContents): WindowTabBudget {
    const suspendAll = () => {
      for (const tab of this.items.values()) {
        if (tab.owner === owner && tab.view) this.suspend(tab);
      }
    };
    owner.on("did-start-navigation", event => {
      if (event.isMainFrame && !event.isSameDocument) suspendAll();
    });
    owner.on("render-process-gone", suspendAll);
    owner.once("destroyed", () => {
      for (const tab of this.items.values()) {
        if (tab.owner === owner) this.close(tab.snapshot.sessionId, tab.snapshot.id);
      }
      this.windows.delete(owner);
    });
    return this.budgetFor(owner);
  }

  private release(tab: Browser): void {
    tab.activity.clear();
    tab.userInput.leftPage();
    delete tab.navigation;
    tab.cdp?.close();
    delete tab.cdp;
    tab.cancelInput?.(true);
    delete tab.frame;
    delete tab.suppressMenuUntil;
    tab.cancelCapture?.(true);
    tab.emulation.park();
    const view = tab.view;
    delete tab.view;
    delete tab.display;
    tab.restoring = false;
    if (!view) return;
    const window = this.window();
    if (window && !window.isDestroyed() && window.webContents === tab.owner) window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
  }

  close(sessionId: string, id: string): void {
    const tab = this.owned(sessionId, id);
    if (!tab) return;
    this.release(tab);
    this.items.delete(id);
    tab.budgetPage.remove();
  }
  closeSession(sessionId?: string): void {
    for (const tab of this.items.values()) if (!sessionId || tab.snapshot.sessionId === sessionId) this.close(tab.snapshot.sessionId, tab.snapshot.id);
  }
}
