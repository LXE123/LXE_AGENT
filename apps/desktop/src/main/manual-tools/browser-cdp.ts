import type { WebContents } from "electron";
import type { BrowserInput } from "../gateway/browser-tools";
import { BrowserNetwork, formatResponse } from "./browser-network";
import { interruptible } from "./browser-page";

// One owned debugger per live sidebar guest. Runtime is enabled only for a script.
export class BrowserCdp {
  private connection?: Promise<{ network: BrowserNetwork; lifetime: AbortSignal }>;
  private disconnect?: () => void;
  private closed = false;

  constructor(private readonly wc: WebContents) {}

  close() {
    this.closed = true;
    this.disconnect?.();
  }

  // Failure to instrument a tab must not prevent a user from opening a page.
  async prepare() {
    try { await this.ensure(); } catch { /* Retry and report the actual error on tool use. */ }
  }

  async ensure() {
    const wc = this.wc;
    if (this.closed || wc.isDestroyed()) throw new Error("Browser debugger was closed.");
    if (this.connection) return this.connection;
    const debug = wc.debugger;
    if (debug.isAttached() || wc.isDevToolsOpened()) throw new Error("Another debugger is using this tab. Close it before using browser debugging tools.");
    const network = new BrowserNetwork();
    const lifetime = new AbortController();
    const message = (_event: unknown, method: string, params: object, sessionId?: string) => {
      if (!sessionId) network.event(method, params);
    };
    const detached = (_event?: unknown, reason?: string) => {
      debug.off("message", message);
      debug.off("detach", detached);
      delete this.connection;
      delete this.disconnect;
      lifetime.abort(new Error("Page debugger detached" + (reason ? ": " + reason : "")));
    };
    debug.attach();
    debug.on("message", message);
    debug.once("detach", detached);
    const disconnect = () => {
      if (this.disconnect !== disconnect) return;
      detached();
      if (!wc.isDestroyed() && debug.isAttached()) debug.detach();
    };
    this.disconnect = disconnect;
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(24000)]);
    this.connection = (async () => {
      // A new WebContents has no renderer until its first load. Send both commands
      // before loadURL without blocking that navigation on a renderer reply.
      await interruptible(Promise.all([
        debug.sendCommand("Network.enable", {
          maxTotalBufferSize: 16 * 1024 * 1024, maxResourceBufferSize: 4 * 1024 * 1024, maxPostDataSize: 1,
        }),
        debug.sendCommand("Page.enable"),
      ]), signal);
      signal.throwIfAborted();
      const { frameTree } = await interruptible(debug.sendCommand("Page.getFrameTree"), signal);
      signal.throwIfAborted();
      network.navigate(frameTree.frame);
      return { network, lifetime: lifetime.signal };
    })().catch(error => { disconnect(); throw error; });
    return this.connection;
  }

  async read(args: BrowserInput, signal: AbortSignal, check: () => void) {
    const { network, lifetime } = await interruptible(this.ensure(), signal);
    const page = () => {
      check();
      lifetime.throwIfAborted();
      return this.wc.getURL();
    };
    const { requestId } = args;
    if (!requestId) return network.list(page(), args);
    const rawId = network.responseId(page(), requestId);
    const response = await interruptible(this.wc.debugger.sendCommand("Network.getResponseBody", { requestId: rawId }),
      AbortSignal.any([signal, lifetime]));
    // Navigation, redirect or eviction may have happened while Chromium retrieved the bytes.
    network.responseId(page(), requestId);
    return { requestId, ...formatResponse(response) };
  }
}
