import { app, BrowserWindow, nativeImage } from "electron";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { ManualToolsService } from "../../src/main/manual-tools/service";
import { registerTeamSkillsGuest } from "../../src/main/app-shell/team-skills-view";
import { executeBrowser } from "../../src/main/gateway/browser-mcp";
import { checkLifecycle } from "./browser-lifecycle";
import { checkBrowserOverlays } from "./browser-overlays";
import { checkHiddenCapture } from "./browser-capture";
import { checkComputer } from "./browser-computer";
import { checkTyping } from "./browser-typing";
import { checkUserInput } from "./browser-user-input";
import { checkReading } from "./browser-reading";
import { checkWait } from "./browser-wait";
import { checkResize } from "./browser-resize";
import { checkBrowserMask } from "./browser-mask";
import { checkJavaScript } from "./browser-javascript";
import { checkNetwork } from "./browser-network";

const root = process.argv[2]!;
app.setPath("userData", root);
app.setPath("sessionData", root);
if (process.platform === "win32") app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
const server = createServer((req, res) => {
  if (req.url === "/stall" || req.url === "/late") return;
  if (req.url === "/redirect") return res.writeHead(302, { Location: "/two" }).end();
  if (req.url === "/data") return res.end(JSON.stringify({ signedIn: req.headers.cookie?.includes("profile=shared") }));
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(`<!doctype html><title>Fixture</title><body style="background:#447799;height:3000px">
    <h1>${req.url === "/two" ? "Second" : "First"} page</h1>
    <input placeholder="City" oninput="out.textContent=this.value" onkeydown="out.textContent='Key '+event.key">
    <input type="checkbox" aria-label="Agree"><select aria-label="Color" onchange="out.textContent=this.value"><option>Red</option><option value="b">Blue</option></select>
    <input type="password" placeholder="Secret" value="never-show"><input type="file" aria-label="File">
    <button onclick="out.textContent='Clicked';this.remove()">Submit</button><p id="out"></p>
    <p hidden>Invisible</p><script>window.fixtureValue=42; document.body.append(document.cookie || 'no-cookie'); document.cookie='profile=shared';</script>`);
});

