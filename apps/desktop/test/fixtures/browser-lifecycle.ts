import type { BrowserWindow } from "electron";
import type { Server } from "node:http";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ManualToolsService } from "../../src/main/manual-tools/service";
import { executeBrowser } from "../../src/main/gateway/browser-mcp";
import { canSuspendBrowser, TOOL_LINGER_MS } from "../../src/main/manual-tools/browser-activity";

async function until(condition: () => boolean, message: string) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for " + message);
    await delay(15);
  }
}

export async function checkLifecycle(win: BrowserWindow, root: string, url: string, server: Server) {
  const admission = Promise.withResolvers<string>();
  const service = new ManualToolsService(() => win, root, async id => id === "lookup" ? admission.promise : root);
  const { browsers } = service;
  const sessionId = "audit";
  const budget = browsers.watchWindow(win.webContents);
  const channel = new AbortController();
  browsers.recordDiagnostics(channel.signal);
  async function call(name: string, args: object = {}, signal = new AbortController().signal, id = sessionId) {
    const result = await executeBrowser(service, {
      name, arguments: args, signal, assertCurrent() { signal.throwIfAborted(); },
      caller: { session_id: id, platform: "feishu", turn_id: "audit-turn", tool_call_id: "audit-tool" },
    });
    const block = result.content[0]!;
    assert.equal(block.type, "text");
    return JSON.parse(block.text);
  }

  const cancel = new AbortController();
  const pending = assert.rejects(call("tabs_create", { url }, cancel.signal, "lookup"), /abort/i);
  assert.equal(service.activity().length, 1);
  cancel.abort();
  await pending;
  assert.deepEqual(service.activity(), []);
  admission.resolve(root);
  await delay(30);
  assert.deepEqual(browsers.tabs("lookup"), []);

  const { tabId } = await call("tabs_create", { url, background: true });
  const tab = browsers.tabs(sessionId)[0]!, wc = tab.contents!;
  const js = (code: string) => wc.executeJavaScript(code);
  const active = () => win.webContents.executeJavaScript("document.body.dataset.active");
  const previous = await active();
  assert.equal((await call("tabs_select", { tabId, handoff: true })).paneState, "hidden");
  assert.equal(await active(), previous);

  // Release the HTTP response only after the agent has stopped waiting.
  const response = Promise.withResolvers<() => void>();
  const late: import("node:http").RequestListener = (req, res) => {
    if (req.url !== "/late") return;
    server.removeListener("request", late);
    response.resolve(() => res.end("<h1>Late result</h1>"));
  };
  server.prependListener("request", late);
  const stop = new AbortController();
  const stopped = assert.rejects(call("navigate", { url: url + "late" }, stop.signal), /abort/i);
  const finish = await response.promise;
  stop.abort();
  await stopped;
  finish();
  await until(() => wc.getURL() === url + "late" && !wc.isLoading(), "navigation after cancellation");
  assert.match((await call("read_page")).content, /Late result/);

  const replaced = assert.rejects(call("navigate", { url: url + "stall" }), /replaced/);
  await until(() => wc.isLoadingMainFrame(), "before replacement");
  browsers.navigate(sessionId, tabId, url + "two");
  await replaced;
  await until(() => wc.getURL() === url + "two" && !wc.isLoading(), "replacement");
  assert.equal((await call("navigate", { url: url + "redirect" })).url, url + "two");
  assert.equal((await call("navigate", { url: url + "two#section" })).url, url + "two#section");
  // Once the requested page has committed, a subsequent navigation is independent.
  wc.once("did-navigate", () => browsers.navigate(sessionId, tabId, url + "two"));
  await call("navigate", { url });
  await until(() => wc.getURL() === url + "two" && !wc.isLoading(), "post-commit navigation");
  wc.downloadURL(url + "download");
  await until(() => !!tab.snapshot.warning, "download denial");
  assert.match(tab.snapshot.warning!, /Downloads are disabled/);
  assert.match((await call("read_page")).content, /Second page/);
  assert.equal(tab.snapshot.error, "");

  // Hold the viewport synchronization across a document replacement.
  const send = wc.debugger.sendCommand.bind(wc.debugger);
  const hold = (fail: boolean) => {
    const gate = Promise.withResolvers<void>();
    let paused = false;
    wc.debugger.sendCommand = async (method, ...args) => {
      if (method !== "Emulation.setDeviceMetricsOverride" || paused) return send(method, ...args);
      paused = true;
      await gate.promise;
      if (fail) throw new Error("fixture viewport failure");
      return send(method, ...args);
    };
    return { release: gate.resolve, entered: () => until(() => paused, "viewport request") };
  };
  const blocked = hold(false);
  const choosing = browsers.chooseSize(sessionId, tabId, { width: 768, height: 1024 });
  await blocked.entered();
  const script = assert.rejects(call("javascript_tool", {
    action: "javascript_exec", text: "window.unexpected = true",
  }), /changed/i);
  browsers.navigate(sessionId, tabId, url);
  await until(() => wc.getURL() === url && tab.ready && !wc.isLoading(), "page during resize");
  blocked.release();
  await choosing;
  await script;
  wc.debugger.sendCommand = send;
  assert.equal(await js("window.unexpected"), undefined);
  await browsers.chooseSize(sessionId, tabId, null);

  // A failed agent request must not reject the user's subsequent toolbar choice.
  const failedResize = hold(true);
  const agent = assert.rejects(call("resize_window", { width: 1000, height: 900 }), /fixture viewport failure/);
  await failedResize.entered();
  const manual = browsers.chooseSize(sessionId, tabId, { width: 1280, height: 800 });
  failedResize.release();
  await Promise.all([agent, manual]);
  wc.debugger.sendCommand = send;
  assert.equal(await js("innerWidth"), 1280);
  assert.equal(tab.snapshot.viewport?.source, "user");
  assert.equal(tab.snapshot.viewportError, undefined);
  await browsers.chooseSize(sessionId, tabId, null);

  await call("resize_window", { preset: "tablet" });
  const failure = hold(true);
  const rejected = assert.rejects(browsers.chooseSize(sessionId, tabId, { width: 375, height: 812 }), /fixture viewport failure/);
  await failure.entered();
  browsers.endTurn(sessionId, "audit-turn");
  failure.release();
  await rejected;
  wc.debugger.sendCommand = send;
  assert.equal(tab.snapshot.viewport, undefined);
  assert.equal(await js("innerWidth"), tab.view!.getBounds().width);

  assert(await canSuspendBrowser(tab));
  await js("document.querySelector('input').value='unsubmitted'");
  assert(!await canSuspendBrowser(tab));
  await js("document.querySelector('input').value=''; window.onbeforeunload=()=>true;void 0");
  assert(!await canSuspendBrowser(tab));
  await js("window.onbeforeunload=null; const sub=document.createElement('iframe'); document.body.append(sub); " +
    "sub.contentDocument.body.innerHTML='<textarea></textarea>'; sub.contentDocument.querySelector('textarea').value='work'");
  assert(!await canSuspendBrowser(tab));
  await js("sub.remove()");
  assert(await canSuspendBrowser(tab));
  // Only one real page is eligible. Simulate the other 32 protected slots.
  await browsers.chooseSize(sessionId, tabId, { width: 768, height: 1024 });
  tab.activity.clear();
  // Let the guest confirm its new size before starting the time-limited idle check.
  assert.equal(await js("innerWidth"), 768);
  const pages = Array.from({ length: 32 }, () => budget.track("busy", {
    isLive: () => true, isBusy: () => true, suspend: () => assert.fail("busy tab"),
  }));
  budget.enforce();
  await until(() => !tab.contents, "idle suspension");
  const resumed = await call("tabs_select", { tabId });
  assert.equal(resumed.state, "ready");
  assert.equal((await call("tabs_context")).tabs[0].state, "ready");
  assert.match((await call("read_page")).content, /First page/);
  assert.equal(tab.snapshot.viewport?.source, "user");
  assert.equal(await tab.contents!.executeJavaScript("innerWidth"), 768);
  assert.equal(tab.contents!.getBackgroundThrottling(), false);
  for (const page of pages) page.remove();
  if (process.env.LXE_BROWSER_LINGER_TEST === "1") {
    const started = performance.now();
    await delay(TOOL_LINGER_MS - 1000);
    assert(tab.activity.active);
    await until(() => !tab.activity.active, "throttle restoration");
    assert(tab.contents!.getBackgroundThrottling());
    console.log("BROWSER_LINGER_OK", Math.round(performance.now() - started));
  }
  await call("tabs_close", { tabId });
  assert(!tab.activity.active);
  assert.equal(await service.call({ operation: "browser.mount", input: { sessionId, id: tabId } }), null);
  assert.deepEqual(browsers.tabs(sessionId), []);
  channel.abort();
  await service.closeSession();
  console.log("BROWSER_LIFECYCLE_OK");
}
