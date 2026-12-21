/** Desktop renderer IPC. The browser Host MCP has a separate, session-scoped tool contract. */
export interface TerminalSnapshot { id: string; sessionId: string; shell: string; output: string; sequence: number; exited: boolean; exitCode?: number; error?: string }
export interface BrowserSize { width: number; height: number }
export const browserStorageModes = ["shared", "session", "temporary"] as const;
export type BrowserStorageMode = typeof browserStorageModes[number];
export type BrowserStorageAction = BrowserStorageMode | "clear" | "clearAll";
export interface BrowserViewport extends BrowserSize { source: "agent" | "user"; mobile: boolean }
export interface BrowserSnapshot {
  id: string; sessionId: string; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; error: string;
  viewport?: BrowserViewport;
  warning?: string;
  colorScheme?: "light" | "dark";
  viewportError?: string;
}
export interface BrowserMount extends BrowserSnapshot { viewId: number }
export interface BrowserLayout {
  x: number; y: number; width: number; height: number; radius: number;
  /** A menu outside the view only needs light dismissal. Capture holds input until the Dashboard hides or restores the view. */
  mode: "live" | "menu" | "capture" | "covered" | "hidden";
}
export interface ManualToolOperations {
  "terminal.create": { input: { sessionId: string; id: string; cols: number; rows: number }; result: TerminalSnapshot };
  "terminal.get": { input: { sessionId: string; id: string }; result: TerminalSnapshot | null };
  "terminal.write": { input: { sessionId: string; id: string; data: string }; result: void };
  "terminal.resize": { input: { sessionId: string; id: string; cols: number; rows: number }; result: void };
  "terminal.close": { input: { sessionId: string; id: string }; result: void };
  "browser.create": { input: { sessionId: string; id: string; url?: string }; result: BrowserMount };
  "browser.mount": { input: { sessionId: string; id: string }; result: BrowserMount | null };
  "browser.navigate": { input: { sessionId: string; id: string; url: string }; result: void };
  "browser.command": { input: { sessionId: string; id: string; command: "back" | "forward" | "reload" }; result: void };
  "browser.viewport": { input: { sessionId: string; id: string; size: BrowserSize | null }; result: void };
  "browser.storage": { input: { sessionId: string; id: string }; result: BrowserStorageMode };
  "browser.changeStorage": { input: { sessionId: string; id: string; current: BrowserStorageMode; action: BrowserStorageAction }; result: BrowserStorageMode };
  /** null parks the tab. Only capture requests a JPEG of the still-visible page. */
  "browser.layout": { input: { sessionId: string; id: string; viewId: number; layout: BrowserLayout | null }; result: { frame?: string; size?: BrowserSize } | null };
  "browser.close": { input: { sessionId: string; id: string }; result: void };
}
export type ManualToolOperation = keyof ManualToolOperations;
export type ManualToolCall<K extends ManualToolOperation = ManualToolOperation> = { [P in K]: { operation: P; input: ManualToolOperations[P]["input"] } }[K];
export type ManualToolEvent =
  | { kind: "terminal.output"; sessionId: string; id: string; sequence: number; data: string }
  | { kind: "terminal.state"; snapshot: TerminalSnapshot }
  | { kind: "browser.state"; snapshot: BrowserSnapshot }
  | { kind: "browser.press"; sessionId: string; id: string; viewId: number }
  | { kind: "browser.favicon"; sessionId: string; id: string; data: string | null }
  | { kind: "browser.present"; mount: BrowserMount; background: boolean; reveal?: boolean }
  | { kind: "browser.dismiss"; id: string; sessionId: string }
  | { kind: "browser.reset"; id: string; sessionId: string; url: string }
  | { kind: "browser.open"; sessionId: string; id: string; url: string; background: boolean };
export interface ManualToolsBridge {
  call<K extends ManualToolOperation>(call: ManualToolCall<K>): Promise<ManualToolOperations[K]["result"]>;
  subscribe(listener: (event: ManualToolEvent) => void): () => void;
}
const operations = new Set(["terminal.create", "terminal.get", "terminal.write", "terminal.resize", "terminal.close", "browser.create", "browser.mount", "browser.navigate", "browser.command", "browser.viewport", "browser.storage", "browser.changeStorage", "browser.layout", "browser.close"]);
export function parseManualToolCall(value: unknown): ManualToolCall {
  if (!value || typeof value !== "object") throw new Error("Invalid manual tool request");
  const { operation, input } = value as { operation: string; input: Record<string, unknown> };
  if (!operations.has(operation) || !input || typeof input !== "object") throw new Error("Unknown manual tool operation");
  for (const key of ["sessionId", "id"]) if (typeof input[key] !== "string" || !input[key] || input[key].length > 200) throw new Error(`Invalid ${key}`);
  if (operation === "terminal.create" || operation === "terminal.resize") {
    for (const [key, max] of [["cols", 500], ["rows", 200]] as const) if (!Number.isInteger(input[key]) || Number(input[key]) < 2 || Number(input[key]) > max) throw new Error(`Invalid terminal ${key}`);
  }
  if (operation === "terminal.write" && (typeof input.data !== "string" || new TextEncoder().encode(input.data).length > 65536)) throw new Error("Terminal input exceeds 65536 bytes or is invalid");
  if ((operation === "browser.navigate" || operation === "browser.create" && input.url !== undefined) && (typeof input.url !== "string" || input.url.length > 8192)) throw new Error("Invalid browser URL");
  if (operation === "browser.command" && !["back", "forward", "reload"].includes(String(input.command))) throw new Error("Invalid browser command");
  if (operation === "browser.changeStorage") {
    if (!browserStorageModes.some(mode => mode === input.current) ||
        !((input.action === "clear" && input.current !== "shared") || input.action === "clearAll" || browserStorageModes.some(mode => mode === input.action))) {
      throw new Error("Invalid browser storage change");
    }
  }
  if (operation === "browser.viewport" && input.size !== null) {
    const size = input.size as BrowserSize;
    if (!size || ![size.width, size.height].every(n => Number.isInteger(n) && n >= 1 && n <= 9999)) {
      throw new Error("Invalid browser viewport");
    }
  }
  if (operation === "browser.layout") {
    if (!Number.isSafeInteger(input.viewId) || Number(input.viewId) <= 0) throw new Error("Invalid browser view");
    if (input.layout !== null) {
      const layout = input.layout as Record<string, unknown>;
      if (!layout || !["live", "menu", "capture", "covered", "hidden"].some(mode => mode === layout.mode)) throw new Error("Invalid browser layout");
      for (const key of ["x", "y", "width", "height", "radius"]) {
        const n = layout[key];
        if (typeof n !== "number" || !Number.isFinite(n) || n < (key === "x" || key === "y" ? -65536 : 0) || n > 65536) {
          throw new Error(`Invalid browser ${key}`);
        }
      }
    }
  }
  return value as ManualToolCall;
}
