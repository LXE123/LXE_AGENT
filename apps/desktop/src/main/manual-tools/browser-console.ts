import { redactCredentialText } from "@lxe/desktop-protocol/rpc-error";
import type { BrowserInput } from "../gateway/browser-tools";
import type { BrowserNetwork } from "./browser-network";

interface RemoteValue {
  objectId?: string;
  value?: unknown;
  unserializableValue?: string;
  description?: string;
  subtype?: string;
  preview?: { properties: { name: string; value?: string }[]; overflow?: boolean };
}
interface Context {
  id: number;
  uniqueId: string;
  origin: string;
  auxData?: { isDefault: boolean; frameId: string };
}
interface Diagnostic {
  context?: Context;
  executionContextId?: number;
  timestamp?: number;
  type?: string;
  args?: RemoteValue[];
  exceptionDetails?: { executionContextId?: number; text: string; exception?: RemoteValue };
  entry?: { level: string; text: string; timestamp: number; url?: string; networkRequestId?: string; workerId?: string; args?: RemoteValue[] };
}
interface Message { level: string; text: string; loader: string; truncated: boolean }

const maxText = 8000;
function level(type?: string) {
  if (type === "warning") return "warn";
  if (type === "error" || type === "assert") return "error";
  return type === "info" || type === "debug" ? type : "log";
}

// Use only the preview sent with the event. Never traverse page objects or invoke getters.
function describe(arg: RemoteValue) {
  if (arg.value !== undefined) return String(arg.value);
  if (arg.subtype === "error" && arg.description) return arg.description;
  if (arg.preview?.properties.length) {
    const items = arg.preview.properties.map(p => p.name + ": " + (p.value ?? "…"));
    if (arg.preview.overflow) items.push("…");
    return "{" + items.join(", ") + "}";
  }
  return arg.unserializableValue ?? arg.description ?? "undefined";
}

function format(args: RemoteValue[]) {
  let text = "";
  for (const arg of args) {
    text += (text ? " " : "") + describe(arg).slice(0, maxText * 2);
    if (text.length > maxText * 2) break;
  }
  return text;
}

export class BrowserConsole {
  private readonly contexts = new Map<number, Context>();
  private readonly messages: Message[] = [];
  private origin: string | undefined;
  private chars = 0;
  private dropped = 0;
  private since = Date.now();
  private windowStart = performance.now();
  private count = 0;
  private interrupted = false;
  private paused = false;

  constructor(private readonly network: BrowserNetwork) {}

  // Runtime.enable reports all existing default worlds, including child frames.
  mainContext(frameId: string) {
    if (this.paused) throw new Error("Console flood protection paused JavaScript on this tab for 10 seconds. Retry after it resumes.");
    for (const ctx of this.contexts.values()) {
      if (ctx.auxData?.frameId === frameId) return ctx.uniqueId;
    }
  }

  resume() {
    this.paused = false;
    this.since = Date.now();
    this.windowStart = performance.now();
    this.count = 0;
  }

  private document() {
    const frame = this.network.mainDocument;
    if (this.origin !== frame?.origin) {
      this.origin = frame?.origin;
      this.messages.length = 0;
      this.chars = 0;
      this.dropped = 0;
      this.interrupted = false;
    }
    return frame;
  }

  event(method: string, params: Diagnostic) {
    if (method === "Page.frameNavigated") { this.document(); return; }
    if (this.paused) return;
    if (method === "Runtime.executionContextsCleared") { this.contexts.clear(); return; }
    if (method === "Runtime.executionContextDestroyed") { this.contexts.delete(params.executionContextId!); return; }
    if (method === "Runtime.executionContextCreated") {
      const ctx = params.context;
      if (ctx?.auxData?.isDefault) this.contexts.set(ctx.id, ctx);
      return;
    }
    if (method !== "Runtime.consoleAPICalled" && method !== "Runtime.exceptionThrown" && method !== "Log.entryAdded") return;
    const { entry, exceptionDetails: error, args } = params;
    const hasObject = error?.exception?.objectId || (args ?? entry?.args)?.some(a => a.objectId);
    const release = hasObject ? "release" : undefined;
    // Both domains replay cached events on enable, including activity while MCP was off.
    if ((entry?.timestamp ?? params.timestamp ?? 0) <= this.since) return release;
    const now = performance.now();
    if (now - this.windowStart >= 5000) {
      this.windowStart = now;
      this.count = 0;
    }
    if (++this.count > 40_000) {
      this.paused = true;
      this.interrupted = true;
      this.contexts.clear();
      return "pause";
    }
    const frame = this.document();
    if (!frame) return release;
    if (entry) {
      if (entry.workerId || !entry.url || URL.parse(entry.url)?.origin !== frame.origin ||
          (entry.networkRequestId && !this.network.isPageRequest(entry.networkRequestId))) return release;
    } else {
      const ctx = this.contexts.get(error?.executionContextId ?? params.executionContextId!);
      if (ctx?.auxData?.frameId !== frame.id || ctx.origin !== frame.origin) return release;
    }
    const raw = entry?.text ?? (error
      ? [error.text, error.exception && describe(error.exception)].filter(Boolean).join(" ")
      : format(args ?? []));
    this.append(error ? "error" : level(entry?.level ?? params.type), raw, frame.loaderId);
    return release;
  }

  private append(severity: string, raw: string, loader: string) {
    // Bound work before redaction. Avoid long escaped control sequences in the JSON response.
    const safe = redactCredentialText(raw.slice(0, maxText * 2)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]|\p{Cs}/gu, "�")
      .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, "$1?[redacted]"));
    // V8 substrings can keep the entire original CDP string alive in the cache.
    const text = raw.length > maxText || safe.length > maxText
      ? Buffer.from(safe.slice(0, maxText).replace(/[\uD800-\uDBFF]$/, "")).toString() : safe;
    this.messages.push({ level: severity, text, loader, truncated: safe.length > text.length || raw.length >= maxText * 2 });
    this.chars += text.length;
    while (this.messages.length > 500 || this.chars > 2_000_000) {
      this.chars -= this.messages.shift()!.text.length;
      this.dropped++;
    }
  }

  list(pageUrl: string, { onlyErrors, pattern = "", limit = 50 }: BrowserInput, values: string[]) {
    const frame = this.document();
    if (!frame || frame.origin !== URL.parse(pageUrl)?.origin) throw new Error("Console recording does not match the current page.");
    const secrets = [...values].sort((a, b) => b.length - a.length);
    const matches = [];
    for (const item of this.messages) {
      // Keep a match masked after the field disappears or the page reloads.
      const before = item.text.length;
      for (const value of secrets) item.text = item.text.replaceAll(value, "█");
      this.chars -= before - item.text.length;
      if ((!onlyErrors || item.level === "error") && item.text.includes(pattern)) {
        matches.push({ level: item.level, text: item.text, truncated: item.truncated, earlierLoad: item.loader !== frame.loaderId });
      }
    }
    return { messages: matches.slice(-limit), total: matches.length, dropped: this.dropped, interrupted: this.interrupted || this.paused };
  }
}