void app.whenReady().then(async () => {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/`;
  const win = new BrowserWindow({ show: false, focusable: process.env.LXE_BROWSER_FOCUS_TEST === "1", webPreferences: {
    preload: join(root, "preload.cjs"), contextIsolation: true, sandbox: true, webviewTag: true,
  } });
  // The desktop and Feishu callers use different workspace directories.
  assert.notEqual(root, process.cwd());
  const service = new ManualToolsService(() => win, root, async session => session === "remote" ? process.cwd() : root);
  service.register();
  const channel = new AbortController();
  service.browsers.recordDiagnostics(channel.signal);
  registerTeamSkillsGuest(win.webContents, service.browsers);
  await win.loadFile(join(root, "index.html"));
  const js = (code: string) => win.webContents.executeJavaScript(code);
  assert.equal(await js("document.body.dataset.ready"), "ok");
  function session(session_id: string) {
    return async (name: string, args: Record<string, unknown> = {}, signal = new AbortController().signal) => {
      const result = await executeBrowser(service, {
        caller: { session_id, platform: session_id === "local" ? "desktop" : "feishu", turn_id: "t", tool_call_id: "c" },
        signal, name, arguments: args, assertCurrent() { signal.throwIfAborted(); },
      });
      const block = result.content[0]!;
      if (block.type === "text") return JSON.parse(block.text);
      assert.equal(block.type, "image");
      const image = nativeImage.createFromBuffer(Buffer.from(block.data, "base64"));
      const info = result.content[1]!;
      assert.equal(info.type, "text");
      const meta = JSON.parse(info.text);
      assert.equal(meta.imageWidth, image.getSize().width);
      assert.equal(meta.imageHeight, image.getSize().height);
      return Object.assign(image, { meta });
    };
  }
  const local = session("local"), remote = session("remote"), other = session("other");
  const first = await local("navigate", { url });
  const tabId = first.tabId;
  assert.equal(first.state, "ready");
  assert.equal(await js("document.body.dataset.active"), tabId);
  assert.deepEqual((await remote("tabs_context")).tabs, []);
  await assert.rejects(remote("read_page", { tabId }), /No matching/);
  await assert.rejects(remote("get_page_text", { tabId }), /No matching/);
  assert.match((await local("get_page_text", { tabId })).text, /First page/);
  await assert.rejects(remote("tabs_close", { tabId }), /No matching/);
  await local("javascript_tool", { action: "javascript_exec", tabId,
    text: "localStorage.login = 'desktop'; sessionStorage.draft = 'private'; true" });
  const second = await local("tabs_create", { background: true, url });
  assert(!second.selected && !second.visible);
  assert.equal((await local("tabs_context")).tabs.length, 2);
  const hidden = await remote("tabs_create", { url });
  await assert.rejects(local("read_page", { tabId: hidden.tabId }), /No matching/);
  assert.deepEqual((await remote("javascript_tool", { action: "javascript_exec", tabId: hidden.tabId,
    text: "[localStorage.login, sessionStorage.getItem('draft')]" })).result, ["desktop", null]);
  await remote("javascript_tool", { action: "javascript_exec", tabId: hidden.tabId, text: "localStorage.login = 'feishu'" });
  assert.equal((await local("javascript_tool", { action: "javascript_exec", tabId, text: "localStorage.login" })).result, "feishu");
  assert.equal(await js("document.body.dataset.active"), tabId);
  assert(!hidden.visible);
  const background = service.browsers.tabs("remote")[0]!;
  assert.equal(background.view?.getVisible(), false);
  const read = async () => (await remote("read_page")).content as string;
  const find = async (query: string, call = remote) => {
    const result = await call("find", { query });
    const match = /\[(ref_[^\]]+)\]/.exec(result.content);
    assert(match, query + " " + JSON.stringify(result));
    return match[1]!;
  };
  assert.match(await read(), /profile=shared/);
  assert.doesNotMatch(await read(), /never-show|Invisible/);
  assert((await remote("read_page", { max_chars: 100 })).truncated);
  const city = await find("city");
  await assert.rejects(local("read_page", { ref_id: city }), /Stale/);
  await assert.rejects(local("form_input", { ref: city, value: "bad" }), /Stale/);
  await remote("form_input", { ref: city, value: '上海");document.title="BAD' });
  assert.match(await read(), /上海/);
  assert.equal((await remote("tabs_context")).tabs[0].title, "Fixture");
  await remote("form_input", { ref: await find("Agree"), value: true });
  assert.match(await read(), /checkbox checked/);
  await remote("form_input", { ref: await find("Color"), value: "Blue" });
  assert.match(await read(), /\] p b/);
  await assert.rejects(remote("form_input", { ref: await find("Secret"), value: "bad" }), /Unsupported/);
  await assert.rejects(remote("computer", { action: "left_click", ref: await find("File") }), /Unsupported/);
  const button = await find("submit");
  await remote("computer", { action: "left_click", ref: button });
  assert.match(await read(), /Clicked/);
  await assert.rejects(remote("computer", { action: "left_click", ref: button }), /Stale/);
  await remote("computer", { action: "key", ref: city, text: "Enter" });
  assert.match(await read(), /Key Enter/);
  await remote("computer", { action: "scroll", scroll_direction: "down", ref: city });
  assert(await background.contents!.executeJavaScript("scrollY > 0"));
  const image = await remote("computer", { action: "screenshot" });
  assert(image.getSize().width >= 1000, JSON.stringify(image.getSize()));
  const pixels = image.toBitmap();
  assert(pixels[0] > pixels[2], "expected a blue page, not a blank screenshot");
  assert.equal(background.view?.getVisible(), false);
  assert.equal(background.contents?.getBackgroundThrottling(), false);
  await background.contents!.executeJavaScript("document.body.style.background = '#ee4411'");
  const repaint = (await remote("computer", { action: "screenshot" })).toBitmap();
  assert(repaint[2] > repaint[0], "the second capture must include the background repaint");
  // The test window may be completely occluded by other apps on macOS.
  // Keep the Dashboard's animation frames running just for the overlay checks.
  win.webContents.setBackgroundThrottling(false);
  try {
    await checkBrowserOverlays(win, service.browsers.tabs("local")[0]!,
      async () => {
        assert.equal((await local("tabs_context")).tabs[0].paneState, "covered");
        await local("javascript_tool", { tabId, action: "javascript_exec", text: "window.checked = true" });
        await local("form_input", { tabId, ref: await find("City", local), value: "test" });
        await local("form_input", { tabId, ref: await find("City", local), value: "" });
        await local("computer", { action: "left_click", tabId, ref: await find("Probe", local) });
      });
  } finally { win.webContents.setBackgroundThrottling(true); }
  await js("window.dispatchEvent(new Event('collapse'))");
  assert.equal((await local("tabs_select", { tabId })).paneState, "hidden");
  assert.equal((await local("tabs_select", { tabId, handoff: true })).paneState, "displayed");
  await checkLifecycle(win, root, url, server);
  await checkBrowserMask(background.contents!, args => remote("computer", args));
  await checkTyping(background.contents!, remote, find);
  await checkComputer(win, background, find, (args, signal) => remote("computer", args, signal),
    args => local("computer", { tabId, ...args }), await find("City", local));
  await checkUserInput(service, local, remote, tabId, url);
  assert.match((await local("read_page", { tabId })).content, /\] p Pari\b/);
  await checkResize(win, service, local, session("resize"), tabId, url);
  // Unlike a window created with show:false, a tray window has already been on screen.
  assert(win.isVisible());
  win.hide();
  const cold = session("cold");
  const created = await cold("tabs_create", { url });
  await checkHiddenCapture(win, service.browsers,
    signal => cold("computer", { action: "screenshot" }, signal),
    () => local("computer", { action: "screenshot", tabId }),
    () => cold("tabs_close", { tabId: created.tabId }));
  assert.deepEqual((await cold("tabs_context")).tabs, []);
  const draft = await find("Draft");
  await remote("computer", { action: "left_click", ref: draft });
  await remote("computer", { action: "type", text: "后台" });
  assert.match(await background.contents!.executeJavaScript("edit.value"), /后台/);
  assert(!win.isVisible());
  assert.equal(background.view?.getVisible(), false);
  win.showInactive();
  assert.equal(await js("document.body.dataset.active"), tabId);
  await remote("navigate", { url: url + "two" });
  await assert.rejects(remote("computer", { action: "left_click", coordinate: [10, 10] }), /new screenshot/);
  assert.match(await read(), /Second page/);
  await assert.rejects(remote("form_input", { ref: city, value: "bad" }), /Stale/);
  await remote("navigate", { url: "back" });
  assert.match(await read(), /First page/);
  await remote("navigate", { url: "forward" });
  await remote("navigate", { url: "reload" });
  assert.match(await read(), /Second page/);
  await checkJavaScript(background.contents!, local, remote, tabId);
  await local("javascript_tool", { tabId, action: "javascript_exec", text: "console.info('desktop-only')" });
  assert.equal((await local("read_console_messages", { tabId, pattern: "desktop-only" })).total, 1);
  assert.equal((await remote("read_console_messages", { pattern: "desktop-only" })).total, 0);
  const desktopRequests = await local("read_network_requests", { tabId });
  assert(desktopRequests.requests.some((entry: { url: string }) => entry.url === url));
  assert.equal(await js("document.body.dataset.active"), tabId);
  await remote("navigate", { url: url + "two" });
  await other("tabs_create", { url });
  assert.match((await other("read_page")).content, /profile=shared/);
  await checkReading(service.browsers.tabs("other")[0]!.contents!, other, url);
  await checkWait(service.browsers.tabs("other")[0]!.contents!, other, url);
  assert.equal(await js("document.body.dataset.active"), tabId);
  await local("tabs_select", { tabId: second.tabId });
  assert.equal(await js("document.body.dataset.active"), second.tabId);
  const secondContents = service.browsers.tabs("local").find(tab => tab.snapshot.id === second.tabId)!.contents!;
  const started = new Promise(resolve => secondContents.once("page-title-updated", resolve));
  const running = assert.rejects(local("javascript_tool", {
    action: "javascript_exec", text: "document.title='closing'; await new Promise(() => {})", tabId: second.tabId,
  }), /closed|detach|target/i);
  await started;
  await local("tabs_close", { tabId: second.tabId });
  await running;
  assert.equal((await local("tabs_context")).tabs.length, 1);
  service.browsers.create("local", "manual", root);
  await assert.rejects(local("tabs_close", { tabId: "manual" }), /created by the agent/);
  await assert.rejects(local("tabs_create", { url: "file:///tmp/test" }), /HTTP/);
  const blank = await local("tabs_create", { background: true });
  assert.equal(blank.state, "blank");
  await assert.rejects(local("read_page", { tabId: blank.tabId }), /Blank/);
  await assert.rejects(local("get_page_text", { tabId: blank.tabId }), /Blank/);
  await assert.rejects(local("read_console_messages", { tabId: blank.tabId }), /Blank/);
  await assert.rejects(local("javascript_tool", { action: "javascript_exec", text: "1", tabId: blank.tabId }), /Blank/);
  await local("navigate", { tabId: blank.tabId, url });
  const waiting = assert.rejects(local("computer", { action: "wait", tabId: blank.tabId, duration: 5 }), /closed or detached/);
  await local("tabs_close", { tabId: blank.tabId });
  await waiting;
  const unfreeze = service.beginUpdate();
  await assert.rejects(local("tabs_context"), /update/);
  unfreeze();
  const previousRef = await find("City");
  await service.browsers.chooseSize("remote", hidden.tabId, { width: 768, height: 1024 });
  await win.loadFile(join(root, "index.html"));
  assert.equal((await remote("tabs_context")).tabs[0].state, "suspended");
  await assert.rejects(remote("read_page"), /suspended/);
  await assert.rejects(remote("get_page_text"), /suspended/);
  await assert.rejects(remote("javascript_tool", { action: "javascript_exec", text: "1" }), /suspended/);
  await assert.rejects(remote("read_network_requests"), /suspended/);
  await assert.rejects(remote("read_console_messages"), /suspended/);
  await remote("tabs_select", { tabId: hidden.tabId });
  assert.match(await read(), /Second page/);
  const resumed = service.browsers.tabs("remote")[0]!;
  assert.equal(resumed.snapshot.viewport?.source, "user");
  assert.equal(await resumed.contents!.executeJavaScript("innerWidth"), 768);
  await service.browsers.chooseSize("remote", hidden.tabId, null);
  await assert.rejects(remote("form_input", { ref: previousRef, value: "stale" }), /Stale/);
  await js("window.dispatchEvent(new Event('leave-conversations'))");
  const parked = await session("away")("tabs_create", { url });
  assert.match((await session("away")("read_page")).content, /First page/);
  const saved = () => js("JSON.parse(localStorage.getItem('lxe.file-preview.v1.away')).tabs");
  assert.equal((await saved())[0].key, parked.tabId);
  await session("away")("tabs_close", { tabId: parked.tabId });
  assert.equal((await saved()).some((tab: { key: string }) => tab.key === parked.tabId), false);
  const abort = new AbortController();
  const stalled = remote("navigate", { url: url + "stall" }, abort.signal);
  setTimeout(() => abort.abort(), 100);
  await assert.rejects(stalled, /abort/i);
  await other("tabs_select", { tabId: (await other("tabs_context")).tabs[0].tabId });
  const pending = assert.rejects(other("navigate", { url: url + "stall" }), /detached/);
  await assert.rejects(other("read_page"), /in progress/);
  await service.closeSession("other");
  await pending;
  await service.closeSession("remote");
  assert.deepEqual((await remote("tabs_context")).tabs, []);
  await checkNetwork(service.browsers, session("network"), session("network-other"), channel);
  // User sizing remains available with the Browser MCP disabled.
  const offline = service.browsers.tabs("network")[0]!;
  const choose = (size: { width: number; height: number } | null) => service.browsers.chooseSize("network", offline.snapshot.id, size);
  await choose({ width: 768, height: 1024 });
  assert.equal(offline.cdp?.diagnostics, false);
  assert.equal(await offline.contents!.executeJavaScript("innerWidth"), 768);
  await choose(null);
  assert(!offline.contents!.debugger.isAttached());
  await service.stop();
  win.destroy();
  console.log("BROWSER_MCP_OK");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
