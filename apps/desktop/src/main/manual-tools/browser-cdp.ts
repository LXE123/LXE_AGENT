import type { WebContents } from "electron";
import type { BrowserInput } from "../gateway/browser-tools";
import { browserHeapGuard, cdpCooldownMs } from "./browser-cdp-guard";
import { BrowserConsole } from "./browser-console";
import { sensitiveValues } from "./browser-mask";
import { BrowserNetwork, formatResponse } from "./browser-network";
import { interruptible } from "./browser-page";

const resetReasons = {
  console_flood: "console flood protection",
  heap_pressure: "main-process heap pressure",
};
type ResetReason = keyof typeof resetReasons;

// A single debugger owns Network, Page, Runtime and Log for this live guest.
export class BrowserCdp {
  private connection?: Promise<{ network: BrowserNetwork; logs: BrowserConsole; lifetime: AbortSignal }>;
  private disconnect?: () => void;
  private closed = false;
  private floodedUntil = 0;
  private resetReason?: ResetReason;

  constructor(private readonly wc: WebContents, readonly diagnostics = true) {}

  get connected() { return !!this.connection; }

  close() {
    this.closed = true;
    this.disconnect?.();
  }

  // Background navigation can proceed without recording. Only an explicit debugging
  // tool may reconnect during cooldown, and it never retries a previous operation.
  async prepare() {
    if (this.connection || this.closed || performance.now() < this.floodedUntil) return;
    if (browserHeapGuard.coolingDown) {
      this.resetReason = "heap_pressure";
      return;
    }
    try { await this.ensure(); } catch { /* Retry and report the actual error on tool use. */ }
  }

  async ensure() {
    const wc = this.wc;
    if (this.closed || wc.isDestroyed()) throw new Error("Browser debugger was closed.");
    if (this.connection) return this.connection;
    const debug = wc.debugger;
    if (debug.isAttached() || wc.isDevToolsOpened()) throw new Error("Another debugger is using this tab. Close it before using browser debugging tools.");
    const network = new BrowserNetwork();
    const logs = new BrowserConsole(network, this.floodedUntil);
    const lifetime = new AbortController();
    let release: NodeJS.Timeout | undefined;
    const releaseObjects = () => {
      release = undefined;
      if (!wc.isDestroyed() && !lifetime.signal.aborted) {
        void debug.sendCommand("Runtime.releaseObjectGroup", { objectGroup: "console" }).catch(() => {});
      }
    };
    const message = (_event: unknown, method: string, params: object, sessionId?: string) => {
      if (sessionId) return;
      network.event(method, params);
      const action = logs.event(method, params);
      if (action === "release") release ??= setTimeout(releaseObjects, 5000).unref();
      if (action === "flood") disconnect("console_flood");
    };
    const detached = (_event?: unknown, reason?: string) => {
      clearTimeout(release);
      untrack();
      network.clear();
      logs.clear();
      debug.off("message", message);
      debug.off("detach", detached);
      delete this.connection;
      delete this.disconnect;
      lifetime.abort(new Error("Page debugger detached" + (reason ? ": " + reason : "")));
    };
    debug.attach();
    if (this.diagnostics) debug.on("message", message);
    debug.once("detach", detached);
    const disconnect = (reason?: ResetReason) => {
      if (this.disconnect !== disconnect) return;
      if (reason) this.resetReason = reason;
      if (reason === "console_flood") this.floodedUntil = performance.now() + cdpCooldownMs;
      detached(undefined, reason && resetReasons[reason]);
      if (!wc.isDestroyed() && debug.isAttached()) debug.detach();
    };
    this.disconnect = disconnect;
    const untrack = browserHeapGuard.track(() => disconnect("heap_pressure"));
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(24000)]);
    this.connection = (async () => {
      // The Viewport menu works even with Browser MCP disabled. In that case
      // only send Emulation commands, without enabling recording domains.
      if (!this.diagnostics) return { network, logs, lifetime: lifetime.signal };
      // A new WebContents has no renderer until its first load. Send domain commands
      // before loadURL without blocking that navigation on a renderer reply.
      await interruptible(Promise.all([
        debug.sendCommand("Network.enable", {
          maxTotalBufferSize: 16 * 1024 * 1024, maxResourceBufferSize: 4 * 1024 * 1024, maxPostDataSize: 1,
        }),
        debug.sendCommand("Page.enable"), debug.sendCommand("Runtime.enable"), debug.sendCommand("Log.enable"),
      ]), signal);
      signal.throwIfAborted();
      const { frameTree } = await interruptible(debug.sendCommand("Page.getFrameTree"), signal);
      signal.throwIfAborted();
      network.navigate(frameTree.frame);
      return { network, logs, lifetime: lifetime.signal };
    })().catch(error => { disconnect(); throw error; });
    return this.connection;
  }

  async read(name: "read_network_requests" | "read_console_messages", args: BrowserInput, signal: AbortSignal, check: () => void) {
    const { network, logs, lifetime } = await interruptible(this.ensure(), signal);
    const page = () => {
      check();
      lifetime.throwIfAborted();
      return this.wc.getURL();
    };
    const recording = this.resetReason ? { interrupted: true, resetReason: this.resetReason } : { interrupted: false };
    if (name === "read_console_messages") {
      page();
      const values = await sensitiveValues(this.wc, AbortSignal.any([signal, lifetime]));
      return { ...logs.list(page(), args, values), ...recording };
    }
    const { requestId } = args;
    if (!requestId) return { ...network.list(page(), args), ...recording };
    const rawId = network.responseId(page(), requestId);
    const response = await interruptible(this.wc.debugger.sendCommand("Network.getResponseBody", { requestId: rawId }),
      AbortSignal.any([signal, lifetime]));
    // Navigation, redirect or eviction may have happened while Chromium retrieved the bytes.
    network.responseId(page(), requestId);
    return { requestId, ...formatResponse(response) };
  }
}
