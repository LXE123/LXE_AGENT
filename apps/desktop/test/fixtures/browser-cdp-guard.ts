import assert from "node:assert/strict";
import type { Browser } from "../../src/main/manual-tools/browsers";
import { browserHeapGuard } from "../../src/main/manual-tools/browser-cdp-guard";

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>;

export async function checkCdpGuard(tab: Browser, sibling: Browser, call: Call, other: Call, previousId: string) {
  const wc = tab.contents!, peer = sibling.contents!, cdp = tab.cdp!;
  const script = (text: string) => call("javascript_tool", { action: "javascript_exec", text });
  const old = await cdp.ensure();
  await sibling.cdp!.ensure();
  await wc.executeJavaScript("window.savedValue = 42");

  // Inject events at the debugger boundary so slow CI runners also cross the limit in one window.
  const flood = (count: number) => {
    const event = { type: "log", timestamp: Date.now() + 1, args: [{ value: "spam" }] };
    for (let i = 0; i < count; i++) wc.debugger.emit("message", {}, "Runtime.consoleAPICalled", event);
  };
  flood(40_001);
  assert(old.lifetime.aborted);
  assert.equal(old.logs.list(wc.getURL(), {}, []).total, 0);
  assert.equal(old.network.list(wc.getURL(), {}).total, 0);
  assert(!wc.debugger.isAttached());
  assert(peer.debugger.isAttached());
  await cdp.prepare();
  assert(!wc.debugger.isAttached());
  await wc.executeJavaScript("console.log('while-detached')");
  assert.equal((await script("window.savedValue")).result, 42);
  assert(wc.debugger.isAttached());
  assert.equal(wc.debugger.listenerCount("message"), 1);
  const consoleList = await call("read_console_messages");
  assert.equal(consoleList.interrupted, true);
  assert.equal(consoleList.resetReason, "console_flood");
  assert.doesNotMatch(JSON.stringify(consoleList), /after-reconnect|while-detached/);
  const network = await call("read_network_requests", { urlPattern: "/online" });
  assert.equal(network.resetReason, "console_flood");
  assert.equal(network.total, 0);
  await assert.rejects(call("read_network_requests", { requestId: previousId }), /Unknown or expired/);
  flood(5_001);
  assert(!wc.debugger.isAttached());

  // Disconnect after a side effect but before the script produces a result.
  const started = new Promise(resolve => wc.once("page-title-updated", resolve));
  const pending = assert.rejects(script(`
    window.runs = (window.runs || 0) + 1;
    document.title = "guard-pending";
    await new Promise(() => {});
  `), /heap pressure.*JavaScript was sent/);
  await started;
  browserHeapGuard.check(1_499_999_999);
  assert(wc.debugger.isAttached() && peer.debugger.isAttached());
  browserHeapGuard.check(1_500_000_000);
  await pending;
  assert(!wc.debugger.isAttached() && !peer.debugger.isAttached());
  await sibling.cdp!.prepare();
  await other("read_page");
  assert(!peer.debugger.isAttached());
  assert.equal((await script("window.runs")).result, 1);
  assert(!peer.debugger.isAttached());
  assert.equal((await other("read_network_requests")).resetReason, "heap_pressure");
  assert(peer.debugger.isAttached());
  browserHeapGuard.check(1_500_000_000);
  assert(wc.debugger.isAttached() && peer.debugger.isAttached());
  console.log("BROWSER_CDP_GUARD_OK");
}
