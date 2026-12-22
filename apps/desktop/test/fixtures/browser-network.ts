import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { checkCdpGuard } from "./browser-cdp-guard";
import { checkConsole } from "./browser-console";
import type { ManualBrowsers } from "../../src/main/manual-tools/browsers";

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>;
async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  return "http://127.0.0.1:" + address.port;
}

export async function checkNetwork(browsers: ManualBrowsers, call: Call, other: Call, channel: AbortController) {
  const api = createServer((_req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", "text/plain");
    res.end("cross-origin fixture");
  });
  const apiUrl = await listen(api);
  let writes = 0;
  const site = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/plain");
    if (req.url === "/start") {
      res.setHeader("Content-Type", "text/html");
      return res.end(`<input type="password" value="hidden-fixture"><script>
        console.log('early-main', { order: 42 });
        console.warn('field', document.querySelector('input').value);
        console.error('token=hidden-token');
        setTimeout(() => { throw new Error('uncaught-fixture') });
        Promise.reject(new Error('rejection-fixture'));
        window.early = fetch('/early').then(r => r.text())</script><iframe src="/subframe"></iframe>`);
    }
    if (req.url === "/subframe") {
      res.setHeader("Content-Type", "text/html");
      return res.end("<script>console.error('child-console');fetch('/inside-frame')</script>");
    }
    if (req.url?.startsWith("/purchase")) {
      writes++;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("X-Secret", "fixture-header");
      return res.end(JSON.stringify({ order: 42, token: "fixture-key" }));
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/done" });
      return res.end();
    }
    if (req.url === "/binary") {
      res.setHeader("Content-Type", "application/octet-stream");
      return res.end(Buffer.from([0, 192, 251, 255]));
    }
    if (req.url === "/large") return res.end("z".repeat(10001));
    if (req.url === "/oversize") return res.end("z".repeat(5 * 1024 * 1024));
    if (req.url?.startsWith("/batch/")) return res.end("b".repeat(3 * 1024 * 1024));
    if (req.url === "/missing") res.statusCode = 404;
    res.end("fixture response");
  });
  const url = await listen(site);
  const read = (args: Record<string, unknown> = {}) => call("read_network_requests", args);
  const script = (text: string) => call("javascript_tool", { action: "javascript_exec", text });
  const one = async (urlPattern: string) => {
    for (let n = 0; n < 40; n++) {
      const { requests } = await read({ urlPattern, limit: 1 });
      if (requests[0]?.finished) return requests[0];
      await delay(25);
    }
    throw new Error("Missing completed " + urlPattern + " in " + JSON.stringify(await read()));
  };
  try {
    const { tabId } = await call("tabs_create", { url: url + "/start", background: true });
    const wc = browsers.tabs("network")[0]!.contents!;
    assert.equal((await script("await window.early")).result, "fixture response");
    assert.equal((await one("/start")).resourceType, "Document");
    const early = await one("/early");
    assert.equal((await read({ requestId: early.requestId })).body, "fixture response");
    const result = await script(`
      await fetch('/purchase?key=fixture-query', {method:'POST', body:'fixture-post'}).then(r=>r.json());
      for (const path of ['/redirect','/missing','/large','/binary','/oauth/token']) await fetch(path).then(r=>r.arrayBuffer());
      await fetch('${apiUrl}/orders').then(r=>r.text())`);
    assert.equal(result.result, "cross-origin fixture");
    const post = await one("/purchase");
    assert.equal(post.method, "POST");
    assert.equal(post.status, 200);
    const response = await read({ requestId: post.requestId });
    assert.deepEqual(JSON.parse(response.body), { order: 42, token: "[redacted]" });
    assert.equal(writes, 1);
    const list = await read();
    assert.doesNotMatch(JSON.stringify([list, response]), /fixture-(query|key|header|post)|inside-frame|subframe|oauth/);
    assert.equal((await read({ urlPattern: "fixture-query" })).total, 0);
    assert.equal((await read({ limit: 2 })).requests.length, 2);
    const cross = await one("/orders");
    assert.equal(cross.crossOrigin, true);
    assert.equal(cross.status, 200);
    await assert.rejects(read({ requestId: cross.requestId }), /Cross-origin/);
    const hop = await one("/redirect");
    assert.equal(hop.status, 302);
    await assert.rejects(read({ requestId: hop.requestId }), /redirected/);
    assert.equal((await read({ requestId: (await one("/done")).requestId })).body, "fixture response");
    assert.equal((await one("/missing")).status, 404);
    const logs = (pattern: string) => call("read_console_messages", { pattern });
    await checkConsole(wc, call, tabId);
    const large = await read({ requestId: (await one("/large")).requestId });
    assert.equal(large.body.length, 10000);
    assert.equal(large.truncated, true);
    const binary = await read({ requestId: (await one("/binary")).requestId });
    assert.equal(binary.byteLength, 4);
    assert(!("body" in binary));
    const sibling = await call("tabs_create", { url, background: true });
    await assert.rejects(read({ tabId: sibling.tabId, requestId: early.requestId }), /Unknown or expired/);
    assert.equal((await call("read_console_messages", { tabId: sibling.tabId, pattern: "early-main" })).total, 0);
    await call("tabs_close", { tabId: sibling.tabId });
    await other("tabs_create", { url, background: true });
    await assert.rejects(other("read_network_requests", { tabId }), /No matching/);
    await assert.rejects(other("read_console_messages", { tabId }), /No matching/);
    assert.equal((await other("read_console_messages")).total, 0);
    await assert.rejects(other("read_network_requests", { requestId: early.requestId }), /Unknown or expired/);
    await call("navigate", { url: url + "/next" });
    assert.equal((await one("/early")).earlierLoad, true);
    assert.equal((await logs("early-main")).messages[0].earlierLoad, true);
    assert.equal((await logs("hidden-fixture")).total, 0);
    assert.equal((await read({ urlPattern: "/orders" })).total, 0);
    await script("await fetch('/oversize').then(r => r.arrayBuffer()).then(b => b.byteLength)");
    const big = await one("/oversize");
    await assert.rejects(read({ requestId: big.requestId }), /evict|resource|buffer|data/i);
    await script("for(let n=0;n<7;n++) await fetch('/batch/'+n).then(r=>r.arrayBuffer()); true");
    const first = await one("/batch/0"), last = await one("/batch/6");
    await assert.rejects(read({ requestId: first.requestId }), /evict|resource|buffer|data/i);
    assert.equal((await read({ requestId: last.requestId })).body, "b".repeat(10000));
    await call("navigate", { url: apiUrl + "/next" });
    assert.equal((await logs("early-main")).total, 0);
    await assert.rejects(read({ requestId: early.requestId }), /Unknown or expired/);
    await call("navigate", { url: url + "/after" });
    assert.equal((await read({ urlPattern: "/early" })).total, 0);
    assert.equal((await logs("early-main")).total, 0);
    await script("console.log('before-close')");
    assert.equal((await logs("before-close")).total, 1);
    const beforeClose = await one("/after");
    wc.sendInputEvent({ type: "keyDown", keyCode: "Shift" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Shift" });
    channel.abort();
    assert(!wc.debugger.isAttached());
    await wc.executeJavaScript("console.log('offline'); fetch('/offline').then(r => r.text())");
    const reconnect = new AbortController();
    browsers.recordDiagnostics(reconnect.signal);
    const afterReconnect = await read({ urlPattern: "/offline" });
    assert.equal(afterReconnect.total, 0);
    assert.equal(afterReconnect.userInputNotice, undefined);
    await assert.rejects(read({ requestId: beforeClose.requestId }), /Unknown or expired/);
    await script("await fetch('/online').then(r => r.text())");
    assert.equal((await one("/online")).status, 200);
    await script("console.log('after-reconnect')");
    assert.equal((await logs("before-close")).total + (await logs("offline")).total, 0);
    assert.equal((await logs("after-reconnect")).total, 1);
    await checkCdpGuard(browsers.tabs("network")[0]!, browsers.tabs("network-other")[0]!, call, other, (await one("/online")).requestId);
    reconnect.abort();
    assert(!wc.debugger.isAttached());
    console.log("BROWSER_NETWORK_OK");
  } finally {
    site.close();
    api.close();
  }
}
