import { sanitizeLogValueWithPolicy } from "@lxe/core";
import { safeErrorText } from "@lxe/desktop-protocol/rpc-error";
import type { Browser } from "./browsers";
import { sensitiveValues } from "./browser-mask";
import { interruptible } from "./browser-page";

interface Evaluation {
  result: { type: string; value?: unknown; unserializableValue?: string };
  exceptionDetails?: {
    scriptId?: string;
    stackTrace?: unknown;
    text: string;
    exception?: { className?: string; description?: string; value?: unknown };
  };
}

const limit = 32000;
const executionMs = 5000;

// Inspect both sides of the call: the script may fill or remove a sensitive field.
// Redaction is best effort, not a security boundary for arbitrary page code.
function output({ result, exceptionDetails: error }: Evaluation, values: string[]) {
  const secrets = [...new Set(values)].sort((a, b) => b.length - a.length);
  function mask(text: string) {
    for (const value of secrets) text = text.replaceAll(value, "█");
    return text;
  }
  if (error) {
    const exception = error.exception;
    throw new Error(safeErrorText(mask(exception?.description ?? String(exception?.value ?? error.text))));
  }
  if (result.type === "undefined") return { type: "undefined" };
  if (result.unserializableValue !== undefined) return { type: result.type, result: mask(result.unserializableValue) };
  if (result.value === undefined) throw new Error(`Cannot return a ${result.type}. End with a JSON value.`);
  const tooLarge = (length: number) => ({ truncated: true, length, message: "Result exceeds 32000 characters. Return a smaller selection." });
  const size = JSON.stringify(result.value).length;
  if (size > limit) return tooLarge(size);
  // Inspect text and sampled values without treating page data as a log record.
  function clean(value: unknown, depth = 0): unknown {
    if (typeof value === "string") return sanitizeLogValueWithPolicy(mask(value), { maxString: limit });
    if (typeof value === "number" && secrets.includes(String(value))) return "[redacted]";
    if (value && typeof value === "object") {
      if (depth >= 64) return "[max depth]";
      if (Array.isArray(value)) return value.map(v => clean(v, depth + 1));
      return Object.fromEntries(Object.entries(value).map(([key, v]) => [mask(key), clean(v, depth + 1)]));
    }
    return value;
  }
  const value = clean(result.value);
  const length = JSON.stringify(value).length;
  return length > limit ? tooLarge(length) : { result: value };
}

// One short-lived debugger session on the sidebar guest only. Attaching afresh
// lets Runtime.enable report existing contexts and detaching releases all handles.
export async function evaluatePage(tab: Browser, text: string, request: AbortSignal, check: () => void) {
  const wc = tab.contents!, revision = tab.revision;
  const stopped = new AbortController();
  const signal = AbortSignal.any([request, stopped.signal, AbortSignal.timeout(15000)]);
  function current() {
    signal.throwIfAborted();
    check();
    if (tab.snapshot.error) throw new Error(tab.snapshot.error);
    if (tab.revision !== revision || !tab.ready || tab.restoring || wc.isLoadingMainFrame() || !/^https?:/.test(wc.getURL())) {
      throw new Error("Page changed or is not ready for JavaScript.");
    }
  }
  current();
  const debug = wc.debugger;
  if (debug.isAttached() || wc.isDevToolsOpened()) throw new Error("Another debugger is using this tab. Close it before running JavaScript.");
  const navigate = (event: { isMainFrame: boolean }) => {
    if (event.isMainFrame) stopped.abort(new Error("The page started navigating."));
  };
  const closed = () => stopped.abort(new Error("Browser tab was closed or detached."));
  let owned = true, sent = false;
  const detached = (_event: unknown, reason: string) => {
    owned = false;
    stopped.abort(new Error(`Page debugger detached: ${reason}`));
  };
  const contexts = new Map<string, string>();
  const message = (_event: unknown, method: string, params: { context?: {
    uniqueId: string; auxData?: { isDefault: boolean; frameId: string };
  } }) => {
    const ctx = params.context;
    if (method === "Runtime.executionContextCreated" && ctx?.auxData?.isDefault) {
      contexts.set(ctx.auxData.frameId, ctx.uniqueId);
    }
  };
  debug.attach();
  debug.on("message", message);
  debug.once("detach", detached);
  wc.on("did-start-navigation", navigate);
  wc.once("destroyed", closed);
  try {
    await interruptible(debug.sendCommand("Runtime.enable"), signal);
    current();
    const { frameTree: { frame } } = await interruptible(debug.sendCommand("Page.getFrameTree"), signal);
    const uniqueContextId = contexts.get(frame.id);
    if (!uniqueContextId || frame.unreachableUrl) throw new Error("No live main-frame JavaScript context for this page.");
    current();
    const before = await sensitiveValues(wc, signal);
    function run(expression: string, replMode: boolean): Promise<Evaluation> {
      current();
      sent = true;
      const start = performance.now();
      return interruptible(debug.sendCommand("Runtime.evaluate", {
        expression, uniqueContextId, replMode, awaitPromise: true, returnByValue: true,
        allowUnsafeEvalBlockedByCSP: false, timeout: executionMs,
      }), signal).catch(error => {
        // Chromium may report just "Internal error" for a terminated evaluation.
        const elapsed = Math.round(performance.now() - start);
        if (elapsed >= executionMs && error instanceof Error) {
          throw new Error(`${error.message} (Runtime.evaluate elapsed ${elapsed} ms, limit ${executionMs} ms)`);
        }
        throw error;
      });
    }
    let response = await run(`{${text}\n}`, true);
    const error = response.exceptionDetails;
    // Only a parser rejection is safe to retry. A script can throw a SyntaxError
    // with identical text after it has already changed the page.
    if (error?.scriptId && !error.stackTrace && error.exception?.className === "SyntaxError" &&
        error.exception.description === "SyntaxError: Illegal return statement") {
      response = await run(`(async () => {\n${text}\n})()`, false);
    }
    current();
    const after = await sensitiveValues(wc, signal);
    current();
    return output(response, [...before, ...after]);
  } catch (cause) {
    const error = signal.aborted ? signal.reason : cause;
    if (!sent) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${detail} JavaScript was sent. Check the tab before retrying. Changes may have taken effect.`);
  } finally {
    wc.off("did-start-navigation", navigate);
    wc.off("destroyed", closed);
    debug.off("message", message);
    debug.off("detach", detached);
    if (owned && !wc.isDestroyed() && debug.isAttached()) debug.detach();
  }
}
