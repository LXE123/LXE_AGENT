import { ipcMain, type BrowserWindow } from "electron";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { parseManualToolCall, type BrowserStorageMode, type ManualToolEvent, type ManualToolCall } from "@lxe/desktop-protocol";
import { IPC_CHANNELS } from "../../ipc-channels";
import { ManualTerminals } from "./terminals";
import { ManualBrowsers } from "./browsers";
import { interruptible } from "./browser-page";
export class ManualToolsService {
  readonly terminals: ManualTerminals;
  readonly browsers: ManualBrowsers;
  private readonly creating = new Map<string, Promise<unknown>>();
  private browserGeneration = 0;
  // A pending workspace lookup does not yet know which profile it will use.
  private readonly resets = new Map<string | undefined, number>();
  private updateFenced = false;
  activity(): string[] { return [...this.terminals.activity(), ...this.creating.keys()]; }
  beginUpdate(): () => void {
    this.updateFenced = true;
    return () => { this.updateFenced = false; };
  }
  async settleUpdateAdmissions(): Promise<void> { await Promise.allSettled(this.creating.values()); }
  constructor(private readonly window: () => BrowserWindow | undefined, root: string, private readonly resolveDirectory: (sessionId: string) => Promise<string | undefined>) {
    const emit = (event: ManualToolEvent) => { const window = this.window(); if (window && !window.isDestroyed()) window.webContents.send(IPC_CHANNELS.manualToolEvent, event); };
    this.terminals = new ManualTerminals(root, emit); this.browsers = new ManualBrowsers(window, emit);
  }
  register(): void {
    ipcMain.handle(IPC_CHANNELS.manualToolCall, (event, value) => {
      const window = this.window();
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error("Manual tools are only available to the desktop renderer");
      return this.call(parseManualToolCall(value));
    });
  }
  private async workspacePath(sessionId: string): Promise<string> {
    const directory = await this.resolveDirectory(sessionId);
    if (!directory) throw new Error(`Session workspace not found: ${sessionId}`);
    return directory;
  }
  private async accessibleDirectory(sessionId: string): Promise<string> {
    const directory = await this.workspacePath(sessionId);
    await access(directory, constants.R_OK | constants.X_OK);
    return directory;
  }
  assertAvailable(): void {
    if (this.updateFenced) throw new Error("Application update is preparing; manual tools are blocked");
  }
  private resetStorage(mode: BrowserStorageMode, key?: string) {
    this.browserGeneration++;
    if (this.creating.size) this.resets.set(key, this.browserGeneration);
    return this.browsers.resetStorage(mode, key);
  }
  async call(call: ManualToolCall, admission?: { signal: AbortSignal; check(): void }): Promise<unknown> {
    // The Dashboard still needs to cover or detach the page during an update prompt.
    if (call.operation !== "browser.layout") this.assertAvailable();
    const { sessionId, id } = call.input;
    switch (call.operation) {
      case "terminal.create": case "browser.create": {
        const key = call.operation === "terminal.create" ? `terminal.create:${id}` : JSON.stringify([call.operation, sessionId, id]);
        let pending = this.creating.get(key);
        if (!pending) {
          const generation = this.browserGeneration;
          const directory = this.accessibleDirectory(sessionId);
          pending = (admission ? interruptible(directory, admission.signal) : directory).then<unknown>(path => {
            admission?.check();
            if (call.operation === "browser.create" && generation !== this.browserGeneration) {
              const profile = this.browsers.storage.key(sessionId, path);
              if ((this.resets.get(undefined) ?? 0) > generation || (this.resets.get(profile) ?? 0) > generation)
                throw new Error("Browser storage changed. Open the page again.");
            }
            return call.operation === "terminal.create"
              ? this.terminals.create(sessionId, id, path, call.input.cols, call.input.rows)
              : this.browsers.create(sessionId, id, path, call.input.url);
          }).finally(() => {
            this.creating.delete(key);
            if (!this.creating.size) this.resets.clear();
          });
          this.creating.set(key, pending);
        }
        const created = await pending;
        return call.operation === "terminal.create" ? this.terminals.get(sessionId, id) : created;
      }
      case "terminal.get": await this.creating.get(`terminal.create:${id}`); return this.terminals.get(sessionId, id);
      case "terminal.write": return this.terminals.write(sessionId, id, call.input.data);
      case "terminal.resize": return this.terminals.resize(sessionId, id, call.input.cols, call.input.rows);
      case "terminal.close": await this.creating.get(`terminal.create:${id}`)?.catch(() => {}); return this.terminals.close(sessionId, id);
      case "browser.mount": return this.browsers.mountExisting(sessionId, id);
      case "browser.navigate": return this.browsers.navigate(sessionId, id, call.input.url, "toolbar");
      case "browser.command": return this.browsers.command(sessionId, id, call.input.command, "toolbar");
      case "browser.viewport": return this.browsers.chooseSize(sessionId, id, call.input.size);
      case "browser.storage": return this.browsers.storage.mode;
      case "browser.changeStorage": {
        const { current, action } = call.input;
        const { storage } = this.browsers;
        const generation = this.browserGeneration;
        const checkCurrent = () => {
          if (current !== storage.mode || generation !== this.browserGeneration)
            throw new Error("Browser storage changed. Check the current setting and try again.");
        };
        checkCurrent();
        if (action === current) return current;
        if (action === "clear" && current === "shared") throw new Error("Shared browser data can only be cleared for all conversations.");
        // The recorded path still identifies a profile when the workspace is offline.
        const key = action === "clear" ? this.browsers.storageKey(sessionId, id) ??
          storage.key(sessionId, current === "session" ? "" : await this.workspacePath(sessionId)) : undefined;
        this.assertAvailable();
        checkCurrent();
        await this.resetStorage(action === "clear" || action === "clearAll" ? current : action, key);
        return storage.mode;
      }
      case "browser.layout": return this.browsers.layout(sessionId, id, call.input.viewId, call.input.layout);
      case "browser.close": await this.creating.get(JSON.stringify(["browser.create", sessionId, id]))?.catch(() => {}); return this.browsers.close(sessionId, id);
    }
  }
  async closeSession(sessionId?: string): Promise<void> {
    await Promise.allSettled(this.creating.values());
    this.browsers.closeSession(sessionId); await this.terminals.closeSession(sessionId);
  }
  async forgetSession(sessionId: string) {
    const { storage } = this.browsers;
    if (storage.mode !== "session") return;
    await this.resetStorage("session", storage.key(sessionId, ""));
  }
  async stop(): Promise<void> {
    ipcMain.removeHandler(IPC_CHANNELS.manualToolCall);
    await this.closeSession();
    await this.browsers.storage.flush();
  }
}
