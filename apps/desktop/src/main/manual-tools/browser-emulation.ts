import type { Rectangle, WebContents } from "electron";
import type { BrowserSize, BrowserViewport } from "@lxe/desktop-protocol";
import { interruptible } from "./browser-page";
import type { Browser } from "./browsers";

type Pane = Rectangle & { zoom: number };
type Scheme = "light" | "dark";
type Applied = { lifetime: AbortSignal; size: BrowserViewport | undefined; scale: number; scheme: Scheme | undefined };

export function fitViewport(pane: Rectangle, size?: BrowserSize) {
  const scale = size ? Math.min(1, pane.width / size.width, pane.height / size.height) : 1;
  const width = size ? Math.max(1, Math.round(size.width * scale)) : pane.width;
  const height = size ? Math.max(1, Math.round(size.height * scale)) : pane.height;
  return { scale, bounds: { x: pane.x + Math.round((pane.width - width) / 2), y: pane.y, width, height } };
}

function android() {
  const major = process.versions.chrome!.split(".")[0]!, version = major + ".0.0.0";
  const brands = [{ brand: "Chromium", version: major }, { brand: "Google Chrome", version: major }];
  return {
    userAgent: `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`,
    userAgentMetadata: { brands, fullVersion: version, fullVersionList: brands.map(b => ({ ...b, version })),
      platform: "Android", platformVersion: "14.0.0", architecture: "", model: "Pixel 8", mobile: true },
  };
}

async function apply(wc: WebContents, next: Applied, previous?: Applied) {
  const { size, scale, scheme, lifetime } = next;
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(5000)]);
  const send = (method: string, params?: object) => {
    signal.throwIfAborted();
    return interruptible(wc.debugger.sendCommand(method, params), signal);
  };
  if (size && (size !== previous?.size || scale !== previous.scale)) {
    const { width, height, mobile } = size;
    await send("Emulation.setDeviceMetricsOverride", {
      width, height, scale, mobile, deviceScaleFactor: mobile ? 2 : 0, dontSetVisibleSize: true,
      screenOrientation: height > width ? { type: "portraitPrimary", angle: 0 } : { type: "landscapePrimary", angle: 90 },
    });
  } else if (!size && previous?.size) await send("Emulation.clearDeviceMetricsOverride");
  if (!!size?.mobile !== !!previous?.size?.mobile) {
    await send("Emulation.setUserAgentOverride", size?.mobile ? android() : { userAgent: "" });
    await send("Emulation.setTouchEmulationEnabled", size?.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  }
  if (scheme !== previous?.scheme) {
    await send("Emulation.setEmulatedMedia", { features: scheme ? [{ name: "prefers-color-scheme", value: scheme }] : [] });
  }
}

// Desired state belongs to the tab. Only the applied settings expire on CDP detach.
export class BrowserEmulation {
  private manual: BrowserViewport | undefined;
  private agent: { turn: string; size: BrowserViewport | undefined; pane: Pane | undefined } | undefined;
  private viewportResetNotice: { turn: string; previous: BrowserViewport } | undefined;
  private applied?: Applied;
  private pending: Promise<void> | undefined;
  private pane: Pane | undefined;
  private rollbackOwner: { turn: string } | undefined;
  scheme: Scheme | undefined;

  get size() { return this.agent ? this.agent.size : this.manual; }
  get syncing() { return !!this.pending; }
  get active() { return !!(this.size || this.scheme); }
  private get liveApplied() { return this.applied?.lifetime.aborted ? undefined : this.applied; }
  get scale() { return this.liveApplied?.scale ?? 1; }

