import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { WebContents } from "electron";

type Call = (name: string, args?: Record<string, unknown>, signal?: AbortSignal) => Promise<any>;

export async function checkWait(wc: WebContents, call: Call, url: string) {
  const wait = (args: Record<string, unknown>, signal?: AbortSignal) => call("computer", { action: "wait", ...args }, signal);
  const tabId = (await call("tabs_context")).tabs[0].tabId;
  assert.deepEqual(await wait({ duration: 0 }), { tabId, ok: true });
  await wc.executeJavaScript(`document.body.innerHTML = '<article>Order</article><aside>We’re   “DONE”…</aside>' +
    '<p>Loading</p><span hidden>Invisible</span><input value="Invisible"><iframe srcdoc="Invisible"></iframe>';
    history.replaceState(null, "", "/Receipt?x=1")`);
  const ready = await wait({ until_text: 'we\'re "done"...', until_url: "/Receipt?x=1" });
  assert.equal(ready.tabId, tabId);
  assert.equal(ready.status, "met");
  assert.equal((await wait({ until_text: "Invisible", duration: 0.1 })).status, "not_met");
  assert.equal((await wait({ until_text: "Order", until_url: "/receipt", duration: 0.1 })).status, "not_met");
  const missing = await wait({ until_text_gone: "not present" });
  assert.equal(missing.status, "never_seen");
  assert(missing.elapsedMs >= 1000);

  // Both positive conditions hold at the outset. Only the removal may release this wait.
  const combined = wait({ until_text: "Order", until_url: "/Receipt", until_text_gone: "loading", duration: 5 });
  await delay(300);
  await wc.executeJavaScript("document.querySelector('p').remove()");
  const done = await combined;
  assert.equal(done.status, "met");
  assert(done.elapsedMs >= 290);

  const next = wait({ until_url: "/two", until_text: "Second page", duration: 5 });
  await delay(50);
  await wc.loadURL(url + "two");
  assert.equal((await next).status, "met");

  const route = wait({ until_url: "#complete", until_text: "Second page", duration: 5 });
  await delay(50);
  await wc.executeJavaScript("history.pushState(null, '', '#complete')");
  assert.equal((await route).status, "met");

  const abort = new AbortController();
  const stopped = assert.rejects(wait({ until_text: "never" }, abort.signal), /abort/i);
  await delay(50);
  abort.abort();
  await stopped;
  assert.equal((await wait({ until_url: "/two" })).status, "met");

  if (process.env.LXE_BROWSER_WAIT_TEST === "1") {
    const full = await wait({ until_text: "never" });
    assert.equal(full.status, "not_met");
    assert(full.elapsedMs >= 30_000 && full.elapsedMs < 35_000);
    console.log("BROWSER_WAIT_30_OK", full.elapsedMs);
  }
  console.log("BROWSER_WAIT_OK");
}
