import { setTimeout as delay } from "node:timers/promises";
import { safeErrorText } from "@lxe/desktop-protocol/rpc-error";
import type { BrowserInput } from "../gateway/browser-tools";
import { interruptible } from "./browser-page";
import type { Browser } from "./browsers";

// Serialized into the isolated main-frame world. A status toast can be outside the
// article, so inspect the rendered body and only send the match flags back.
function probe(text?: string, gone?: string) {
  if (!document.body) return null;
  const normalize = (s: string) => s.replace(/…/g, "...").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/\s+/g, " ").trim().toLowerCase();
  // innerText otherwise falls back to textContent for an unrendered body.
  const raw = getComputedStyle(document.body).display === "none" ? "" : document.body.innerText;
  const body = normalize(raw.slice(0, 1_000_000));
  return {
    present: !text || body.includes(normalize(text)),
    stillHere: !!gone && body.includes(normalize(gone)),
    truncated: raw.length > 1_000_000,
  };
}

type WaitStatus = "met" | "never_seen" | "not_met" | "not_checked";

export async function waitForPage(tab: Browser, args: BrowserInput, signal: AbortSignal, attached: () => void) {
  const wc = tab.contents!;
  const start = performance.now(), end = start + (args.duration ?? 30) * 1000;
  const result = (status: WaitStatus, error?: string) => ({
    status, elapsedMs: Math.round(performance.now() - start), ...(error && { error: safeErrorText(error) }),
  });
  const url = args.until_url?.trim();
  const gone = args.until_text_gone;
  const code = args.until_text || gone ? '(' + probe.toString() + ')(...' + JSON.stringify([args.until_text, gone]) + ')' : undefined;
  const ready = () => tab.ready && !tab.restoring && !wc.isLoadingMainFrame() && /^https?:/.test(wc.getURL());
  let revision = tab.revision, firstRead = 0, seenHere = false, seenEver = false;
  let pending: Promise<ReturnType<typeof probe>> | undefined;
  for (;;) {
    attached();
    if (tab.snapshot.error) return result("not_checked", tab.snapshot.error);
    if (tab.revision !== revision) {
      revision = tab.revision;
      firstRead = 0;
      seenHere = false;
      pending = undefined;
    }
    const now = performance.now();
    // Sample once at the deadline too. Even a timeout shorter than one poll
    // interval must be able to observe a change after the first read.
    const last = now >= end;
    let outcome: WaitStatus = "not_checked";
    let readError: string | undefined;
    if (ready()) {
      let sample: ReturnType<typeof probe> = { present: true, stillHere: false, truncated: false };
      if (code) {
        // Reuse an outstanding read on a slow renderer rather than queuing more evaluations.
        const budget = AbortSignal.timeout(Math.ceil(Math.min(2000, Math.max(200, end - now))));
        try {
          pending ??= wc.executeJavaScriptInIsolatedWorld(1004, [{ code }]);
          sample = await interruptible(pending, AbortSignal.any([signal, budget]));
          pending = undefined;
        } catch (error) {
          attached();
          readError = error instanceof Error ? error.message : String(error);
          if (!budget.aborted) {
            pending = undefined;
            if (tab.revision === revision && ready()) return result("not_checked", readError);
          }
          sample = null;
        }
      }
      attached();
      if (sample && tab.revision === revision && ready()) {
        const sampled = performance.now();
        firstRead ||= sampled;
        seenHere ||= sample.stillHere;
        seenEver ||= seenHere;
        // Absence cannot be established from a truncated document.
        const unknown = sample.truncated && (!sample.present || (gone && !sample.stillHere));
        if (unknown) return result("not_checked", "Wait text scan exceeded 1000000 characters.");
        const matches = (!url || wc.getURL().includes(url)) && sample.present && !sample.stillHere;
        if (matches && (!gone || seenHere || sampled - firstRead >= 1000)) {
          return result(gone && !seenEver ? "never_seen" : "met");
        }
        outcome = matches && gone && !seenEver ? "never_seen" : "not_met";
      }
    }
    if (last || performance.now() >= end) return result(outcome, tab.snapshot.error || readError);
    const interval = Math.min(500, Math.max(200, performance.now() - now));
    const remaining = end - performance.now();
    if (remaining > 0) await delay(Math.min(interval, remaining), undefined, { signal });
  }
}
