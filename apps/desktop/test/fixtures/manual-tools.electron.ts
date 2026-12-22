import { app, BrowserWindow, ipcMain, webContents } from "electron";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { IPC_CHANNELS } from "../../src/ipc-channels";
import { ManualToolsService } from "../../src/main/manual-tools/service";
import { registerTeamSkillsGuest } from "../../src/main/app-shell/team-skills-view";
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
if (process.platform === "win32") app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
const profile = process.argv[4]!;
const restart = process.argv[5] === "restart";
app.setPath("userData", profile);
app.setPath("sessionData", profile);
const wait = async (condition: () => unknown | Promise<unknown>, label: string) => { const deadline = Date.now() + 20000; while (Date.now() < deadline) { if (await condition()) return; await delay(40); } throw new Error(`Timed out: ${label}`); };
void app.whenReady().then(async () => {
  const root = resolve(process.argv[3]!), workspace = join(profile, "工作区 space"); mkdirSync(workspace, { recursive: true }); writeFileSync(join(workspace, "cwd-marker.txt"), "workspace marker");
  const win = new BrowserWindow({ show: true, width: 1200, height: 820, webPreferences: { preload: join(root, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, webviewTag: true } });
  const index = join(profile, "sidebar-browser", "index.json");
  if (!restart) {
    mkdirSync(join(profile, "sidebar-browser"));
    writeFileSync(index, "{invalid", { flag: "wx" });
  }
  const service = new ManualToolsService(() => win, root, async id => id === "missing" ? undefined : id === "other" ? profile : workspace); service.register();
  ipcMain.handle(IPC_CHANNELS.getWorkspaceApplications, () => []);
  registerTeamSkillsGuest(win.webContents, service.browsers);
  const externalRequests: string[] = [];
  win.webContents.setWindowOpenHandler(({ url }) => {
    externalRequests.push(url);
    return { action: "deny" };
  });
  const formRequests: string[] = [];
  const restartPaths: string[] = [];
  const iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="8" fill="red"/></svg>';
  const server = createServer((request, response) => {
    if (restart && request.url !== "/favicon.ico") restartPaths.push(request.url!);
    if (request.url?.startsWith("/print-") || request.url === "/popup") {
      formRequests.push(`${request.method} ${request.url}`);
    }
    if (request.url === "/favicon.ico") { response.writeHead(404).end(); return; }
    if (request.url === "/broken-page") { request.socket.destroy(); return; }
    if (request.url === "/tab-icon.svg") { response.writeHead(302, { Location: "/site-icon.svg" }).end(); return; }
    if (request.url === "/site-icon.svg") { response.writeHead(200, { "Content-Type": "image/svg+xml" }).end(iconSvg); return; }
    const icon = request.url === "/first" || request.url === "/same-icon" ? "/tab-icon.svg"
      : request.url === "/popup" ? `data:image/svg+xml;base64,${Buffer.from(iconSvg).toString("base64")}` : "";
    if (request.url === "/download") { response.setHeader("Content-Disposition", "attachment; filename=test.txt"); response.end("download blocked"); }
    else { response.setHeader("Content-Type", "text/html; charset=utf-8"); response.end(`<title>${request.url}</title>${icon ? `<link rel="icon" href="${icon}">` : ""}<h1>网页测试</h1><input id="entry"><a id="next" href="/second">Next</a><a id="popup" target="_blank" href="/popup">Popup</a><a id="download" href="/download">Download</a>
      <form method="post" action="/print-current"><input name="order" value="123">
        <button id="print-current">Print here</button><button id="print-popup" formaction="/print-popup" formtarget="_blank">Print in new tab</button>
      </form>`); }
  });
  const portFile = join(profile, "fixture-port");
  const port = restart ? Number(readFileSync(portFile, "utf8")) : 0;
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  if (!restart) writeFileSync(portFile, String((server.address() as { port: number }).port));
  const address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const activeTab = () => ["a", "b", "other"].flatMap(id => service.browsers.tabs(id)).find(tab => tab.budgetPage.visible);
  const activeGuest = async () => activeTab()?.contents;
  const hasFavicon = () => js("document.querySelector('.file-tabs [aria-selected=true] img')?.naturalWidth === 32");
  const passed: string[] = [];
  try {
    await win.loadFile(resolve(process.argv[2]!));
    await wait(() => js("!!window.toolsFixture"), "renderer");
    if (restart) {
      const expectSaved = async (sessionId: string, path: string) => {
        await js(`window.toolsFixture.setSession(${JSON.stringify(sessionId)})`);
        await wait(() => js(`document.querySelector('.tool-browser-restore strong')?.textContent === ${JSON.stringify(path)}
          && document.querySelector('.tool-browser-restore span')?.textContent === ${JSON.stringify(address + path)}`), "saved title and URL for " + path);
        assert.equal(await activeGuest(), undefined);
      };
      const expectLoaded = (path: string) => wait(async () => {
        const page = await activeGuest();
        return page?.getURL() === address + path && !page.isLoading();
      }, "loaded " + path);

      await expectSaved("a", "/popup");
      assert.ok(await js("JSON.parse(localStorage.getItem('lxe.file-preview.v1.a')).tabs.find(tab => tab.name === '/popup')?.favicon"), "restored layout contains the saved icon");
      await wait(hasFavicon, "saved favicon before restoring the page");
      await expectSaved("b", "/shared");
      await expectSaved("other", "/other");
      assert.deepEqual(restartPaths, []);
      passed.push("cold launch and session switches show saved titles and URLs without requests or guests");

      await click(".tool-browser-restore button");
      await expectLoaded("/other");
      assert.equal(await (await activeGuest())!.executeJavaScript("localStorage.fixture"), "saved");
      assert.equal((await (await activeGuest())!.session.cookies.get({ name: "remember" })).length, 1);
      await expectSaved("b", "/shared");
      await click("[data-preview-refresh]");
      await expectLoaded("/shared");
      assert.equal(await (await activeGuest())!.executeJavaScript("localStorage.fixture"), "saved");
      assert.equal((await (await activeGuest())!.session.cookies.get({ name: "remember" })).length, 1);
      passed.push("persistent cookies and local storage survive restart across workspaces");
      await expectSaved("a", "/popup");
      win.focus();
      await js("document.querySelector('.browser-toolbar input').select()");
      await win.webContents.insertText("file:///invalid-restore");
      await click(".browser-toolbar button[type=submit]");
      await wait(() => js("document.querySelector('.tool-error')?.textContent.includes('HTTP')"), "invalid navigation can be corrected on the restore screen");
      await js("document.querySelector('.browser-toolbar input').select()");
      await win.webContents.insertText(address + "/replacement");
      await click(".browser-toolbar button[type=submit]");
      await expectLoaded("/replacement");
      assert.deepEqual(restartPaths, ["/other", "/shared", "/replacement"]);
      passed.push("restore, refresh and a corrected address each request only the chosen page once");

      await win.loadFile(resolve(process.argv[2]!));
      await expectLoaded("/replacement");
      assert.equal(await js("document.querySelector('.tool-browser-restore') === null"), true);
      passed.push("reloading the dashboard in the same process reattaches the existing tab");

      const changeMode = async (confirm: boolean) => {
        await click('.browser-toolbar [aria-label="浏览器数据"]');
        await wait(() => js("document.querySelector('.browser-storage-menu [aria-checked=true]')?.textContent.includes('所有对话共享')"), "default mode");
        assert.equal(await js("document.querySelectorAll('.browser-storage-menu [role=menuitem]').length"), 1);
        assert.equal(await js("document.querySelector('.browser-storage-menu [role=menuitem]').textContent"), "清除全部侧栏浏览数据");
        assert.equal(await js("getComputedStyle(document.querySelector('.browser-storage-menu [role=menuitem] .ui-menu-item-text')).whiteSpace"), "normal");
        await js("document.querySelectorAll('.browser-storage-menu [role=menuitemradio]')[1].click()");
        await wait(() => js("document.querySelector('dialog[open]')?.textContent.includes('按对话隔离')"), "confirm scope");
        await click(`dialog[open] footer button:${confirm ? "last" : "first"}-child`);
        await wait(() => js("!document.querySelector('dialog[open]')"), "storage confirmation closed");
      };
      await changeMode(false);
      assert.equal(await (await activeGuest())!.executeJavaScript("localStorage.fixture"), "saved");
      await changeMode(true);
      await wait(() => js("!!document.querySelector('.tool-browser-restore button')"), "manual restore after storage switch");
      assert.equal(service.browsers.storage.mode, "session");
      assert.equal(await activeGuest(), undefined);
      assert.equal(service.browsers.tabs("other").length, 0);
      await click(".tool-browser-restore button");
      await expectLoaded("/replacement");
      assert.equal(await (await activeGuest())!.executeJavaScript("localStorage.fixture"), undefined);
      passed.push("toolbar confirmation, cancellation and explicit restore with a fresh browser");

      win.destroy(); await service.stop(); server.close();
      console.log("LXE_MANUAL_RESULT=" + JSON.stringify({ passed }));
      app.exit(0);
      return;
    }
    await click('[aria-label="工具侧栏"]'); await wait(() => js("!!document.querySelector('.tools-start')"), "Start"); passed.push("Start on first open");
    await delay(400);
    writeFileSync(join(profile, "start.png"), (await win.webContents.capturePage()).toPNG());
    await js("document.documentElement.dataset.theme='dark'"); await delay(100);
    writeFileSync(join(profile, "start-dark.png"), (await win.webContents.capturePage()).toPNG());
    await js("document.documentElement.dataset.theme='light'");
    await click('.tools-start-card:nth-child(1) button'); await wait(() => js("document.body.innerText.includes('notes.txt')"), "files"); passed.push("direct workspace file entry");
    await click('[aria-label="新标签页"]'); await click('.tools-start-card:nth-child(2) button');
    await wait(() => js("!!document.querySelector('.xterm-helper-textarea')"), "terminal mount");
    const terminalId = await js("JSON.parse(localStorage.getItem('lxe.file-preview.v1.a')).active");
    await wait(() => service.terminals.get("a", terminalId)?.shell, "PTY ready");
    const terminal = () => service.terminals.get("a", terminalId)!;
    const command = process.platform === "win32" ? "Write-Output ('LXE_' + 'READY'); Write-Output ('CWD_' + (Test-Path cwd-marker.txt))\r" : "printf '%s%s\\n' 'LXE_' 'READY'; pwd\r";
    await service.call({ operation: "terminal.write", input: { sessionId: "a", id: terminalId, data: command } });
    await wait(() => terminal().output.includes("LXE_READY") && (process.platform === "win32" ? terminal().output.includes("CWD_True") : terminal().output.includes(workspace)), "executed shell command and Unicode cwd").catch(error => { console.error(JSON.stringify(terminal())); throw error; }); passed.push("real PTY and workspace cwd");
    await wait(() => js("document.querySelector('.xterm-screen')?.innerText.includes('LXE_READY')"), "terminal output rendered");
    await js("window.originalTerminalScreen=document.querySelector('.xterm-screen')");
    for (const [theme, background, foreground] of [["dark", "rgb(21, 21, 21)", "rgb(245, 244, 237)"], ["light", "rgb(252, 252, 251)", "rgb(11, 11, 11)"]]) {
      await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      await wait(() => js(`getComputedStyle(document.querySelector('.xterm-scrollable-element')).backgroundColor===${JSON.stringify(background)} && getComputedStyle(document.querySelector('.xterm-rows')).color===${JSON.stringify(foreground)}`), `terminal ${theme} theme`);
      assert.ok(await js("document.querySelector('.xterm-screen')===window.originalTerminalScreen && window.originalTerminalScreen.innerText.includes('LXE_READY')"), "theme switch preserves the terminal renderer and output");
      assert.equal(terminal().exited, false);
      writeFileSync(join(profile, `terminal-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    passed.push("terminal theme changes preserve renderer and output");
    await js("document.querySelector('.xterm-helper-textarea').focus()");
    const unicodeCommand = process.platform === "win32" ? "Write-Output ('中文' + '输入')" : "printf '%s%s\\n' '中文' '输入'";
    for (const char of unicodeCommand) win.webContents.sendInputEvent({ type: "char", keyCode: char });
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    await wait(() => terminal().output.includes("中文输入"), "Unicode input through xterm").catch(error => { console.error(JSON.stringify(terminal())); throw error; }); passed.push("Unicode terminal input");
    await js("window.toolsFixture.setSession('b')"); await delay(150); assert(terminal().exited === false);
    await js("window.toolsFixture.setSession('a')"); await wait(() => js("document.querySelector('.xterm-screen')?.innerText.includes('LXE_READY')"), "terminal reconnect"); passed.push("terminal survives session switching");
    await win.webContents.reload(); await wait(() => js("document.querySelector('.xterm-screen')?.innerText.includes('LXE_READY')"), "terminal after reload"); passed.push("renderer reload reattaches without spawning");
    await service.call({ operation: "terminal.resize", input: { sessionId: "a", id: terminalId, cols: 100, rows: 30 } });
    await service.call({ operation: "terminal.write", input: { sessionId: "a", id: terminalId, data: process.platform === "win32" ? "Start-Sleep -Seconds 60\r" : "sleep 60\r" } }); await delay(300);
    await service.call({ operation: "terminal.write", input: { sessionId: "a", id: terminalId, data: "\x03" } });
    await delay(600);
    await service.call({ operation: "terminal.write", input: { sessionId: "a", id: terminalId, data: process.platform === "win32" ? "Write-Output ('CTRL_' + 'OK')\r" : "printf '%s%s\\n' 'CTRL_' 'OK'\r" } });
    await wait(() => terminal().output.includes("CTRL_OK"), "Ctrl+C").catch(error => { console.error(JSON.stringify(terminal())); throw error; }); passed.push("resize and Ctrl+C");
    await click('[aria-label="新标签页"]'); await click('.tools-start-card:nth-child(3) button');
    await wait(() => js("document.querySelector('.tool-error')?.textContent.includes('index.json')"), "index error on blank tab");
    assert.equal(await js("document.querySelector('.browser-toolbar input').disabled"), false);
    const dataMenu = '.browser-toolbar [aria-label="浏览器数据"]';
    await click(dataMenu);
    await wait(() => js("document.querySelector('.browser-storage-menu .ui-notice[role=alert]')?.textContent.includes('index.json')"), "storage error notice");
    await click(dataMenu);
    await wait(() => js("!document.querySelector('.browser-storage-menu')"), "dismiss storage error");
    assert.equal(readFileSync(index, "utf8"), "{invalid");
    unlinkSync(index);
    await click(dataMenu);
    await wait(() => js("!!document.querySelector('.browser-storage-menu [aria-checked=true]')"), "reopen after index repair");
    await click(dataMenu);
    const externalButton = '[aria-label="用系统浏览器打开"]';
    assert.equal(await js(`document.querySelector(${JSON.stringify(externalButton)}).disabled`), true);
    const browserId = await js("JSON.parse(localStorage.getItem('lxe.file-preview.v1.a')).active");
    await js("document.querySelector('.browser-toolbar input').focus()");
    await win.webContents.insertText(address + "/first");
    await click(".browser-toolbar button[type=submit]");
    await wait(async () => Boolean(await activeGuest()), "retry in the same blank tab");
    passed.push("index failure keeps data intact and allows menu and address-bar retry");
    await wait(() => service.browsers.get("a", browserId)?.title === "/first" && !service.browsers.get("a", browserId)?.loading, "browser load");
    const wc = (await activeGuest())!;
    await wait(hasFavicon, "site SVG displayed as the browser tab icon");
    await wc.loadURL(address + "/same-icon");
    await wait(hasFavicon, "two successive documents using the same favicon");
    await assert.rejects(wc.loadURL(address + "/broken-page"));
    await wait(() => js("!!document.querySelector('.file-tabs [aria-selected=true] .lucide-globe')"), "failed navigation clears the previous site's icon");
    await wc.loadURL(address + "/first");
    await wait(hasFavicon, "first page icon before navigating away");
    assert.equal(await wc.executeJavaScript("typeof window.lxe + ':' + typeof require"), "undefined:undefined"); passed.push("browser isolation");
    await wc.executeJavaScript("document.cookie='test_cookie=yes';document.cookie='remember=yes; Max-Age=3600';localStorage.fixture='saved';document.querySelector('#next').click()");
    await wait(() => wc.getURL() === address + "/second" && !wc.isLoading(), "second page committed");
    const backButton = '.browser-toolbar [aria-label="后退"]';
    const forwardButton = '.browser-toolbar [aria-label="前进"]';
    await wait(() => js(`!document.querySelector(${JSON.stringify(backButton)}).disabled`), "history available");
    await wait(() => js("!!document.querySelector('.file-tabs [aria-selected=true] .lucide-globe')"), "page without an icon returns to the globe");
    await click(backButton);
    await wait(() => wc.getURL() === address + "/first" && !wc.isLoading(), "back");
    await click(forwardButton);
    await wait(() => wc.getURL() === address + "/second" && !wc.isLoading(), "forward");
    await click(backButton);
    await wait(() => wc.getURL() === address + "/first" && !wc.isLoading(), "back to editable page");
    passed.push("browser navigation and history");
    const newBrowser = async (sessionId: string, path: string) => {
      await js("window.toolsFixture.setSession(" + JSON.stringify(sessionId) + ")");
      await click('[aria-label="工具侧栏"]');
      await click('.tools-start-card:nth-child(3) button');
      const id = await js("JSON.parse(localStorage.getItem(" + JSON.stringify("lxe.file-preview.v1." + sessionId) + ")).active");
      await wait(async () => Boolean(await activeGuest()), "new workspace guest");
      await service.call({ operation: "browser.navigate", input: { sessionId, id, url: address + path } });
      await wait(() => service.browsers.get(sessionId, id)?.title === path, "workspace page loaded");
      return (await activeGuest())!;
    };
    await wc.executeJavaScript("document.querySelector('#entry').value='unfinished draft'");
    const shared = await newBrowser("b", "/shared"), other = await newBrowser("other", "/other");
    assert((await shared.session.cookies.get({ name: "test_cookie" })).length === 1);
    assert.equal(other.session, shared.session);
    assert.notEqual(other.id, shared.id);
    assert.equal(shared.session.isPersistent(), true); passed.push("different workspaces share the profile with independent tabs");
    await js("window.toolsFixture.setSession('a')");
    await wait(async () => (await activeGuest())?.id === wc.id, "switch back to the same live page");
    assert.equal(await wc.executeJavaScript("document.querySelector('#entry').value"), "unfinished draft");
    const view = activeTab()!.view!;
    await wait(() => view.getVisible() && view.getBounds().x >= 0, "active native view");
    await js(`document.querySelector('nav [aria-haspopup="menu"]').style.float = "left";
      window.toolsFixture.setMenu(true)`);
    await wait(() => activeTab()?.display === "menu", "menu outside the browser");
    assert(view.getVisible());
    await wc.executeJavaScript("window.presses=0; document.addEventListener('click', () => presses++); void 0");
    for (const type of ["mouseDown", "mouseUp"] as const) {
      wc.sendInputEvent({ type, x: 20, y: 20, button: "left", clickCount: 1 });
    }
    await wait(() => js(`document.querySelector('nav [aria-haspopup="menu"]').getAttribute("aria-expanded") === "false"`), "menu dismissed by guest");
    assert.equal(await wc.executeJavaScript("presses"), 1);
    await js(`document.querySelector('nav [aria-haspopup="menu"]').style.float = "right"`);
    passed.push("guest click dismisses a non-overlapping Dashboard menu exactly once");
    for (const layer of ["Modal", "Menu"]) {
      await js("window.toolsFixture.set" + layer + "(true)");
      await wait(() => !view.getVisible(), "native view covered by " + layer);
      await wait(() => js("document.querySelector('.tool-browser-page').style.backgroundImage.startsWith('url(')"), "static background for " + layer);
      assert.equal((await activeGuest())?.id, wc.id);
      await js("window.toolsFixture.set" + layer + "(false)");
      await wait(() => view.getVisible(), "native view restored after " + layer);
      await wait(() => js("document.querySelector('.tool-browser-page').style.backgroundImage === ''"), "clear frame after " + layer);
    }
    const [x, y] = await js("(() => { const r = document.querySelector('.file-preview-resizer').getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] })()");
    win.focus();
    win.webContents.focus();
    const start = view.getBounds();
    win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    for (const delta of [-20, -40, -60, -30, 0, 20, 40]) {
      win.webContents.sendInputEvent({ type: "mouseMove", x: x + delta, y, button: "left", modifiers: ["leftButtonDown"] });
      await delay(30);
    }
    win.webContents.sendInputEvent({ type: "mouseUp", x: x + 40, y, button: "left", clickCount: 1 });
    await wait(() => view.getBounds().width === start.width - 40 && view.getBounds().x === start.x + 40, "drag across the native view");
    win.setSize(1000, 700); win.webContents.setZoomFactor(1.25);
    await wait(async () => {
      const [x, y, right, bottom] = await js("(() => { const r = document.querySelector('.tool-browser-page').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(n => Math.round(n * 1.25)); })()");
      const bounds = view.getBounds();
      return x === bounds.x && y === bounds.y && right === x + bounds.width && bottom === y + bounds.height;
    }, "native view layout after resize and zoom");
    assert.equal(await wc.executeJavaScript("document.querySelector('#entry').value"), "unfinished draft");
    passed.push("live page survives switching, dialog, menu, drag, resize and zoom");
    await wc.executeJavaScript("document.querySelector('#download').click()"); await wait(() => service.browsers.get("a", browserId)?.warning?.includes("Downloads are disabled"), "download denied"); passed.push("downloads blocked");
    await assert.rejects(service.call({ operation: "browser.navigate", input: { sessionId: "a", id: browserId, url: "file:///etc/passwd" } }), /HTTP/);
    await assert.rejects(service.call({ operation: "terminal.write", input: { sessionId: "b", id: terminalId, data: "no" } }), /another session/); passed.push("ownership and URL checks");
    const tabCount = () => js("document.querySelectorAll('.file-tabs [role=tab]').length");
    const beforePopup = await tabCount();
    await wc.executeJavaScript("document.querySelector('#print-current').click()", true);
    await wait(() => wc.getURL() === address + "/print-current" && !wc.isLoading(), "POST opens in the current tab");
    await wc.executeJavaScript("document.querySelector('#print-popup').click()", true);
    await wc.executeJavaScript("document.querySelector('#popup').click()", true);
    await wait(() => webContents.getAllWebContents().some(w => w.getURL().endsWith("/popup")), "popup becomes sidebar tab"); passed.push("popup opens in sidebar");
    await wait(async () => { const page = await activeGuest(); return page?.getURL().endsWith("/popup") && !page.isLoading(); }, "popup visible and loaded");
    assert.deepEqual(formRequests, ["POST /print-current", "GET /popup"]);
    assert.equal(await tabCount(), beforePopup + 1, "only the ordinary link creates a tab");
    assert.equal(wc.getURL(), address + "/print-current", "the rejected popup leaves its source page in place");
    passed.push("new-window POST is ignored and same-tab POST still submits");

    await wait(hasFavicon, "popup uses its inline favicon");
    const popup = (await activeGuest())!;
    const modifiers: Electron.KeyboardInputEvent["modifiers"] = [process.platform === "darwin" ? "meta" : "control"];
    const refresh = (target: Electron.WebContents) => {
      target.sendInputEvent({ type: "keyDown", keyCode: "R", modifiers });
      target.sendInputEvent({ type: "keyUp", keyCode: "R", modifiers });
    };
    win.focus();
    win.webContents.focus();
    await wait(() => js(`document.querySelector('.browser-toolbar input').value === ${JSON.stringify(new URL(address).host)}`), "address shows the committed host");
    await js("document.querySelector('.browser-toolbar input').focus()");
    await wait(() => js(`document.querySelector('.browser-toolbar input').value === ${JSON.stringify(address + "/popup")}`), "focused address shows the complete URL");
    await js("window.refreshTestMarker = true");
    await wc.executeJavaScript("window.refreshTestMarker = true");
    win.webContents.focus();
    // Production reserves menu shortcuts while the sidebar owns focus.
    win.webContents.setIgnoreMenuShortcuts(true);
    await js("document.querySelector('.browser-toolbar input').setSelectionRange(5, 5)");
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "A", modifiers });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "A", modifiers });
    await wait(() => js("(() => { const field = document.querySelector('.browser-toolbar input'); return field.selectionStart === 0 && field.selectionEnd === field.value.length; })()"), "select-all covers the entire editable URL");
    await win.webContents.insertText(address + "/unsubmitted");
    await wait(() => js(`document.querySelector('.browser-toolbar input').value === ${JSON.stringify(address + "/unsubmitted")}`), "typing replaces the selected URL");
    await click(externalButton);
    await wait(() => externalRequests.length > 0, "toolbar opens the system-browser route");
    assert.deepEqual(externalRequests, [address + "/popup"]);
    assert.equal(await tabCount(), beforePopup + 1);
    passed.push("open externally uses the current page URL even with an unsubmitted address");

    await js("document.querySelector('.browser-toolbar input').focus()");
    refresh(win.webContents);
    await wait(() => formRequests.length >= 3 && !popup.isLoading(), "refresh from address bar");
    popup.focus();
    await popup.executeJavaScript("document.querySelector('#entry').focus()");
    refresh(popup);
    await wait(() => formRequests.length >= 4 && !popup.isLoading(), "refresh from focused webpage");
    assert.deepEqual(formRequests, ["POST /print-current", "GET /popup", "GET /popup", "GET /popup"]);
    assert.equal(await js("window.refreshTestMarker"), true, "dashboard stayed loaded");
    assert.equal(await wc.executeJavaScript("window.refreshTestMarker"), true, "background tab stayed loaded");
    assert.equal((await activeGuest())?.id, popup.id);
    passed.push("address bar and guest shortcuts each reload only the current page");
    await delay(500);
    await service.call({ operation: "terminal.write", input: { sessionId: "a", id: terminalId, data: process.platform === "win32"
      ? "$p = Start-Process -FilePath $env:ComSpec -ArgumentList '/c ping -n 60 127.0.0.1 >nul' -WindowStyle Hidden -PassThru; Set-Content -Path child.pid -Value $p.Id\r"
      : "sleep 60 & echo $! > child.pid\r" } });
    await wait(() => existsSync(join(workspace, "child.pid")), "background child");
    const childPid = Number(readFileSync(join(workspace, "child.pid"), "utf8").replace(/[^0-9]/g, ""));
    assert(childPid > 0);
    await wait(hasFavicon, "favicon after repeated page reloads");
    assert.ok(await js("JSON.parse(localStorage.getItem('lxe.file-preview.v1.a')).tabs.find(tab => tab.name === '/popup')?.favicon"), "layout saved the current icon");
    writeFileSync(join(profile, "tools.png"), (await win.webContents.capturePage()).toPNG());
    await service.closeSession("a"); assert.equal(service.terminals.get("a", terminalId), null); assert.equal(service.browsers.get("a", browserId), null); passed.push("session cleanup");
    await wait(() => { try { process.kill(childPid, 0); return false; } catch { return true; } }, "child process cleanup"); passed.push("child process cleanup");
    win.webContents.session.flushStorageData();
    win.destroy(); await service.stop(); server.close();
    console.log("LXE_MANUAL_RESULT=" + JSON.stringify({ passed, screenshot: join(profile, "tools.png") }));
    app.exit(0);
  } catch (error) {
    console.error(error); console.error(JSON.stringify({ passed, profile }));
    console.error(await js("JSON.stringify({visible:document.visibilityState,screen:document.querySelector('.xterm-screen')?.textContent,error:document.querySelector('.tool-error')?.textContent})").catch(String));
    win.destroy(); try { await service.stop(); } catch (cleanup) { console.error(cleanup); } server.close(); app.exit(1);
  }
});
