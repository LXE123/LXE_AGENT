import { randomUUID } from "node:crypto";
import { sanitizeLogValueWithPolicy } from "@lxe/core";
import { safeErrorText } from "@lxe/desktop-protocol/rpc-error";
import type { Browser } from "./browsers";
import { sensitiveValues } from "./browser-mask";
import { fieldValueMask } from "./browser-text-mask";
import { interruptible } from "./browser-page";

interface Evaluation {
  result: { type: string; objectId?: string; value?: unknown; unserializableValue?: string };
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
  const mask = fieldValueMask(values);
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
    if (typeof value === "number" && values.includes(String(value))) return "[redacted]";
    if (value && typeof value === "object") {
      if (depth >= 64) return "[max depth]";
      if (Array.isArray(value)) return value.map(v => clean(v, depth + 1));
      const keys = new Set<string>();
      return Object.fromEntries(Object.entries(value).map(([key, v]) => {
        const name = mask(key);
        if (keys.has(name)) throw new Error("Masking sensitive values produced duplicate JSON keys. Return an array of entries instead.");
        keys.add(name);
        return [name, clean(v, depth + 1)];
      }));
    }
    return value;
  }
  const value = clean(result.value);
  const length = JSON.stringify(value).length;
  return length > limit ? tooLarge(length) : { result: value };
}

export async function evaluatePage(tab: Browser, text: string, request: AbortSignal, check: () => void) {
  const wc = tab.contents!, revision = tab.revision;
  const stopped = new AbortController();
  let signal = AbortSignal.any([request, stopped.signal, AbortSignal.timeout(15000)]);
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
  if (!tab.cdp) throw new Error("Browser debugger is not active on this tab.");
  const { lifetime, logs } = await interruptible(tab.cdp.ensure(), signal);
  signal = AbortSignal.any([signal, lifetime]);
  current();
  const navigate = (event: { isMainFrame: boolean }) => {
    if (event.isMainFrame) stopped.abort(new Error("The page started navigating."));
  };
  const closed = () => stopped.abort(new Error("Browser tab was closed or detached."));
  const objectGroup = `sidebar-script:${randomUUID()}`;
  let sent = false;
  function release() {
    if (!lifetime.aborted && !wc.isDestroyed() && debug.isAttached()) {
      void debug.sendCommand("Runtime.releaseObjectGroup", { objectGroup }).catch(() => {});
    }
  }
  function evaluate(method: "Runtime.evaluate" | "Runtime.callFunctionOn", params: object): Promise<Evaluation> {
    current();
    sent = true;
    const pending = debug.sendCommand(method, { ...params, awaitPromise: true, objectGroup });
    return interruptible(pending, signal).catch(error => {
      // Cancellation stops our wait. Chromium may still create a handle after finally ran.
      if (signal.aborted) void pending.then(release, () => {});
      throw error;
    });
  }
  wc.on("did-start-navigation", navigate);
  wc.once("destroyed", closed);
  try {
    const { frameTree: { frame } } = await interruptible(debug.sendCommand("Page.getFrameTree"), signal);
    const uniqueContextId = logs.mainContext(frame.id);
    if (!uniqueContextId || frame.unreachableUrl) throw new Error("No live main-frame JavaScript context for this page.");
    current();
    const before = await sensitiveValues(wc, signal);
    function run(expression: string, replMode: boolean): Promise<Evaluation> {
      const start = performance.now();
      return evaluate("Runtime.evaluate", {
        expression, uniqueContextId, replMode, returnByValue: !replMode,
        allowUnsafeEvalBlockedByCSP: false, timeout: executionMs,
      }).catch(error => {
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
    // REPL mode awaits a wrapper whose last expression can still be a Promise.
    // Resolve the original handle outside REPL mode without running the script again.
    if (!response.exceptionDetails && response.result.objectId) {
      response = await evaluate("Runtime.callFunctionOn", {
        objectId: response.result.objectId, functionDeclaration: "function() { return this; }",
        returnByValue: true,
      });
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
    release();
  }
}