  change(size: BrowserSize | null | undefined, turn?: string, scheme?: Scheme) {
    const manual = this.manual, agent = this.agent, color = this.scheme, notice = this.viewportResetNotice;
    const owner = agent ?? notice;
    if (size !== undefined) {
      this.rollbackOwner = owner;
      this.viewportResetNotice = undefined;
      const viewport: BrowserViewport | undefined = size ? {
        width: size.width, height: size.height, mobile: size.width < 768, source: turn ? "agent" : "user",
      } : undefined;
      if (turn) this.agent = { turn, size: viewport, pane: this.pane };
      else {
        this.manual = viewport;
        this.agent = undefined;
      }
    }
    if (scheme) this.scheme = scheme;
    const wanted = this.agent, selected = this.manual;
    return () => {
      // A late failure cannot undo a newer selection or a turn reset.
      if (size !== undefined && this.agent === wanted && this.manual === selected) {
        this.agent = owner === this.rollbackOwner ? agent : undefined;
        this.manual = manual;
        this.viewportResetNotice = owner === this.rollbackOwner ? notice : undefined;
      }
      if (scheme && this.scheme === scheme) this.scheme = color;
    };
  }

  reset(turn?: string) {
    // A pending manual change can temporarily hide this turn's agent size.
    if (!turn || this.rollbackOwner?.turn === turn) this.rollbackOwner = undefined;
    if (!turn || this.viewportResetNotice?.turn === turn) this.viewportResetNotice = undefined;
    if (!this.agent || (turn && this.agent.turn !== turn)) return false;
    this.agent = undefined;
    return true;
  }

  takeViewportResetNotice(turn: string) {
    if (this.viewportResetNotice?.turn !== turn) return;
    const { previous } = this.viewportResetNotice;
    this.viewportResetNotice = undefined;
    return previous;
  }

  layout(pane: Pane) {
    this.pane = pane;
    const baseline = this.agent?.pane;
    if (!this.agent) return false;
    if (!baseline || baseline.zoom !== pane.zoom) this.agent.pane = pane;
    else if (Math.abs(baseline.width - pane.width) > 1) {
      const { turn, size } = this.agent;
      if (size) this.viewportResetNotice = { turn, previous: size };
      this.agent = undefined;
      return true;
    }
    return false;
  }

  park() { this.pane = undefined; }

  // A never-presented background tab has no sidebar to fit. Keep the native
  // surface bounded even for the largest custom viewport.
  geometry() {
    const size = this.size;
    const pane = this.pane ?? { x: 0, y: 0, width: size ? Math.min(size.width, 1600) : 1024,
      height: size ? Math.min(size.height, 1600) : 768 };
    return fitViewport(pane, size);
  }

  get needsSync() {
    const live = this.liveApplied;
    return this.active || this.syncing || !!live?.size || !!live?.scheme;
  }

  async sync(tab: Browser, explicit: boolean): Promise<void> {
    // Only the caller that started an update owns its error. Wait for rollback
    // to finish, then recheck the latest selection and debugger state.
    while (this.pending) await this.pending.catch(() => {});
    if (!tab.view || !tab.cdp || !this.needsSync) return;
    // Only an explicit action may resume a debugger during flood/heap cooldown.
    if (!explicit && !tab.cdp.connected) return;
    this.pending = this.update(tab);
    try { await this.pending; } finally { this.pending = undefined; }
  }

  private async update(tab: Browser) {
    const view = tab.view!, cdp = tab.cdp!;
    const { lifetime } = await cdp.ensure();
    if (view !== tab.view || cdp !== tab.cdp) return;
    const { scale, bounds } = this.geometry();
    const previous = this.applied?.lifetime === lifetime ? this.applied : undefined;
    const next = { lifetime, size: this.size, scheme: this.scheme, scale };
    if (previous && previous.size === next.size && previous.scheme === next.scheme && previous.scale === scale) return;
    delete tab.frame;
    tab.cancelInput?.(false);
    tab.cancelCapture?.(false);
    view.setBounds(bounds);
    try {
      await apply(view.webContents, next, previous);
      lifetime.throwIfAborted();
      this.applied = next;
    } catch (error) {
      // Metrics, UA and touch are separate commands. Roll back partial changes.
      if (!lifetime.aborted) {
        try {
          await apply(view.webContents, previous ?? { lifetime, scale: 1, size: undefined, scheme: undefined }, next);
        } catch {
          if (!lifetime.aborted && view.webContents.debugger.isAttached()) view.webContents.debugger.detach();
        }
      }
      throw error;
    }
  }
}
