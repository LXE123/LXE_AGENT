// Local Electron renderer only; this never connects to a store browser.
const { app, BrowserWindow, clipboard, session } = require("electron");
const assert = require("node:assert/strict");
const { on } = require("node:events");
const observeMotion = require("./observe-motion.cjs");
const { checkBorderlessLayer } = require("./borderless-layers.cjs");
// Caption focus ownership, restoration and chart tooltips need native focus.
const nativeFocusSuites = require("./native-focus-suites.json");
const [mode, profile, url] = process.argv.slice(2);
// DOM/input regression tests must also run in remote Windows sessions without a GPU.
app.disableHardwareAcceleration();
if (mode === "style-snapshot") app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.setPath("userData", profile);
if (mode === "--worker") app.on("window-all-closed", () => {}); // Wait for the next request.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runSuite({ suite, profile, url, partition, nativeFocus = false, catalog = false }) {
  const passed = [], errors = [];
  let win;
  const js = code => win.webContents.executeJavaScript(code);
  const settle = () => js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))))");
  const state = () => js("window.behavior?.state() ?? {}");
  const waitFor = async (code, label) => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (await js(code)) return;
      await delay(25);
    }
    throw new Error(`Timed out: ${label}\n${JSON.stringify({...(await state()),sessions:undefined})}\n${await js("document.body.innerText.slice(0, 3000)")}`);
  };
  const load = async (query = "") => {
    await win.loadURL(url + query);
    if (nativeFocus) { win.show(); win.focus(); win.webContents.focus(); await waitFor('document.hasFocus()', 'native test window focused'); }
    await waitFor("Boolean(window.behavior)", "fixture loaded");
    await settle();
  };
  const focus = async selector => {
    win.webContents.focus();
    await waitFor(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return false;
      element.focus();
      return true;
    })()`, `focus target: ${selector}`);
  };
  const click = async (selector, { waitForScroll = true } = {}) => {
    await focus(selector);
    // Focus may scroll an offscreen sidebar row; finish that scroll before opening its menu.
    if (waitForScroll) await settle();
    await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await settle();
  };
  const resizeContent = async (width, height) => {
    win.setContentSize(width, height);
    await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, `viewport resized to ${width}x${height}`);
    await settle();
  };
  // Only the panel and its toggle affect these checks. Child content can animate indefinitely.
  const waitForSidebar = mode => {
    const visible = mode !== "collapsed";
    return waitFor(`(() => {
      const panel = document.querySelector('.app-sidebar.is-${mode}:not([hidden])');
      const toggle = document.querySelector('.sidebar-toggle-button');
      return panel?.inert === ${!visible}
        && toggle?.getAttribute('aria-expanded') === '${visible}'
        && panel.checkVisibility({ visibilityProperty: true, opacityProperty: true }) === ${visible}
        && !panel.getAnimations().length && !toggle.getAnimations().length;
    })()`, `sidebar settled in ${mode} mode`);
  };
  const realClick = async (selector, label) => {
    const point = await js(`(() => {
      const target = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(el => ${label === undefined ? "true" : "el.textContent.trim() === " + JSON.stringify(label)});
      if (!target) throw Error("Missing click target: " + ${JSON.stringify(label ?? selector)});
      target.scrollIntoView({block: "nearest", inline: "nearest", behavior: "instant"});
      const r = target.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
      if (!target.contains(document.elementFromPoint(x, y))) throw Error("Obscured click target: " + target.outerHTML);
      return {x, y};
    })()`);
    win.webContents.sendInputEvent({ type: "mouseMove", ...point });
    for (const type of ["mouseDown", "mouseUp"]) win.webContents.sendInputEvent({ type, button: "left", clickCount: 1, ...point });
    await settle();
  };
  const key = async (keyCode, modifiers = []) => {
    win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if (keyCode === "Enter") win.webContents.sendInputEvent({ type: "char", keyCode: "\r", modifiers });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    await settle();
  };
  const type = async text => {
    await focus(".reference-editor"); await win.webContents.insertText(text); await settle();
    assert.equal(await js("(sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session) || '')"), text, "native input reached the controlled textarea");
  };
  const step = async (name, run) => {
    // A worker killed at the suite deadline cannot return its completed steps.
    if (mode === "--worker") console.log("Running scenario:", name);
    try { await run(); assert.deepEqual(errors, [], "renderer console/network errors"); passed.push(name); }
    catch (error) { console.error("Failed scenario:", name); throw error; }
  };
  const crash = Promise.withResolvers();
  try {
    // macOS otherwise shrinks shown windows to small CI displays, moving layout under test.
    win = new BrowserWindow({ width: 1200, height: 900, show: nativeFocus, alwaysOnTop: nativeFocus, enableLargerThanScreen: true,
      webPreferences: { partition, ...(catalog ? { webviewTag: true, preload: require.resolve("./catalog-preload.cjs") } : {}), offscreen: !nativeFocus, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    if (catalog) {
      require(require("node:path").join(profile, "team-skills-view.cjs")).registerTeamSkillsGuest(win.webContents);
      const catalogSession = session.fromPartition("persist:lxe-workbench-team-skills");
      catalogSession.protocol.handle("https", () => new Response(
        '<body style="background:#24689c"><input aria-label="Filter"></body>', { headers: { "Content-Type": "text/html" } }));
    }
    // Do not permit accidental external requests from fixtures or production UI.
    win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      const local = details.url.startsWith(new URL(url).origin + "/") || /^(data:|blob:)/.test(details.url);
      if (!local) errors.push(`Unexpected network request: ${details.url}`);
      callback({ cancel: !local });
    });
    win.webContents.on("console-message", event => {
      if (event.level === "error") errors.push(event.message);
    });
    win.webContents.on("render-process-gone", (_event, details) => {
      crash.reject(new Error("Renderer exited: " + JSON.stringify(details)));
    });
    await Promise.race([runScenarios(), crash.promise]);
    return { suite, ok: true, passed };
  } catch (error) {
    const snapshot = win && !win.isDestroyed() && !win.webContents.isCrashed()
      ? await Promise.race([state(), crash.promise]).then(value => ({ ...value, sessions: undefined })).catch(String) : {};
    return { suite, ok: false, error: error.stack || String(error), passed, errors, state: snapshot };
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
  }

  async function runScenarios() {
    // Only mount the default fixture for suites that use it. Most suites navigate directly to their own URL.
    if (suite === "style-snapshot") {
      await require("./style-snapshot.cjs")({ win, js, step, load, waitFor, click, settle });
    } else if (suite === "settings-shell") {
      await require("../desktop/settings-shell.cjs")({ win, js, step, load, waitFor, click, focus, key });
    } else if (suite === "app-frame") {
      await require("./app-frame.cjs")({win,js,step,load,waitFor,click,settle,resizeContent,waitForSidebar});
    } else if (suite === "conversation-showcase") {
      await require("./conversation-showcase.cjs")({win,js,step,load,waitFor,click,realClick,key,focus,settle});
    } else if (suite === "workspace-deletion") {
      await require("./workspace-deletion.cjs")({win,js,step,load,waitFor,click,key,focus,settle,state});
    } else if (suite === "session-fork") {
      await require("./session-fork.cjs")({win,js,step,load,waitFor,click,key,settle,state});
    } else if (suite === "session-titles") {
      await require("./session-titles.cjs")({win,js,step,load,waitFor,click,key,focus,settle,state});
    } else if (suite === "streaming-markdown") {
      await load();
      await require("./streaming-markdown.cjs")({win, js, step, settle, waitFor});
    } else if (suite === "markdown") {
      await load();
      await require("./markdown.cjs")({win, js, step, settle, waitFor, focus, key});
    } else if (suite === "conversation-content" || suite === "conversation-window") {
      await require("./conversation-contracts.cjs")({suite, win, url, js, step, load, waitFor, click, realClick, key, focus, settle, state});
    } else if (suite === "needs-input") {
      await load();
      await require("./needs-input.cjs")({ win, js, step, load, waitFor, click, focus, key, settle });
    } else if (suite === "navigation-rail") {
      await require("./navigation-rail.cjs")({win, js, step, load, waitFor, click, key, focus, settle, waitForSidebar});
    } else if (suite === "team-catalog") {
      await require("./team-catalog.cjs")({ win, js, step, load, waitFor, click, focus, settle });
    } else if (suite === "dashboard-pages") {
      await require("./dashboard-pages.cjs")({win, js, step, load, waitFor, click, realClick, key, focus, settle, state});
    } else if (suite === "overview-pages") {
      await require("./overview-pages.cjs")({win, js, step, load, waitFor, click, key, focus, settle, state});
    } else if (suite === "start-page") {
      await require("./start-page.cjs")({win, js, step, load, waitFor, click, key, focus, settle, state});
    } else if (suite === "workbench-details") {
      // These controls use DOM activation, not a menu anchored to a scrolling row.
      // Keep focus and the post-click render, but don't wait two extra frames per control.
      const activate = selector => click(selector, { waitForScroll: false });
      await require("./workbench-details.cjs")({win, js, step, load, waitFor, click: activate, key, focus, settle, state});
    } else if (suite === "session-workspace") {
      await require("./session-workspace.cjs")({js, step, settle, load, state, waitFor});
    } else if (suite === "app-actions" || suite === "conversation-events") {
      await load();
      await require("./app-actions.cjs")({suite, js, step, settle, click, type, focus, key, state, waitFor});
    } else if (suite === "updates") {
      await load();
      await js("behavior.mountUpdates()");
      await step("checking discovers an update without downloading", async () => {
        await waitFor("Boolean(document.querySelector('.lxe-update-manual-button'))", "update control");
        await click(".lxe-update-manual-button");
        assert.deepEqual((await state()).calls.map(c=>c.operation), ["update.check"]);
        assert.equal(await js("document.querySelector('.lxe-update-manual-button').innerText"), "Download update");
        assert.equal(await js("document.querySelectorAll('dialog:modal').length"), 0);
      });
      await step("download binds the shown release and suppresses duplicate clicks", async () => {
        await click(".lxe-update-manual-button");
        await js("document.querySelector('.lxe-update-primary').click(); document.querySelector('.lxe-update-primary')?.click()");
        await settle();
        const downloads=(await state()).calls.filter(c=>c.operation==="update.download");
        assert.equal(downloads.length,1); assert.equal(downloads[0].input.build_id,"renderer-build");
        assert.equal(downloads[0].input.version,"0.2.0");
        await js("behavior.releaseUpdateDownload()"); await settle();
        assert.equal((await state()).calls.filter(c=>c.operation==="update.install").length,0);
        assert.equal(await js("document.querySelector('.lxe-update-primary').innerText"),"Restart and update");
      });
      await step("later preserves the download and installation is explicit", async () => {
        await click(".lxe-update-actions button:first-child");
        assert.equal(await js("document.querySelectorAll('dialog:modal').length"),0);
        await click(".lxe-update-manual-button"); await click(".lxe-update-primary");
        const installs=(await state()).calls.filter(c=>c.operation==="update.install");
        assert.equal(installs.length,1); assert.equal(installs[0].input.build_id,"renderer-build");
      });
      await step("installation error retries installation and supports a fresh check", async () => {
        await js("behavior.updateError('install')");
        await waitFor("document.querySelector('[role=alert]')?.innerText.includes('EACCES')","actual error");
        await click(".lxe-update-primary");
        assert.equal((await state()).calls.filter(c=>c.operation==="update.install").length,2);
        await js("behavior.updateError('download')");
        await waitFor("Boolean(document.querySelector('[role=alert]'))","download error");
        await click(".lxe-update-actions button:nth-child(2)");
        assert.equal((await state()).calls.filter(c=>c.operation==="update.check").length,2);
      });
    } else if (suite === "permissions") {
      await load("?clock=requests");
      await js("behavior.mountPermissions()");
      const mode = () => js("document.querySelector('.permission-picker > button').innerText");
      const reads = async () => (await state()).calls.filter(call => call.operation === "sessions.detail");
      const choose = async value => {
        await realClick(".permission-picker > button");
        await realClick(".permission-menu:popover-open .ui-menu-item-text", value);
      };
      await step("the picker shares the session read and ignores timer ticks and other sessions", async () => {
        await waitFor("behavior.state().calls.some(c => c.operation === 'sessions.detail')", "initial history request");
        await settle();
        assert.equal((await reads()).length, 1);
        assert.ok((await reads())[0].input.message_limit > 1, "use the normal history page");
        assert.ok(await js("behavior.clock.advance(5000)") > 0, "approval recovery timer fired");
        await js("behavior.remotePermission('read-only', 'permissions-b')");
        await settle();
        assert.equal((await reads()).length, 1);
        assert.match(await mode(), /Workspace Write/);
      });
      await step("running session switches from workspace write to read only", async () => {
        await waitFor("document.querySelector('.permission-picker > button')?.innerText.includes('Workspace Write')", "initial server mode");
        assert.equal(await js("document.querySelector('.permission-picker > button').disabled"), false);
        await choose("Read Only");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Read Only')", "read only saved");
        assert.equal((await reads()).length, 1, "the save response updates the current session immediately");
        assert.equal((await state()).stops, 0);
      });
      await step("a failed background read preserves the confirmed mode and leaves the editor clear", async () => {
        await js("behavior.failDetail(true); behavior.remotePermission('workspace-write')");
        await settle();
        assert.equal((await reads()).length, 2);
        assert.match(await mode(), /Read Only/);
        assert.equal(await js("document.querySelector('.permission-error')"), null);
        assert.doesNotMatch(await js("document.querySelector('.conversation-composer').innerText"), /dashboard_call/);
        await js("behavior.failDetail(false); behavior.remotePermission('workspace-write')");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Workspace Write')", "next notification recovers");
        await js("behavior.remotePermission('read-only')");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Read Only')", "restored mode");
      });
      await step("full access requires confirmation; cancel preserves mode", async () => {
        await choose("Full access");
        await waitFor("Boolean(document.querySelector('dialog:modal.permission-confirm-dialog h2'))", "confirmation shown");
        await key("Escape");
        await waitFor("!document.querySelector('dialog:modal.permission-confirm-dialog')", "Escape closes confirmation");
        assert.ok(await js("document.activeElement.matches('.permission-picker > button')"));
        await choose("Full access");
        await click(".session-delete-dialog footer button:first-child");
        assert.match(await mode(), /Read Only/);
        await js("behavior.permissionFailure(true)");
        await choose("Full access");
        await click(".session-delete-dialog footer button:last-child");
        await waitFor("document.querySelector('dialog:modal.permission-confirm-dialog')?.innerText.includes('fixture permission save failed')", "full access failure stays in the dialog");
        await key("Escape");
        await waitFor("!document.querySelector('dialog:modal.permission-confirm-dialog')", "failed confirmation dismissed");
        assert.equal(await js("document.querySelector('.permission-error')"), null);
        assert.match(await mode(), /Read Only/);
        await js("behavior.permissionFailure(false)");
        await choose("Full access");
        await click(".session-delete-dialog footer button:last-child");
        await waitFor("!document.querySelector('dialog:modal.permission-confirm-dialog h2') && document.querySelector('.permission-picker > button').innerText.includes('Full access')", "full saved");
      });
      await step("approval takeover hides the toolbar and restores drafts after separate decisions", async () => {
        await type("Keep this draft");
        await js("behavior.chooseFile('draft.txt')"); await click('[aria-label="Add files"]');
        await js("behavior.permissionApprovals()");
        await waitFor("document.querySelector('[data-testid=permission-approval]')?.innerText.includes('python report.py --all')", "first approval");
        assert.equal(await js("document.querySelector('.permission-command').textContent"), "python report.py --all");
        assert.match(await js("document.querySelector('.permission-target').innerText"), /outside/);
        assert.equal(await js("document.querySelectorAll('.permission-picker, .conversation-compose-actions, .reference-editor, [data-testid=permission-approval] header button').length"), 0);
        assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-testid=permission-approval] button')).map(b=>b.innerText)"), ["Reject", "Allow once"]);
        const fileCalls = (await state()).calls.filter(call => call.operation === "dropFiles").length;
        await js("behavior.drop(); behavior.remotePermission('read-only')"); await settle();
        assert.equal((await state()).calls.filter(call => call.operation === "dropFiles").length, fileCalls);
        assert.equal(await js("document.querySelector('[data-testid=permission-approval]').dataset.requestId"), "permission-0");
        await click("[data-testid=permission-approval] footer button:last-child");
        await waitFor("document.querySelector('[data-testid=permission-approval]')?.dataset.requestId === 'permission-1'", "second approval");
        assert.equal(await js("document.querySelector('.permission-operation-details').open"), false);
        await click(".permission-operation-details summary");
        assert.equal(await js("document.querySelector('.permission-operation-details pre').textContent"), "Complete proposed contents");
        await click("[data-testid=permission-approval] footer button:first-child");
        await waitFor("!document.querySelector('[data-testid=permission-approval]')", "approvals completed");
        const decisions = (await state()).calls.filter(call => call.operation === "sessions.approval.decide");
        assert.deepEqual(decisions.map(call => call.input.decision), ["allow", "deny"]);
        assert.equal((await state()).stops, 0, "rejecting an operation does not stop the turn");
        assert.equal(await js("document.querySelector('.reference-editor').textContent"), "Keep this draft");
        assert.match(await js("document.querySelector('.conversation-compose-box').innerText"), /draft.txt/);
        await waitFor("document.querySelector('.permission-picker > button')?.innerText.includes('Read Only')", "latest mode restored with toolbar");
      });
      await step("save failure preserves the confirmed mode, supports dismissal and explicit retry", async () => {
        await js("behavior.permissionFailure(true)"); await choose("Workspace Write");
        await waitFor("document.querySelector('.permission-error')?.innerText.includes('fixture permission save failed')", "actual save error");
        assert.match(await mode(), /Read Only/);
        assert.ok(await js(`document.querySelector('.reference-editor').getBoundingClientRect().bottom <=
          document.querySelector('.permission-error').getBoundingClientRect().top`), "permission error must not cover the editor");
        await click(".permission-error .ui-notice-dismiss");
        assert.equal(await js("document.querySelector('.permission-error')"), null);
        assert.match(await mode(), /Read Only/);
        await choose("Workspace Write");
        await waitFor("Boolean(document.querySelector('.permission-error .ui-notice-actions button'))", "retry available");
        await js("behavior.permissionFailure(false)");
        await click(".permission-error .ui-notice-actions button");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Workspace Write')", "retry saved");
        assert.equal(await js("document.querySelector('.permission-error')"), null);
        assert.equal(await js("document.querySelector('.reference-editor').textContent"), "Keep this draft");
      });
      await step("a history response predating a save cannot roll back the permission", async () => {
        const before = (await reads()).length;
        await js("behavior.holdNextDetail(); void behavior.remotePermission('workspace-write')");
        await waitFor(`behavior.state().calls.filter(c => c.operation === 'sessions.detail').length > ${before}`, "stale read in flight");
        await choose("Read Only");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Read Only')", "save during fetch");
        await js("behavior.releaseDetail()");
        await settle();
        assert.match(await mode(), /Read Only/);
        await choose("Workspace Write");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Workspace Write')", "restore mode after race");
      });
      await step("late save response cannot change another session", async () => {
        await js("behavior.holdPermission(true)"); await choose("Read Only");
        assert.equal(await js("document.querySelector('.permission-picker > button').disabled"), true);
        await js("behavior.permissionSession('permissions-c')"); await settle();
        assert.match(await mode(), /Workspace Write/);
        await js("behavior.releasePermission()"); await settle();
        assert.match(await mode(), /Workspace Write/);
        await js("behavior.permissionSession('permissions-a')");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Read Only')", "original saved value recovered");
      });
      await step("remote changes and reconnection query server state", async () => {
        const before = (await reads()).length;
        await js("behavior.updateComposer({runtimeReady:false})"); await settle();
        assert.equal(await js("document.querySelector('.permission-picker > button').disabled"), true);
        await js("behavior.remotePermission('workspace-write'); behavior.updateComposer({runtimeReady:true})");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Workspace Write')", "reconnected value");
        assert.equal((await reads()).length, before + 1, "one catch-up read on reconnect");
        await js("behavior.remotePermission('read-only')");
        await waitFor("document.querySelector('.permission-picker > button').innerText.includes('Read Only')", "other window change");
        assert.equal((await reads()).length, before + 2, "one read for one scoped event");
        await js("behavior.permissionApprovals(); behavior.updateComposer({runtimeReady:false})"); await settle();
        await js("behavior.updateComposer({runtimeReady:true})");
        await waitFor("Boolean(document.querySelector('[data-testid=permission-approval]'))", "pending restored after reconnect");
        await click("[data-testid=permission-approval] footer button:first-child");
        await waitFor("document.querySelector('[data-testid=permission-approval]')?.dataset.requestId === 'permission-1'", "next pending approval");
        await click("[data-testid=permission-approval] footer button:first-child");
        await waitFor("!document.querySelector('[data-testid=permission-approval]')", "requests rejected");
        await click(".conversation-send-button[data-mode='send']");
        assert.equal((await state()).sends.at(-1).text, "Keep this draft");
        await click(".conversation-send-button[data-mode='stop']");
        assert.equal((await state()).stops, 1, "normal stop is available after rejection");
      });
      await step("a question replaces the editor and toolbar, then restores the draft and attachment", async () => {
        await type("Keep through question");
        await js("behavior.quote('Remember this quote'); behavior.chooseFile('question.txt')");
        await click(".conversation-attach-button");
        await js("behavior.permissionQuestion(true)"); await settle();
        assert.equal(await js("document.querySelectorAll('.user-question-stop, .user-question-skip, .user-question-continue').length"), 3);
        assert.equal(await js("document.querySelectorAll('.conversation-compose-actions, .reference-editor, .input-attachment-draft, .composer-quotes').length"), 0);
        const beforeDrop = (await state()).calls;
        await js("behavior.drop()"); await settle();
        assert.deepEqual((await state()).calls, beforeDrop);
        await js("behavior.permissionQuestion(false)"); await settle();
        assert.equal(await js("document.querySelector('.reference-editor').textContent"), "Keep through question");
        assert.match(await js("document.querySelector('.input-attachment-draft').textContent"), /question.txt/);
        assert.equal(await js("document.querySelector('.composer-quotes').textContent"), "Remember this quote");
        assert.deepEqual(await js(`Array.from(document.querySelectorAll('.conversation-compose-box :is(.message-quote-row, .input-attachment-chip)'),
          item => getComputedStyle(item).transitionDuration)`), ["0s", "0s"], "restoring the draft skips both fades");
        assert.equal(await js("document.querySelector('.permission-picker > button').disabled"), false);
      });
      const request = (id, tool, preview) => ({ request_id: id, session_id: "permissions-a", turn_id: "turn", tool_call_id: id,
        tool, target_mode: "workspace-write", justification: "创建测试文件，验证权限申请流程。", arguments: {}, preview });
      const show = async value => {
        await js(`behavior.permissionRequests([${JSON.stringify(value)}])`);
        await waitFor(`document.querySelector('[data-testid=permission-approval]')?.dataset.requestId === ${JSON.stringify(value.request_id)}`, "approval preview");
      };
      await step("failed and delayed decisions preserve the card without duplicate submissions or toolbar flashes", async () => {
        await show(request("delayed", "write", { path: "/work/report.txt", content: "Exact contents\nnext line" }));
        await js("behavior.approvalFailure(true)"); await click("[data-testid=permission-approval] footer button:last-child");
        await waitFor("document.querySelector('.permission-approval-error > .ui-notice[data-tone=danger]')?.innerText.includes('ENOSPC: fixture approval audit failed')", "actual approval error");
        assert.equal(await js("document.querySelectorAll('.conversation-compose-actions').length"), 0);
        await js("behavior.approvalFailure(false); behavior.holdApproval(true)");
        await click("[data-testid=permission-approval] footer button:last-child");
        await waitFor("document.querySelector('[data-testid=permission-approval]')?.getAttribute('aria-busy') === 'true'", "decision in progress");
        const decisions = await js("Array.from(document.querySelectorAll('[data-testid=permission-approval] button'), b => b.disabled)");
        assert.ok(decisions.length > 0 && decisions.every(Boolean), "all approval controls stay visible and disabled");
        assert.equal(await js("document.querySelectorAll('.conversation-compose-box').length"), 0);
        await js("document.querySelector('[data-testid=permission-approval] footer button:last-child').click()");
        assert.equal((await state()).calls.filter(call => call.operation === "sessions.approval.decide" && call.input.request_id === "delayed").length, 2, "only failed attempt and explicit retry");
        await js("behavior.releaseApproval()");
        await waitFor("Boolean(document.querySelector('.reference-editor'))", "composer restored after acknowledgement");
      });
      await step("file and edit previews preserve exact text and reset collapsed state across requests", async () => {
        await show(request("write-preview", "write", { path: "D:\\work\\订单分析\\hello.txt", content: "第一行\n\n<script>visible text</script>\n最后一行\n" }));
        assert.equal(await js("document.querySelector('.permission-approval-reason').textContent"), "创建测试文件，验证权限申请流程。");
        assert.match(await js("document.querySelector('.permission-approval-mode').textContent"), /Workspace Write/);
        assert.equal(await js("document.querySelector('.permission-operation-details').open"), false);
        assert.equal(await js("document.querySelector('.permission-target code').textContent"), "D:\\work\\订单分析\\hello.txt");
        await click(".permission-operation-details summary");
        assert.equal(await js("document.querySelector('.permission-operation-details pre').textContent"), "第一行\n\n<script>visible text</script>\n最后一行\n");
        await show(request("edit-preview", "edit", { path: "/work/hello.txt", edits: [{ oldText: "old\nline", newText: "new\nline" }, { oldText: "remove", newText: "" }] }));
        assert.equal(await js("document.querySelector('.permission-operation-details').open"), false);
        await click(".permission-operation-details summary");
        assert.deepEqual(await js("Array.from(document.querySelectorAll('.permission-edit pre')).map(p=>p.textContent)"), ["old\nline", "new\nline", "remove", ""]);
        await show(request("normalized-exec", "exec", { command: "/venv/bin/python -m lxeskill list", cwd: "/work", requested_command: "lxeskill list" }));
        assert.equal(await js("document.querySelector('.permission-command').textContent"), "/venv/bin/python -m lxeskill list");
        await click(".permission-operation-details summary");
        assert.equal(await js("document.querySelector('.permission-operation-details pre').textContent"), "lxeskill list");
      });
      await step("compact approval cards fit narrow light and dark views while long contents remain readable", async () => {
        await js("behavior.composerLanguage('zh')");
        const value = request("visual-write", "write", { path: "/work/订单分析/hello.txt", content: "你好，世界！\n这是一个用于验证权限审批界面的测试文件。\n".repeat(40) });
        for (const theme of ["light", "dark"]) {
          await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
          await show({ ...value, request_id: `visual-${theme}` }); await settle();
          assert.ok(await js("document.querySelector('[data-testid=permission-approval]').getBoundingClientRect().height < 240"));
          if (process.env.LXE_APPROVAL_SCREENSHOT) {
            await js("document.fonts.ready.then(() => undefined)"); await settle();
            const bounds = await js("document.querySelector('[data-testid=permission-approval]').getBoundingClientRect().toJSON()");
            const screenshot = await win.webContents.capturePage({ x: Math.floor(bounds.x), y: Math.floor(bounds.y), width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) });
            require("node:fs").writeFileSync(process.env.LXE_APPROVAL_SCREENSHOT.replace(/\.png$/, `-${theme}.png`), screenshot.toPNG());
          }
          win.setSize(480, 650); await settle();
          await click(".permission-operation-details summary");
          assert.equal(await js("document.querySelector('.permission-operation-details pre').textContent"), value.preview.content);
          assert.ok(await js("(() => { const body=document.querySelector('.permission-approval-body'); return body.scrollHeight > body.clientHeight && body.scrollWidth <= body.clientWidth + 1; })()"));
          assert.ok(await js("document.querySelector('[data-testid=permission-approval] footer').getBoundingClientRect().bottom <= innerHeight"));
          win.setSize(1200, 900); await settle();
        }
      });
      await step("desktop events refresh the open chat and a failed refresh can be dismissed", async () => {
        await load("?app=1&workspaces=1&section=sessions");
        await waitFor("document.querySelector('.permission-picker > button:enabled') && behavior.state().calls.some(c => c.operation === 'sessions.detail')", "workspace-backed chat");
        const id = JSON.stringify((await reads()).at(-1).input.session_id);
        await js(`behavior.remotePermission('read-only', ${id})`);
        await waitFor("document.querySelector('.permission-picker > button')?.innerText.includes('Read Only')", "desktop session notification");
        await js(`behavior.failDetail(true); behavior.remotePermission('workspace-write', ${id})`);
        await waitFor("document.querySelector('.dashboard-query-notice')?.innerText.includes('dashboard_call')", "page reports the real background error");
        assert.match(await mode(), /Read Only/);
        assert.equal(await js("document.querySelector('.conversation-composer [role=alert]')"), null);
        await click(".dashboard-query-notice .ui-notice-dismiss");
        assert.equal(await js("document.querySelector('.dashboard-query-notice')"), null);
        await js(`behavior.failDetail(false); behavior.remotePermission('workspace-write', ${id})`);
        await waitFor("document.querySelector('.permission-picker > button')?.innerText.includes('Workspace Write')", "later notification recovers");
      });
    }
    else if (suite === "mermaid") {
      await load();
      const chart = 'flowchart TD\nA[会话模式与固定工作区] --> C[统一策略服务]\nB[宿主提供的临时目录和产物目录] --> C\nC --> D[本次调用的实际策略]\nD --> E[exec：构建进程沙箱]\nD --> F[write/edit：检查目标路径]\nD --> G[模型上下文：说明当前权限]';
      const sequence = 'sequenceDiagram\nparticipant A as 用户\nparticipant B as Agent\nA->>B: 请求\nNote over B: 执行任务\nB-->>A: 返回结果';
      const custom = 'flowchart LR\nA[重点]:::highlight --> B[默认]\nclassDef highlight fill:#345678,color:#ffffff,stroke:#789abc';
      const mount = charts => js(`behavior.mountMermaid(${JSON.stringify(charts)})`);
      const setTheme = theme => js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      const palette = () => js(`(() => {
        const css = selector => getComputedStyle(document.querySelector(selector));
        return {
          node: css('#mermaid-fixture-0 .node rect').fill,
          outline: css('#mermaid-fixture-0 .node rect').stroke,
          text: css('#mermaid-fixture-0 .nodeLabel').color,
          line: css('#mermaid-fixture-0 .flowchart-link').stroke,
          arrow: css('#mermaid-fixture-0 marker path').fill,
          background: css('.mermaid-block').backgroundColor,
          actor: css('#mermaid-fixture-1 rect.actor').fill,
          actorText: css('#mermaid-fixture-1 text.actor > tspan').fill,
          note: css('#mermaid-fixture-1 rect.note').fill,
          noteText: css('#mermaid-fixture-1 .noteText').fill,
        };
      })()`);
      const luminance = color => {
        const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(c => {
          c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
      const canvas = theme => theme === "dark" ? "rgb(26, 26, 25)" : "rgb(247, 247, 246)";
      const ready = theme => waitFor(`document.querySelectorAll('.mermaid-block svg').length === 2
        && getComputedStyle(document.querySelector('#mermaid-fixture-0 .node rect')).fill === ${JSON.stringify(canvas(theme))}`, `${theme} diagrams`);
      await step("light and dark diagrams have neutral nodes and readable labels, arrows and sequence notes", async () => {
        for (const theme of ["light", "dark"]) {
          await setTheme(theme); await mount([chart, sequence]); await ready(theme);
          const colors = await palette();
          assert.equal(colors.node, colors.background);
          assert.ok(contrast(colors.outline, colors.background) >= 3);
          assert.equal(colors.actor, colors.node);
          assert.equal(colors.arrow, colors.line);
          assert.ok(contrast(colors.text, colors.node) >= 4.5, JSON.stringify(colors));
          assert.ok(contrast(colors.actorText, colors.actor) >= 4.5, JSON.stringify(colors));
          assert.ok(contrast(colors.noteText, colors.note) >= 4.5, JSON.stringify(colors));
          assert.ok(contrast(colors.line, colors.background) >= 3);
          assert.notEqual(colors.note, "rgb(255, 245, 173)");
          if (process.env.LXE_MERMAID_SCREENSHOT) {
            await js("document.fonts.ready.then(() => undefined)"); await settle();
            const bounds = await js("document.querySelector('.mermaid-block').getBoundingClientRect().toJSON()");
            const screenshot = await win.webContents.capturePage({ x: Math.floor(bounds.x), y: Math.floor(bounds.y), width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) });
            require("node:fs").writeFileSync(process.env.LXE_MERMAID_SCREENSHOT.replace(/\.png$/, `-${theme}.png`), screenshot.toPNG());
          }
        }
      });
      await step("mounted diagrams follow theme and font changes without stale renders", async () => {
        await setTheme("light"); await ready("light");
        await setTheme("dark"); await settle(); await setTheme("light"); await settle(); await setTheme("dark");
        await ready("dark");
        await js("document.documentElement.dataset.fontSize='large'");
        await waitFor("document.querySelector('#mermaid-fixture-0 svg') && getComputedStyle(document.querySelector('#mermaid-fixture-0 svg')).fontSize === '16.875px'", "large diagram text");
        await js("document.documentElement.dataset.fontSize='standard'");
        await waitFor("document.querySelector('#mermaid-fixture-0 svg') && getComputedStyle(document.querySelector('#mermaid-fixture-0 svg')).fontSize === '15px'", "standard diagram text");
        assert.equal(await js("document.querySelectorAll('#mermaid-fixture-0 .node').length"), 7);
        assert.ok((await js("getComputedStyle(document.querySelector('#mermaid-fixture-0 svg')).fontFamily")).includes("HarmonyOS Sans SC"));
      });
      await step("explicit diagram colors survive theme changes", async () => {
        await mount([custom]);
        for (const theme of ["light", "dark"]) {
          await setTheme(theme);
          await waitFor(`document.querySelector('#mermaid-fixture-0 .node:not(.highlight) rect')
            && getComputedStyle(document.querySelector('#mermaid-fixture-0 .node:not(.highlight) rect')).fill === ${JSON.stringify(canvas(theme))}`, "custom diagram rendered in current theme");
          await settle();
          assert.equal(await js("getComputedStyle(document.querySelector('#mermaid-fixture-0 .highlight rect')).fill"), "rgb(52, 86, 120)");
        }
      });
      await step("short diagrams center at natural size and wide diagrams scroll inside the frame", async () => {
        await mount(["flowchart LR\nA[开始] --> B[结束]", "flowchart LR\nA[开始] --> B[输入资料] --> C[登录验证] --> D[选择商品] --> E[确认订单] --> F[完成]"]);
        await ready("dark");
        const sizes = await js(`Array.from(document.querySelectorAll('.mermaid-block')).map(frame => {
          frame.style.maxWidth = '420px';
          const svg = frame.querySelector('svg');
          const diagram = svg.getBoundingClientRect(), box = frame.getBoundingClientRect();
          frame.scrollLeft = frame.scrollWidth;
          return { width: diagram.width, natural: svg.viewBox.baseVal.width, scroll: frame.scrollLeft,
            leftGap: diagram.left - box.left, rightGap: box.right - diagram.right };
        })`);
        for (const size of sizes) assert.ok(Math.abs(size.width - size.natural) <= 1);
        assert.equal(sizes[0].scroll, 0);
        assert.ok(Math.abs(sizes[0].leftGap - sizes[0].rightGap) <= 1);
        assert.ok(sizes[1].scroll > 0 && sizes[1].leftGap >= 0);
      });
    } else if (suite === "dialog") {
      await load();
      const pointer = async (down, up = down) => {
        win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...down });
        win.webContents.sendInputEvent({ type: "mouseMove", ...up });
        win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...up });
        await settle();
      };
      const outside = { x: 4, y: 4 };
      await step("focus enters the first visible control and wraps in both directions", async () => {
        await js("behavior.mountDialog()"); await click("#opener");
        assert.equal((await state()).active, "first", "initial focus skips hidden and disabled controls");
        assert.equal(await js("document.querySelector('dialog:modal').parentElement === document.body"), true);
        await focus("#outside");
        assert.equal((await state()).active, "first", "the background is inert");
        await key("Tab", ["shift"]);
        assert.equal((await state()).active, "last");
        await key("Tab");
        assert.equal((await state()).active, "first");
        await key("Tab");
        assert.equal((await state()).active, "open-nested", "native Tab moves between inner controls");
      });
      await step("Escape closes only the top dialog and restores each opener", async () => {
        await click("#open-nested");
        assert.equal((await state()).active, "inner");
        await key("Tab"); assert.equal((await state()).active, "inner");
        await key("Escape");
        assert.deepEqual((await state()).dialogs, ["Outer"]);
        assert.equal((await state()).active, "open-nested");
        await key("Escape");
        assert.deepEqual((await state()).dialogs, []);
        assert.equal((await state()).active, "opener");
        await focus("#outside"); await key("Tab", ["shift"]);
        assert.equal((await state()).active, "opener", "unmounted dialog no longer traps keys");
      });
      await step("an empty dialog keeps focus until Escape", async () => {
        await js("behavior.mountDialog('empty')"); await click("#opener");
        assert.equal(await js("document.activeElement.matches('dialog:modal')"), true);
        for (const modifiers of [[], ["shift"]]) {
          await key("Tab", modifiers);
          assert.equal(await js("document.activeElement.matches('dialog:modal')"), true);
        }
        await key("Escape"); assert.equal((await state()).active, "opener");
      });
      await step("footer receives focus and default backdrop keeps the dialog open", async () => {
        await js("behavior.mountDialog('footer')"); await click("#opener");
        assert.equal((await state()).active, "footer");
        await pointer(outside);
        assert.deepEqual((await state()).dialogs, ["Outer"]);
        await js("document.querySelector('dialog:modal').close()");
        await waitFor("!document.querySelector('dialog')", "native close unmounts the dialog");
        assert.equal((await state()).active, "opener");
      });
      await step("backdrop dismissal requires both ends of the gesture outside", async () => {
        await js("behavior.mountDialog('dismissible')"); await click("#opener");
        const inside = await js("(() => { const r=document.querySelector('dialog:modal').getBoundingClientRect(); return { x:Math.round(r.left+4), y:Math.round(r.top+4) }; })()");
        await pointer(inside, outside);
        assert.deepEqual((await state()).dialogs, ["Outer"]);
        await pointer(outside);
        assert.deepEqual((await state()).dialogs, []);
        assert.equal((await state()).active, "opener");
      });
      await step("busy dialogs ignore Escape and backdrop and recover from a native close", async () => {
        await js("behavior.mountDialog('busy')"); await click("#opener");
        assert.equal(await js("document.querySelector('dialog:modal header button').disabled"), true);
        await key("Escape"); await pointer(outside);
        assert.deepEqual((await state()).dialogs, ["Outer"]);
        await js("document.querySelector('dialog:modal').close()");
        await waitFor("document.querySelector('dialog:modal')?.getAttribute('aria-busy') === 'true'", "busy dialog reopened");
      });
      await step("confirm focuses Cancel and locks both actions during confirmation", async () => {
        await js("behavior.mountDialog('confirm')"); await click("#opener");
        assert.equal(await js("document.activeElement.textContent"), "Cancel");
        await click("dialog:modal footer button:last-child");
        assert.equal(await js("document.querySelectorAll('dialog:modal[aria-busy=true] footer button:disabled').length"), 2);
        assert.equal(await js("!!document.querySelector('dialog:modal footer button[aria-busy=true] .ui-spinner')"), true);
        await key("Escape");
        assert.deepEqual((await state()).dialogs, ["Delete item"]);
      });
    } else if (suite === "composer") {
      await load();
      await step("toolbar controls fit a narrow chat column and identify the open picker in both themes", async () => {
        await js("behavior.mountComposer()");
        const trigger = ".permission-picker .conversation-model-trigger";
        for (const theme of ["light", "dark"]) {
          await js(`document.documentElement.dataset.theme = '${theme}'; document.querySelector('.conversation-compose-box').style.width = '300px'`);
          await settle();
          const bounds = await js(`(() => {
            const bar = document.querySelector('.conversation-compose-actions');
            const rect = bar.getBoundingClientRect();
            return Array.from(bar.querySelectorAll('button')).filter(button => !button.closest('[popover]')).map(button => {
              const {left, right, height} = button.getBoundingClientRect();
              return {inside: left >= rect.left - 1 && right <= rect.right + 1, height};
            });
          })()`);
          assert.ok(bounds.length >= 5);
          assert.ok(bounds.every(button => button.inside && button.height === 32));
          const modelName = await js(`(async () => {
            await document.fonts.ready;
            const label = document.querySelector('.conversation-model-name');
            const box = label.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(label);
            const text = range.getBoundingClientRect();
            return { top: text.top - box.top, bottom: box.bottom - text.bottom, color: getComputedStyle(label).color };
          })()`);
          assert.ok(modelName.top >= -0.5 && modelName.bottom >= -0.5, `Model name clipped: ${JSON.stringify(modelName)}`);
          assert.equal(modelName.color, theme === "dark" ? "rgb(245, 244, 237)" : "rgb(11, 11, 11)");
          const gaps = await js(`(() => {
            const bounds = selector => document.querySelector(selector).getBoundingClientRect();
            const track = document.querySelector('.conversation-context-ring-track');
            const halfStroke = parseFloat(getComputedStyle(track).strokeWidth) * track.getScreenCTM().a / 2;
            const ringRight = track.getBoundingClientRect().right + halfStroke;
            const modelButton = bounds('.conversation-compose-trailing .conversation-model-trigger');
            const icon = bounds('.conversation-model-trigger > [data-provider-mark]');
            const model = bounds('.conversation-model-name');
            const thinking = bounds('.conversation-thinking-trigger > span');
            const button = bounds('.conversation-thinking-trigger');
            const send = bounds('.conversation-send-button');
            return {
              labels: thinking.left - model.right, send: send.left - thinking.right,
              beforePickers: modelButton.left - ringRight, afterPickers: send.left - button.right,
              modelLeft: icon.left - modelButton.left, modelRight: modelButton.right - model.right,
              thinkingLeft: thinking.left - button.left, thinkingRight: button.right - thinking.right,
            };
          })()`);
          assert.ok(gaps.labels >= 0 && gaps.labels <= 8 && gaps.send >= 16, `Toolbar spacing: ${JSON.stringify(gaps)}`);
          assert.ok(Math.abs(gaps.beforePickers - gaps.afterPickers) <= 0.5, `Picker outer spacing: ${JSON.stringify(gaps)}`);
          for (const inset of [gaps.modelLeft, gaps.modelRight, gaps.thinkingLeft, gaps.thinkingRight]) {
            assert.ok(Math.abs(inset - 4) <= 0.5, `Picker padding: ${JSON.stringify(gaps)}`);
          }
          await click(trigger);
          win.webContents.sendInputEvent({ type: "mouseMove", x: 0, y: 0 });
          await settle();
          const selected = await js(`getComputedStyle(document.querySelector('${trigger}')).backgroundColor`);
          await key("Escape");
          assert.equal(await js(`document.querySelector('${trigger}').getAttribute('aria-expanded')`), "false");
          assert.notEqual(await js(`getComputedStyle(document.querySelector('${trigger}')).backgroundColor`), selected);
        }
      });
      await step("deleting a personal key keeps only the current model until a manual switch", async () => {
        const trigger = ".conversation-compose-trailing .conversation-model-trigger";
        const items = "[role=menu]:popover-open [role=menuitemradio]";
        await js("behavior.mountComposer()"); await type("keep my draft");
        await js("behavior.updateComposer({deletedKey:true})");
        assert.equal(await js(`document.querySelector('${trigger}').getAttribute('aria-label')`), "DeepSeek Flash · Key deleted");
        assert.equal(await js("document.querySelector('.conversation-send-button').disabled"), true);
        assert.equal(await js("!!document.querySelector('.conversation-compose-error')"), false);
        await key("Enter");
        assert.deepEqual((await state()).sends, []);
        await click(trigger);
        assert.deepEqual(await js(`Array.from(document.querySelectorAll('${items}'), el =>
          [el.querySelector('.ui-menu-item-text').textContent, el.disabled, el.getAttribute('aria-checked')])`),
          [["DeepSeek Flash", true, "true"], ["Cloud", false, "false"]]);
        await click(items + ":enabled");
        assert.equal(await js("document.querySelector('.conversation-send-button').disabled"), false);
        await click(trigger);
        assert.deepEqual(await js(`Array.from(document.querySelectorAll('${items} .ui-menu-item-text'), el => el.textContent)`), ["Cloud"]);
        await key("Escape");
        await click(".conversation-send-button");
        assert.deepEqual((await state()).sends.map(input => input.text), ["keep my draft"]);

        await js("behavior.mountComposer({deletedKey:true,modelSetup:true})");
        await js("behavior.composerLanguage('zh')");
        await click(trigger);
        assert.match(await js("document.querySelector('[role=menu]:popover-open').textContent"), /密钥已删除.*配置自己的 API Key/);
        await key("Escape");
        await js("behavior.updateComposer({deletedKey:false,modelSetup:false})");
        assert.equal(await js(`document.querySelector('${trigger}').hasAttribute('data-key-missing')`), false);
        await js("behavior.composerLanguage('en')");
      });
      await step("IME confirmation does not send; Shift+Enter inserts a line; Enter sends once", async () => {
        await js("behavior.mountComposer()"); await type("中文");
        // Synthetic composition metadata covers React's nativeEvent.isComposing;
        // normal Enter/Tab/Shift+Enter use Chromium native input below.
        await js("behavior.composeEnter()"); await settle();
        assert.equal((await state()).sends.length, 0);
        await key("Enter", ["shift"]);
        assert.equal(await js("(sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session) || '')"), "中文\n");
        assert.equal((await state()).sends.length, 0);
        await key("Enter");
        assert.deepEqual((await state()).sends, [{ text: "中文", attachments: [] }]);
      });
      await step("a pending send cannot be submitted twice", async () => {
        await js("behavior.mountComposer({holdSend:true})"); await type("pending");
        await key("Enter"); await key("Enter"); await click(".conversation-send-button");
        assert.equal((await state()).sends.length, 1);
        const beforeDrop = (await state()).calls;
        await js("behavior.drop('dragover')");
        await settle();
        assert.equal(await js("!!document.querySelector('.conversation-drop-hint')"), false);
        await js("behavior.drop()"); await settle();
        assert.deepEqual((await state()).calls, beforeDrop);
        await js("behavior.releaseSend()"); await settle();
        assert.equal(await js("(sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session) || '')"), "");
      });
      await step("a running turn accepts a draft from the button or Enter and stops with an empty draft", async () => {
        await js("behavior.mountComposer({running:true})");
        assert.match(await js("document.querySelector('.reference-editor').dataset.placeholder"), /插话|steer/i);
        await focus(".reference-editor"); await key("Enter");
        assert.equal((await state()).stops, 0);
        const checkSwitch = await observeMotion(js, [[".composer-send-icon", "opacity"], [".composer-stop-icon", "opacity"]]);
        await type("steering draft");
        await checkSwitch();
        await js("behavior.updateComposer({modelSetup:true})");
        assert.equal(await js("document.querySelector('.conversation-send-button[data-mode=send]').disabled"), true);
        await js("behavior.updateComposer({modelSetup:false})");
        await click(".conversation-send-button[data-mode='send']");
        await type("keyboard draft"); await key("Enter");
        assert.deepEqual((await state()).sends.map(input => input.text), ["steering draft", "keyboard draft"]);
        assert.equal((await state()).stops, 0);
        await click(".conversation-send-button[data-mode='stop']");
        assert.equal((await state()).stops, 1);
      });
      await step("an attachment can be sent while stopping", async () => {
        await js("behavior.mountComposer({running:true,stopping:true}); behavior.chooseFile('note.txt')");
        assert.equal(await js("document.querySelector('.conversation-send-button').disabled"), true);
        const checkChip = await observeMotion(js, [[".input-attachment-chip", "opacity"]]);
        await click(".conversation-attach-button");
        await checkChip();
        await click(".conversation-send-button[data-mode='send']");
        assert.deepEqual((await state()).sends, [{ text: "", attachments: [
          { attachment_id: "note.txt", name: "note.txt", media_type: "text/plain", size_bytes: 1 },
        ] }]);
        assert.equal((await state()).stops, 0);
      });
      await step("model/thinking saves block both click and keyboard submission", async () => {
        for (const flag of ["modelSaving", "thinkingSaving"]) {
          await js(`behavior.mountComposer({${flag}:true})`); await type("wait for settings");
          await key("Enter"); await click(".conversation-send-button");
          assert.equal((await state()).sends.length, 0, flag);
          await js(`behavior.updateComposer({${flag}:false})`); await focus(".reference-editor"); await key("Enter");
          assert.equal((await state()).sends.length, 1, `${flag} recovery`);
        }
      });
      await step("offline composer retains draft and blocks send, file selection and drops", async () => {
        await js("behavior.mountComposer()"); await type("offline draft");
        await js("behavior.updateComposer({runtimeReady:false})"); await settle();
        const beforeOffline = (await state()).calls;
        assert.equal(await js("(document.querySelector('.reference-editor').contentEditable === 'false')"), true);
        assert.equal(await js("document.querySelector('.reference-editor').dataset.placeholder"), "Fixture runtime unavailable");
        assert.doesNotMatch(await js("document.querySelector('.conversation-compose-actions').textContent"), /Fixture runtime unavailable/);
        await click(".conversation-send-button"); await key("Enter");
        await click(".conversation-attach-button"); await js("behavior.drop()"); await settle();
        assert.deepEqual((await state()).sends, []); assert.deepEqual((await state()).calls, beforeOffline);
        await js("behavior.updateComposer({runtimeReady:true})"); await focus(".reference-editor"); await key("Enter");
        assert.deepEqual((await state()).sends, [{ text: "offline draft", attachments: [] }]);
        await js("behavior.drop()"); await settle();
        assert.deepEqual((await state()).calls.filter(call => !call.operation.includes(".")), [{ operation: "dropFiles", input: ["fixture.txt"] }], "drop listener is exercised after recovery");
      });
      await step("context breakdown reconciles with capacity, localizes counts and separates turn cache", async () => {
        const snapshot = {
          version: 1, turn_id: "turn", updated_at: 1, model: "fixture", context_source: "usage_calibrated",
          context_tokens: 99559, context_window_tokens: 272000, input_tokens: 9, output_tokens: 4184,
          cache_read_input_tokens: 236548, cache_creation_input_tokens: 7434,
        };
        const breakdown = { builtin_tools:11900, system_prompt:3270, mcp_tools:6100, workspace_instructions:3700,
            skills:5320, mcp_directory:780, messages:22600, tool_results:45889, reserved:27200 };
        await js(`behavior.mountComposer({contextDisplay:${JSON.stringify({...snapshot, context_breakdown:breakdown})}})`);
        await click(".conversation-context-trigger");
        assert.equal(await js(`[...document.querySelectorAll('.ui-tooltip')].some(el =>
          el.textContent === document.querySelector('.conversation-context-trigger').getAttribute('aria-label'))`), false,
          "the trigger hint must not cover the open cache row");
        const text = selector => js(`[...document.querySelectorAll('.conversation-context-panel:popover-open ${selector}')].map(el => el.textContent)`);
        assert.deepEqual(await text(".conversation-context-panel-head > *"), ["37% used", "99.56K / 272K"]);
        assert.deepEqual(await text('.conversation-context-rows [data-part="messages"] dt'), ["Messages"]);
        assert.deepEqual(await text(".conversation-context-rows dd:first-of-type"),
          ["11.9K", "3.27K", "6.1K", "3.7K", "5.32K", "780", "68.49K", "27.2K", "145.24K"]);
        assert.equal(await js("document.querySelector('.conversation-context-cache').open"), false);
        assert.deepEqual(await text("summary strong"), ["96.95%"]);
        await js("behavior.composerLanguage('zh')");
        assert.deepEqual(await text(".conversation-context-panel-head > *"), ["已用 37%", "9.96万 / 27.2万"]);
        assert.deepEqual(await text('.conversation-context-rows [data-part="messages"] dt'), ["消息"]);
        assert.deepEqual(await text('[data-part="tool_results"]'), []);
        assert.equal(await js(`Number(document.querySelector('.conversation-context-bar [data-part="messages"]').style.flexGrow)`),
          breakdown.messages + breakdown.tool_results);
        assert.deepEqual(await text(".conversation-context-rows dd:first-of-type"),
          ["1.19万", "3,270", "6,100", "3,700", "5,320", "780", "6.85万", "2.72万", "14.52万"]);
        assert.deepEqual(await text(".conversation-context-rows dd:last-child"),
          ["4.4%", "1.2%", "2.2%", "1.4%", "2.0%", "0.3%", "25.2%", "10.0%", "53.4%"]);
        assert.equal(await js(`[...document.querySelectorAll('.conversation-context-bar span')]
          .reduce((sum, el) => sum + Number(el.style.flexGrow), 0)`), 272000);
        await click(".conversation-context-cache summary");
        assert.equal(await js("document.querySelector('.conversation-context-cache').open"), true);
        assert.deepEqual(await js(`[...new Set([...document.querySelectorAll(
          '.conversation-context-content :is(h3, strong, dt, dd, summary, .usage-count)'
        )].map(el => getComputedStyle(el).fontSize))]`), ["12px"]);
        assert.deepEqual(await text(".conversation-context-cache dd"), ["24.4万", "23.65万", "7,434", "9", "4,184"]);
        assert.deepEqual(await js(`[...document.querySelectorAll('.conversation-context-content [aria-describedby]')]
          .map(el => document.getElementById(el.getAttribute('aria-describedby')).textContent)`),
          ["99,559", "272,000", "11,900", "68,489", "27,200", "145,241", "243,991", "236,548"]);
        await js(`behavior.updateComposer({contextDisplay:${JSON.stringify({...snapshot,cache_read_input_tokens:0})}})`);
        assert.deepEqual(await text(".conversation-context-rows dd:first-of-type"), ["9.96万", "17.24万"]);
        assert.deepEqual(await text("summary strong"), ["0%"]);
        await js("behavior.updateComposer({contextDisplay:null})");
        assert.deepEqual(await text(".conversation-context-panel-head > *"), ["暂无数据", "— / 100万"]);
        assert.deepEqual(await text("summary strong"), ["—"]);
        await click(".conversation-context-trigger");
        await waitFor("!document.querySelector('.conversation-context-content')", "release context rows and tooltips after fade");
      });
    } else if (suite === "references") {
      await load();
      const mod = process.platform === "darwin" ? "meta" : "control";
      const draft = () => js("sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session) || ''");
      const mount = async () => { await js("behavior.mountReferences()"); await settle(); };
      const options = () => waitFor("document.querySelectorAll('.composer-candidate').length > 0 && document.querySelector('.composer-candidate-viewport').getAttribute('aria-busy') === 'false'", "candidates ready");
      const pointer = async selector => {
        const point = await js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)} })()`);
        win.webContents.sendInputEvent({ type: "mouseMove", ...point });
        win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
        win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
        await settle();
      };
      const captureMenu = async name => {
        const dir = process.env.LXE_COMPOSER_CAPTURE_DIR; if (!dir) return;
        const rect = await js("(() => { const r=document.querySelector('.composer-candidates').getBoundingClientRect(); return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)} })()");
        require('node:fs').mkdirSync(dir,{recursive:true});
        require('node:fs').writeFileSync(require('node:path').join(dir, name), (await win.webContents.capturePage(rect)).toPNG());
      };
      await step("bare triggers show compact rows without redundant root paths or skill icons", async () => {
        await mount();
        // Leave room around this standalone fixture to capture the full menu shadow.
        await js("document.querySelector('[data-test-ui]').style.marginInline = '16px'");
        await type("@"); await options();
        assert.equal(await js("document.querySelectorAll('.composer-candidate').length"), 3);
        assert.equal(await js("document.querySelectorAll('.composer-candidate-description').length"), 0);
        assert.equal(await js("document.querySelector('.composer-candidate').getBoundingClientRect().height"), 32);
        assert.equal(await js("document.querySelector('.composer-candidate kbd').getBoundingClientRect().width > 0"), true);
        assert.equal(await js("Math.abs(document.querySelector('.composer-candidates').getBoundingClientRect().width - document.querySelector('.reference-composer').getBoundingClientRect().width) < 1"), true);
        await captureMenu("at-root-menu-fixture-light.png");
        await checkBorderlessLayer(win, ".composer-candidates", "composer-candidates");
        assert.equal(await js("!!document.querySelector('#composer-candidate-0 .lucide-folder')"), true);
        assert.equal(await js("document.querySelector('#composer-candidate-1 svg').dataset.fileType"), "markdown");
        await pointer('#composer-candidate-1'); assert.equal(await draft(), "@销售.md ");
        assert.equal(await js("document.querySelector('.composer-reference-chip svg').dataset.fileType"), "markdown");
        assert.equal(await js("document.querySelector('.reference-editor .composer-file-reference').spellcheck"), false);
        assert.equal(await js("document.querySelector('.message-reference svg').dataset.fileType"), "markdown");
        assert.equal(await js("document.activeElement.classList.contains('reference-editor')"), true);
        await mount(); await type("/"); await options();
        assert.equal(await js("document.querySelectorAll('.composer-candidate').length"), 3);
        assert.doesNotMatch(await js("document.querySelector('.composer-candidates').textContent"), /Legacy_Skill|office-xlsx old/);
        assert.equal(await js("document.querySelectorAll('.composer-candidate svg').length"), 0);
        assert.equal(await js("[...document.querySelectorAll('.composer-candidate')].every(el=>{const a=el.querySelector('.composer-candidate-name').getBoundingClientRect(),b=el.querySelector('.composer-candidate-description').getBoundingClientRect();return Math.abs(a.y+a.height/2-b.y-b.height/2)<1})"), true);
        await captureMenu("skill-menu-fixture-light.png");
      });
      await step("file locations only name parents; breadcrumbs appear after drilling and preserve quoting", async () => {
        await mount(); await js('behavior.referenceCandidates([{path:"归档/销售.md",kind:"file"}])'); await type("@销售"); await options();
        assert.equal(await js("document.querySelector('.composer-candidate-description').textContent"), "归档");
        await mount(); await type("@报表/"); await options();
        assert.equal(await js("Boolean(document.querySelector('.composer-crumbs'))"), false);
        assert.equal(await js("document.querySelector('.composer-candidate-description').textContent"), "报表");
        await mount(); await type('@"报'); await options(); await pointer('.composer-candidate-trailing button'); await options();
        assert.equal(await draft(), '@"报表/');
        assert.equal(await js("document.querySelectorAll('.composer-candidate-description').length"), 0);
        assert.equal(await js("document.querySelector('.composer-crumbs [aria-current]').disabled"), true);
        assert.equal(await js("document.querySelector('[role=listbox]').contains(document.querySelector('.composer-crumbs'))"), false);
        await pointer('.composer-crumbs button'); await options(); assert.equal(await draft(), '@"');
        assert.equal(await js("Boolean(document.querySelector('.composer-crumbs'))"), false);
        await key("Tab"); await options(); await key("Enter"); assert.equal(await draft(), '@"报表/销售 统计.md" ');
      });
      await step("long menus fit above the composer and keyboard scrolling leaves the chat in place", async () => {
        await mount(); await js('behavior.referenceCandidates(Array.from({length:20},(_,i)=>({path:`报表/这是需要截断的长文件名称-${i}.md`,kind:"file"})))'); await type("@"); await options();
        assert.equal(await js("document.querySelector('.composer-candidates').getBoundingClientRect().height <= 400"), true);
        const scroll = await js("window.scrollY");
        const point = await js("(()=>{const r=document.querySelector('#composer-candidate-0').getBoundingClientRect();return{x:Math.round(r.x+30),y:Math.round(r.y+15)}})()");
        win.webContents.sendInputEvent({type:"mouseMove",...point}); await settle();
        for (let i=0;i<19;i++) await key("Down");
        assert.equal(await js("document.querySelector('.composer-candidate[aria-selected=true]').id"), "composer-candidate-19");
        assert.equal(await js("(()=>{const r=document.querySelector('#composer-candidate-19').getBoundingClientRect(),v=document.querySelector('.composer-candidate-viewport').getBoundingClientRect();return r.top>=v.top && r.bottom<=v.bottom+1})()"), true);
        assert.equal(await js("window.scrollY"), scroll);
        assert.equal(await js("document.querySelector('.composer-candidates').hasAttribute('data-overflow-below')"), false);
        await key("Down"); assert.equal(await js("document.querySelector('.composer-candidate[aria-selected=true]').id"), "composer-candidate-0");
        assert.equal(await js("document.querySelector('.composer-candidates').hasAttribute('data-overflow-below')"), true);
        win.setSize(1200, 430); await settle();
        assert.equal(await js("document.querySelector('.composer-candidates').getBoundingClientRect().top >= 83"), true);
        await js("document.querySelector('.reference-editor').style.height='160px'"); await settle();
        assert.equal(await js("document.querySelector('.composer-candidates').getBoundingClientRect().top >= 83"), true);
        win.setSize(1200, 900); await settle();
      });
      await step("file selection serializes the path and Enter does not send while picking", async () => {
        await mount(); await type("@销售"); await options(); await key("Enter");
        assert.equal(await draft(), "@销售.md "); assert.equal((await state()).sends.length, 0);
        assert.equal(await js("document.querySelectorAll('[data-file-reference]').length"), 1);
        await key("Enter"); assert.equal((await state()).sends[0].text, "@销售.md");
      });
      await step("directory Tab drills; Enter selects a quoted file without losing spaces", async () => {
        await mount(); await type("@报"); await options(); await key("Tab"); await options();
        assert.equal(await draft(), "@报表/");
        await key("Enter"); assert.equal(await draft(), '@"报表/销售 统计.md" ');
        await mount(); await type("@报"); await options(); await key("Enter");
        assert.equal(await draft(), "@报表/ ");
        await click('[data-folder="true"]'); assert.equal(await js("Boolean(document.querySelector('.file-sidebar'))"), false);
      });
      await step("quotes and skills can be drafted before a model is configured", async () => {
        await mount(); await js("behavior.updateComposer({modelSetup:true}); behavior.quote('Selected text')");
        await type("/office-xl"); await options(); await key("Enter");
        assert.equal(await draft(), "/office-xlsx ");
        assert.equal(await js("document.querySelector('.composer-quotes').textContent"), "Selected text");
        await key("Enter"); assert.equal((await state()).sends.length, 0);
        await js("behavior.updateComposer({modelSetup:false})"); await focus(".reference-editor"); await key("Enter");
        assert.equal((await state()).sends.length, 1);
        assert.match((await state()).sends[0].text, /Selected text[\s\S]*\/office-xlsx/);
      });
      await step("skill suggestions and manually entered names share editable decoration", async () => {
        await mount(); await type("/office-xl"); await options(); await key("Enter");
        assert.equal(await draft(), "/office-xlsx "); assert.equal((await state()).sends.length, 0);
        assert.equal(await js("document.querySelector('[data-skill-reference]')?.textContent"), "/office-xlsx");
        await mount(); await type("请使用 /office-xlsx 做表");
        await waitFor("Boolean(document.querySelector('[data-skill-reference]'))", "manual skill decorated");
        assert.deepEqual(await js("Array.from(document.querySelectorAll('.reference-editor [data-lexical-text]'), el => el.spellcheck)"),
          [true, false, true], "only the skill reference should skip spell checking, not the surrounding text");
        await key("Enter"); assert.equal((await state()).sends[0].text, "请使用 /office-xlsx 做表");
        await mount(); await type("/商品"); await options(); await key("Enter");
        assert.equal(await draft(), "/商品主图-v1 ");
        assert.equal(await js("document.querySelector('[data-skill-reference]')?.textContent"), "/商品主图-v1");
        assert.equal(await js("document.querySelector('.message-reference[title=\"商品主图-v1\"]')?.textContent"), "/商品主图-v1");
        await key("Enter"); assert.equal((await state()).sends[0].text.trim(), "/商品主图-v1");
      });
      await step("file and skill chips open the existing sidebar without changing the draft", async () => {
        await mount(); await type("@销售"); await options(); await key("Enter");
        await click('[data-file-reference]'); await waitFor("document.querySelector('.file-sidebar')?.textContent.includes('Reference preview content')", "file preview");
        assert.equal(await draft(), "@销售.md ");
        await mount(); await type("/office-xlsx ");
        await waitFor("Boolean(document.querySelector('[data-skill-reference]'))", "skill chip");
        await click('[data-skill-reference]'); await waitFor("document.querySelector('.file-sidebar')?.textContent.includes('Reference preview content')", "skill preview");
        assert.equal(await draft(), "/office-xlsx ");
        assert((await state()).calls.some(c => c.input?.ref?.kind === "skill"));
      });
      await step("unknown skills remain prose; deleted files can still be sent and preview shows missing", async () => {
        await mount(); await type("/unknown do it"); await key("Enter");
        assert.equal((await state()).sends[0].text, "/unknown do it");
        await mount(); await type("@missing"); await options(); await key("Enter");
        await click('[data-file-reference]'); await waitFor("Boolean(document.querySelector('.file-failure-panel'))", "missing file empty state");
        await focus('.reference-editor'); await key("Enter"); assert.equal((await state()).sends[0].text, "@missing.txt");
      });
      await step("Escape preserves query, IME does not pick/send, and stale candidates cannot win", async () => {
        await mount(); await type("@报"); await options(); await js("behavior.composeEnter()"); await settle();
        assert.equal((await state()).sends.length, 0); assert.equal(await draft(), "@报");
        await key("Escape"); assert.equal(await draft(), "@报");
        await mount(); await js("behavior.slowCandidates(true)"); await type("@销");
        await key("Enter"); assert.equal((await state()).sends.length, 0);
        await win.webContents.insertText("售"); await settle(); await js("behavior.releaseCandidates()"); await options();
        assert.equal(await draft(), "@销售"); await key("Enter"); assert.equal(await draft(), "@销售.md ");
      });
      await step("atomic file references support undo, redo and plain-text copy", async () => {
        await mount(); await type("@销售"); await options(); await key("Enter");
        await key("z", [mod]); assert.equal(await draft(), "@销售");
        await key("z", [mod, "shift"]); assert.equal(await draft(), "@销售.md ");
        // copy() completes asynchronously in the renderer; slow hosts need more than two frames.
        clipboard.clear();
        await key("a", [mod]); win.webContents.copy();
        for (let frame = 0; frame < 40 && !(await clipboard.readText()); frame++) await settle();
        assert.equal(await clipboard.readText(), "@销售.md ");
        await key("Backspace"); assert.equal(await draft(), "");
      });
      await step("draft session switches and remount keep canonical references and preview actions", async () => {
        await mount(); await type("@销售"); await options(); await key("Enter");
        const owner = await js("document.querySelector('.reference-editor').dataset.session");
        await js("behavior.referenceSession('other-reference-session')"); await settle(); assert.equal(await draft(), "");
        await js(`behavior.referenceSession(${JSON.stringify(owner)})`); await settle(); assert.equal(await draft(), "@销售.md ");
        assert.equal(await js("document.querySelectorAll('[data-file-reference]').length"), 1);
        await click('.message-reference'); await waitFor("Boolean(document.querySelector('.file-sidebar'))", "history file preview");
      });
      await step("single large pastes become removable file references without editing the selection", async () => {
        await mount();
        const paste = async expression => {
          await js(`(() => {
            const data = new DataTransfer(); data.setData("text/plain", ${expression});
            document.querySelector(".reference-editor").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, cancelable: true, bubbles: true }));
          })()`);
          await settle();
        };
        await type("keep draft");
        await key("a", [mod]);
        await paste("'😀'.repeat(5001)");
        const chips = ".input-attachment-draft .input-attachment-file";
        const cardCount = () => js(`document.querySelectorAll('${chips}').length`);
        await waitFor(`Boolean(document.querySelector('${chips}'))`, "pasted text file card");
        const card = await js(`(() => {
          const button = document.querySelector('${chips} .turn-file-chip');
          return { lines: button.innerText.trim().split(/\\s*\\n\\s*/), name: button.querySelector('.file-card-title').textContent };
        })()`);
        assert.deepEqual(card.lines, [card.name, "TXT"]);
        assert.equal(await draft(), "keep draft");
        assert.equal(await js("getSelection().toString()"), "keep draft");
        await paste("'j'.repeat(480581)");
        assert.equal(await cardCount(), 2);
        await click(chips + " .turn-file-chip");
        assert.equal(await js("document.querySelector('dialog:modal pre').textContent"), '😀'.repeat(5001));
        await key("Escape");
        await click(chips + " .input-attachment-remove");
        assert.equal(await cardCount(), 1);
        await click(".conversation-send-button");
        const sent = (await state()).sends.at(-1);
        assert.equal(sent.text, "keep draft");
        assert.equal(sent.attachments.length, 1);
        assert.equal(sent.attachments[0].media_type, "text/plain");
        assert.match(sent.attachments[0].name, / 2\.txt$/);
        assert.equal(sent.attachments[0].size_bytes, 480581);
        await mount(); await focus(".reference-editor");
        await paste("'😀'.repeat(5000)");
        for (let i = 0; i < 2; i++) await paste("'a'.repeat(2000)");
        assert.equal(Array.from(await draft()).length, 9000);
        assert.equal(await cardCount(), 0);
        await paste("'b'.repeat(2000)");
        assert.equal(Array.from(await draft()).length, 11000);
        assert.equal(await cardCount(), 0);
        await key("a", [mod]); await paste("'replacement'");
        assert.equal(await draft(), "replacement");
      });
      await step("long plain drafts stay editable and emails/paths do not trigger menus", async () => {
        await mount(); await type("a@b.test /usr/bin 5/8"); assert.equal(await js("Boolean(document.querySelector('.composer-candidates'))"), false);
        await mount(); await type("文".repeat(460000)); await win.webContents.insertText("y"); await settle();
        assert.equal((await draft()).length, 460001);
        await key("Enter");
        const sent = (await state()).sends.at(-1);
        assert.equal(sent.text, "文".repeat(460000) + "y");
        assert.equal(sent.attachments.length, 0);
      });
      await step("narrow/dark layouts retain candidate actions and file chip ellipsis", async () => {
        await mount(); win.setSize(420, 650); await js("document.documentElement.dataset.theme='dark'"); await type("@报"); await options();
        assert.equal(await js("document.querySelector('.composer-candidates').getBoundingClientRect().right <= innerWidth && document.querySelector('.composer-candidates').getBoundingClientRect().top >= 0"), true);
        const captureDir = process.env.LXE_COMPOSER_CAPTURE_DIR;
        if (captureDir) { require('node:fs').mkdirSync(captureDir,{recursive:true}); require('node:fs').writeFileSync(require('node:path').join(captureDir,'composer-reference-menu-fixture-dark.png'),(await win.webContents.capturePage()).toPNG()); }
        await key("Tab"); await options(); await key("Enter"); assert.equal(await draft(), '@"报表/销售 统计.md" ');
        const dir = process.env.LXE_COMPOSER_CAPTURE_DIR;
        if (dir) { require('node:fs').mkdirSync(dir,{recursive:true}); require('node:fs').writeFileSync(require('node:path').join(dir,'composer-reference-fixture-dark.png'),(await win.webContents.capturePage()).toPNG()); }
        if (dir) {
          // Optional visual review of real reference nodes alongside ordinary text.
          win.setSize(1000, 650); await mount(); await type("@报"); await options(); await key("Enter");
          await win.webContents.insertText("/office-xlsx 测试文本");
          await waitFor("Boolean(document.querySelector('[data-skill-reference]'))", "reference appearance fixture");
          for (const theme of ["dark", "light"]) {
            await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
            await js("document.fonts.ready.then(() => undefined)"); await settle();
            const bounds = await js("document.querySelector('.conversation-composer').getBoundingClientRect().toJSON()");
            require('node:fs').writeFileSync(require('node:path').join(dir, `composer-reference-appearance-fixture-${theme}.png`), (await win.webContents.capturePage({ x: Math.floor(bounds.x), y: Math.floor(bounds.y), width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) })).toPNG());
          }
        }
      });
    } else if (suite === "readiness") {
      for (const [section, expected] of [
        ["workbench", ["sessions.list", "skills.list"]],
        ["activity", ["sessions.list", "stats.summary", "stats.models"]],
        ["sessions", ["sessions.list", "models.current", "models.list", "sessions.create"]],
      ]) {
        await step(`${section}: both runtime processes gate requests and recovery loads data`, async () => {
          await load(`?app=1&section=${section}`);
          await waitFor("Boolean(document.querySelector('[data-lxe-root-state=ready]'))", "actual app mounted");
          const rpc = async () => (await state()).calls.filter(call => call.operation.includes("."));
          await delay(100); assert.deepEqual(await rpc(), [], "starting runtime");
          await js("behavior.setHealth({gateway:'ready',agent_cli:'starting'})"); await settle(); await delay(100);
          assert.deepEqual(await rpc(), [], "Agent CLI still starting");
          await js("behavior.setHealth({gateway:'starting',agent_cli:'ready'})"); await settle(); await delay(100);
          assert.deepEqual(await rpc(), [], "Gateway still starting");
          await js("behavior.setHealth({gateway:'ready',agent_cli:'ready'})");
          await waitFor(`${JSON.stringify(expected)}.every(operation => behavior.state().calls.some(call => call.operation === operation))`, "ready queries execute");
          await settle();
          const calls = await rpc();
          assert.ok(!calls.some(call => call.operation === "channels.health"), "no global channel polling after recovery");
          assert.ok(!calls.some(call => call.operation === "models.current" && !call.input.session_id), "no global model lookup after recovery");
          assert.equal(await js("Boolean(document.querySelector('[data-lxe-root-state=fatal]'))"), false);
        });
      }
      await step("real settings dialog restores focus to its sidebar trigger", async () => {
        await click(".sidebar-settings-button");
        assert.equal(await js("document.querySelector('.desktop-settings-modal').contains(document.activeElement)"), true);
        win.webContents.sendInputEvent({ type: "mouseDown", x: 3, y: 45, button: "left", clickCount: 1 });
        win.webContents.sendInputEvent({ type: "mouseUp", x: 3, y: 45, button: "left", clickCount: 1 });
        await settle();
        assert.equal(await js("!!document.querySelector('dialog:modal.desktop-settings-modal')"), true);
        await key("Escape");
        assert.equal(await js("Boolean(document.querySelector('.desktop-settings-modal:modal, .desktop-settings-modal:not([inert])'))"), false);
        assert.equal(await js("document.activeElement.matches('.sidebar-settings-button')"), true);
        await waitFor("!document.querySelector('.desktop-settings-modal')", "settings unmounted after fading");
      });
      await step("only media credentials leave the draft intact while a chat key is added", async () => {
        await load("?app=1&complete=false&section=sessions&media=1");
        await click(".desktop-onboarding-actions [data-variant=ghost]");
        await click(".session-new-button");
        const editor = "document.querySelector('.reference-editor')";
        await waitFor(`${editor}?.dataset.placeholder === 'Starting…'`, "starting after skipping");
        await js("behavior.setHealth({gateway:'ready',agent_cli:'ready'})");
        await waitFor(`${editor}?.isContentEditable && document.querySelector('.conversation-compose-trailing .conversation-model-trigger')?.textContent === 'Set up a model'`, "media-only draft");
        assert.equal(await js(`${editor}.dataset.placeholder`), "Set up a chat model to start chatting");
        await js("behavior.chooseFile('keep.txt')");
        await click(".conversation-attach-button");
        await waitFor("document.querySelector('.input-attachment-draft')?.textContent.includes('keep.txt')", "attachment");
        await type("Keep me");
        await realClick(".conversation-compose-trailing .conversation-model-trigger");
        await realClick("[role=menu]:popover-open [role=menuitem]", "Set up your own API key");
        await waitFor("document.querySelector('.desktop-credential-row')", "provider settings");
        assert.equal(await js("document.querySelectorAll('[data-provider=openai]').length"), 1);
        assert.equal(await js("document.querySelector('[data-provider=openai]').textContent.includes('Image generation')"), true);
        const mediaStatus = await js(`Object.fromEntries([...document.querySelectorAll('.desktop-media-list .desktop-setting-row')]
          .map(row => [row.querySelector('strong').textContent, row.querySelector('.desktop-media-status .ui-badge').textContent]))`);
        assert.equal(mediaStatus["Image generation · Seedream 5.5"], "Personal key");
        assert.equal(mediaStatus["Image generation · GPT Image 2.6"], "No key configured");
        assert.equal(await js("document.querySelectorAll('.desktop-media-list select, .desktop-media-status button').length"), 0);
        assert.equal(await js("document.querySelector('[data-provider=bailian]').closest('section').ariaLabel"), "Image and video generation");
        await click("[data-provider=deepseek] button");
        await focus(".desktop-credential-editor input");
        await win.webContents.insertText("fixture-only");
        await js(`window.lxe.desktop.saveLocalModelCredential = async () => {
          behavior.enableModel("current");
          return window.lxe.desktop.getSetupState();
        };void 0`);
        await click(".desktop-credential-editor [type=submit]");
        await waitFor("!document.querySelector('.desktop-credential-editor [type=submit]')", "chat key saved");
        await key("Escape");
        await waitFor("document.querySelector('.conversation-send-button')?.disabled === false", "chat is ready");
        assert.equal(await js(`${editor}.textContent`), "Keep me");
        assert.match(await js("document.querySelector('.input-attachment-draft').textContent"), /keep.txt/);
      });
      await step("skipping onboarding offers setup in the model picker and preserves a draft until a model is ready", async () => {
        await load("?app=1&complete=false&section=sessions");
        await waitFor("Boolean(document.querySelector('.desktop-onboarding-actions [data-variant=ghost]'))", "onboarding skip");
        await click(".desktop-onboarding-actions [data-variant=ghost]");
        await click(".session-new-button");
        await waitFor("Boolean(document.querySelector('.reference-editor'))", "conversation after skipping");
        assert.equal(await js("(document.querySelector('.reference-editor').contentEditable === 'false')"), true);
        const picker = ".conversation-compose-trailing .conversation-model-trigger";
        const trigger = `document.querySelector('${picker}')`;
        const editor = "document.querySelector('.reference-editor')";
        const sendDisabled = "document.querySelector('.conversation-send-button').disabled";
        assert.equal(await js(`${editor}.dataset.placeholder`), "Starting…");
        assert.equal(await js(`${trigger}.disabled`), true);
        assert.deepEqual((await state()).calls.filter(call => call.operation.includes(".")), []);
        await js("behavior.setHealth({gateway:'ready',agent_cli:'ready'})");
        await waitFor(`${trigger}?.textContent === 'Set up a model' && ${editor}?.isContentEditable && ${editor}.dataset.session !== 'draft:0'`, "model setup ready");
        assert.equal(await js(`${editor}.dataset.placeholder`), "Set up a model to start chatting");
        assert.equal(await js("!!document.querySelector('.conversation-model-setup, .conversation-thinking-picker')"), false);
        await js("behavior.chooseFile('draft.txt')");
        await click(".conversation-attach-button");
        await waitFor("document.querySelector('.input-attachment-draft')?.textContent.includes('draft.txt')", "attach before model setup");
        await type("Keep my draft");
        assert.equal(await js(sendDisabled), true);
        await key("Enter");
        assert.equal((await state()).calls.some(call => call.operation === "sessions.send"), false);
        for (const [action, heading] of [["Sign in to use cloud models", "Account & Cloud"], ["Set up your own API key", "Models & balance"]]) {
          await realClick(picker);
          await waitFor("document.querySelector('[role=menu]:popover-open .ui-menu-label')?.textContent === 'No models available'", "setup menu");
          await realClick("[role=menu]:popover-open [role=menuitem]", action);
          await waitFor(`document.querySelector('.desktop-settings-content h3')?.textContent === ${JSON.stringify(heading)}`, heading);
          await key("Escape");
          assert.equal(await js(`document.activeElement === ${trigger}`), true);
          assert.equal(await js(`${editor}.textContent`), "Keep my draft");
        }
        await js("behavior.enableModel('alternative')");
        await waitFor(`${trigger}?.textContent === 'Choose a model' && !${trigger}.disabled`, "switch to a configured alternative");
        assert.equal(await js(sendDisabled), true);
        await js("behavior.enableModel('current')");
        await waitFor(`${trigger}?.textContent === 'fixture-model' && !${sendDisabled}`, "configured model enables send");
        assert.equal(await js(`${editor}.textContent`), "Keep my draft");
        assert.match(await js("document.querySelector('.input-attachment-draft').textContent"), /draft.txt/);
        assert.equal(await js("!!document.querySelector('.conversation-thinking-picker')"), true);
        await click(".tab-activity");
        await waitFor("document.querySelector('.usage-summary-value strong')?.textContent === '134.4K'", "usage statistics after runtime recovery");
      });
    } else if (suite === "sidebar") {
      const sidebarQuery = "?app=1&workspaces=1&section=sessions";
      const rect = selector => js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}})()`);
      const move = (x, y) => win.webContents.sendInputEvent({ type: "mouseMove", x: Math.round(x), y: Math.round(y) });
      const expanded = () => js("document.querySelector('.app-sidebar').classList.contains('is-expanded')");
      // Hit-test the exposed corner, not just border-radius: a square child
      // background can otherwise paint over a correctly rounded parent.
      const assertCorner = async (selector, rounded, label) => {
        const { left, top } = await rect(selector);
        // Ignore drawer overlays and the Windows caption's transparent pointer
        // corridor; neither paints the canvas corner beneath the hovering list.
        const inside = (x, y) => js(`document.elementsFromPoint(${left + x}, ${top + y}).some(el => !el.closest(".sidebar-dismiss, .app-sidebar, .sidebar-window-controls") && document.querySelector(${JSON.stringify(selector)}).contains(el))`);
        assert.equal(await inside(1, 1), !rounded, `${label}: corner cutout`);
        assert.equal(await inside(16, 16), true, `${label}: canvas inside corner`);
      };
      await load(sidebarQuery + "&clock=scrollbar");
      await waitFor("document.querySelectorAll('.workspace-group').length === 3", "workspace list ready");
      const railWidth = (await rect(".app-navigation")).width;
      await step("navigation is separate from the workspace list and preserves its expansion", async () => {
        assert.equal(await js("document.querySelectorAll('.app-navigation nav button').length"), 5);
        assert.equal(await js("document.querySelectorAll('.app-sidebar .session-new-button + .tab-workbench').length"), 1);
        assert.equal(railWidth, 48);
        assert.equal((await rect(".app-sidebar")).top, (await rect(".app-content-frame")).top + 1);
        assert.equal((await rect(".app-sidebar")).left, railWidth + 1);
        assert.equal((await rect(".app-sidebar")).width, 230);
        assert.equal(await js("document.querySelector('.sidebar-resizer').ariaValueMin"), "230");
        assert.equal((await rect(".main-panel")).left, railWidth + 1 + 230);
        const workspaceScroll = await rect(".workspace-index-scroll");
        const workbench = await rect(".app-sidebar .tab-workbench");
        assert.equal((await rect(".workspace-group-header")).top - workbench.bottom, 20, "workspace groups start 20px below Workbench");
        const sidebar = await rect(".app-sidebar");
        const bottomInset = await js("(()=>{const style=getComputedStyle(document.querySelector('.app-sidebar'));return parseFloat(style.paddingBottom)+parseFloat(style.borderBottomWidth)})()");
        assert.ok(workspaceScroll.height > 0);
        assert.ok(Math.abs(workspaceScroll.bottom - (sidebar.bottom - bottomInset)) < 1,
          `workspace list fills the space below its controls: ${JSON.stringify({ workspaceScroll, sidebar, bottomInset })}`);
        await click(".tab-workbench");
        assert.equal(await js("document.querySelector('.tab-workbench').getAttribute('aria-current')"), "page");
        assert.equal(await js("document.querySelector('.app-sidebar').inert"), false);
        assert.equal(await js("document.querySelectorAll('.app-sidebar [aria-current=page]').length"), 1);
        await click(".tab-sessions");
        assert.equal(await expanded(), true);
      });
      await require("./sidebar-context.cjs")({win, js, step, load, waitFor, click, settle, delay, rect, move, railWidth, resizeContent, waitForSidebar});
      await step("collapsing hides all Home shortcuts while primary navigation and settings remain usable", async () => {
        await click(".sidebar-toggle-button"); await waitForSidebar("collapsed");
        assert.equal(await js("document.querySelector('.app-sidebar').inert"), true);
        assert.equal((await rect(".main-panel")).left, railWidth + 1);
        assert.equal(await js("document.querySelectorAll('.app-navigation .tab-workbench').length"), 0);
        assert.equal(await js("document.querySelector('.app-sidebar .tab-workbench').checkVisibility({ visibilityProperty: true })"), false);
        await click(".tab-automations");
        await click(".tab-sessions");
        assert.equal(await expanded(), false);
        await click(".sidebar-settings-button");
        assert.equal(await js("document.querySelector('.desktop-settings-modal').contains(document.activeElement)"), true);
        await key("Escape");
        assert.equal(await js("document.activeElement.matches('.sidebar-settings-button')"), true);
        const rail = await rect(".app-navigation"), settings = await rect(".sidebar-settings-button");
        assert.ok(settings.left >= rail.left && settings.right <= rail.right);
        await js("window.lxe.desktop.getUpdateState=async()=>({phase:'ready'});undefined");
        await waitFor("Boolean(document.querySelector('.lxe-update-button.is-ready'))", "update available");
        const update = await rect(".lxe-update-button");
        move(update.left + 10, update.top + 10);
        await waitFor("document.querySelector('.lxe-update-button.is-ready:hover')?.getAnimations().length === 0", "update button hovered");
        assert.ok((await rect(".lxe-update-button")).right <= rail.right, "update control fits the rail on hover");
        assert.equal(await js("getComputedStyle(document.querySelector('.lxe-update-label')).display"), "none");
        // Pointerdown dismisses the rail tooltip. A synthetic click alone leaves its
        // hover timer armed, so the next Escape can dismiss the tooltip instead.
        await realClick(".lxe-update-button");
        await waitFor("document.querySelector('.lxe-update-dialog:modal')?.contains(document.activeElement)", "rail update focused");
        await key("Escape");
        await waitFor("!document.querySelector('dialog:modal')", "rail update closed");
        await click(".sidebar-settings-button");
        await click(".desktop-settings-nav-item[data-section=about]");
        await waitFor("document.querySelector('.desktop-settings-modal .lxe-update-manual-button')?.textContent", "settings update control");
        await click(".desktop-settings-modal .lxe-update-manual-button");
        assert.equal(await js("document.querySelectorAll('dialog:modal').length"), 2);
        await key("Escape");
        assert.equal(await js("document.querySelectorAll('dialog:modal').length"), 1);
        assert.equal(await js("document.activeElement.matches('.desktop-settings-modal .lxe-update-manual-button')"), true);
        await key("Escape");
        await js("window.lxe.desktop.getUpdateState=async()=>({phase:'unsupported'});undefined");
      });
      await step("hover peek and search are usable without shifting the main content", async () => {
        move(800, 400); await settle();
        const toggle = await rect(".sidebar-toggle-button");
        move(toggle.left + 10, toggle.top + 10);
        await waitForSidebar("peek");
        assert.equal((await rect(".main-panel")).left, railWidth + 1);
        assert.equal(await js("getComputedStyle(document.querySelector('.sidebar-window-controls'), '::after').backgroundColor"), "rgba(0, 0, 0, 0)",
          "the pointer corridor must remain transparent");
        await assertCorner(".app-content-frame", true, "hover peek keeps the chat corner");
        const search = await rect(".sidebar-search-button");
        move(search.left + 10, search.top + 10);
        await click(".sidebar-search-button");
        await waitFor("document.activeElement.matches('.search-box input')", "search focused in peek");
        await win.webContents.insertText("Archived project"); await settle();
        await waitFor("document.querySelector('.session-workspace-result')?.textContent === '/fixture/archive'", "search works in peek");
        // The pointer still rests on Search, so its hover tooltip opens on top of the peek.
        // Each Escape closes one layer: the tooltip first, then the peek.
        await waitFor("document.querySelector('.ui-tooltip:popover-open')?.textContent === 'Search sessions'", "search tooltip");
        await focus(".sidebar-toggle-button"); await key("Escape");
        assert.deepEqual(await js("[!!document.querySelector('.ui-tooltip:popover-open'), document.querySelector('.app-sidebar').classList.contains('is-peek')]"),
          [false, true], "the first Escape closes only the tooltip");
        await key("Escape");
        await waitFor("document.querySelector('.app-sidebar').inert", "the second Escape closes the peek");
      });
      await step("dragged list width and expansion persist across reload independently of the rail", async () => {
        move(800, 400); await waitForSidebar("collapsed");
        await click(".sidebar-toggle-button"); await waitForSidebar("expanded");
        const handle = await rect(".sidebar-resizer"), before = await rect(".app-sidebar");
        const x = Math.round(handle.left + handle.width / 2);
        move(x, 300);
        win.webContents.sendInputEvent({ type: "mouseDown", button: "left", x, y: 300, clickCount: 1 });
        await settle();
        win.webContents.sendInputEvent({ type: "mouseMove", button: "left", modifiers: ["leftButtonDown"], x: x + 60, y: 300 });
        await settle();
        win.webContents.sendInputEvent({ type: "mouseUp", button: "left", x: x + 60, y: 300, clickCount: 1 });
        await settle();
        assert.equal(await js("Number(localStorage.getItem('lxe.dashboard.sidebar.width'))"), Math.round(before.width + 60),
          JSON.stringify({ handle, before, after: await rect(".app-sidebar") }));
        await load(sidebarQuery);
        await waitFor("document.querySelectorAll('.workspace-group').length === 3", "reloaded list");
        await waitFor(`document.querySelector('.main-panel').getBoundingClientRect().left === ${railWidth + 1 + before.width + 60}`, "restored width animation completed");
        assert.equal(await expanded(), true);
        assert.equal((await rect(".app-sidebar")).width, before.width + 60);
        assert.equal((await rect(".main-panel")).left, railWidth + 1 + before.width + 60);
        await focus(".sidebar-resizer"); await key("Left");
        assert.equal(await js("Number(localStorage.getItem('lxe.dashboard.sidebar.width'))"), before.width + 50);
      });
      await step("narrow windows use a dismissible drawer while keeping the rail accessible", async () => {
        await resizeContent(800, 900);
        assert.equal((await rect(".main-panel")).left, railWidth + 1);
        await assertCorner(".app-content-frame", true, "narrow chat behind drawer");
        assert.equal(await js("getComputedStyle(document.querySelector('.sidebar-dismiss')).display"), "block");
        const panel = await rect(".app-sidebar");
        assert.ok(panel.left > railWidth && panel.right < 800);
        await click(".sidebar-dismiss"); await waitForSidebar("collapsed");
        assert.equal(await expanded(), false);
        assert.equal(await js("document.documentElement.scrollWidth > innerWidth"), false);
        await click(".sidebar-toggle-button"); await waitForSidebar("expanded");
        await click(".app-sidebar .tab-workbench"); await waitForSidebar("collapsed");
        assert.equal(await js("document.querySelector('.app-navigation [aria-current=page]').matches('.tab-sessions')"), true);
        assert.equal(await js("document.querySelectorAll('.app-navigation .tab-workbench').length"), 0);
        await click(".tab-sessions");
        await resizeContent(1200, 900);
      });
      await step("both desktop title-bar layouts keep controls and list clear in either theme", async () => {
        for (const platform of ["darwin", "win32"]) {
          await load(sidebarQuery + "&platform=" + platform);
          await waitFor("Boolean(document.querySelector('.conversation-header'))", "caption mounted");
          for (const theme of ["dark", "light"]) {
            await js(`document.documentElement.dataset.theme='${theme}'`);
            for (const open of [false, true]) {
              if (await expanded() !== open) await click(".sidebar-toggle-button");
              await waitForSidebar(open ? "expanded" : "collapsed");
              const toggle = await rect(".sidebar-toggle-button"), title = await rect(".conversation-header-copy");
              assert.ok(platform === "win32" ? title.top >= 40 : title.left >= toggle.right, `${platform} ${theme} ${open}: title avoids toggle`);
              const railButton = await rect(".navigation-rail-button");
              assert.equal(railButton.left, 4);
              assert.equal(railWidth - railButton.right, 4);
              assert.equal(railButton.top, (await rect(".app-content-frame")).top + 6);
              assert.equal(await js("getComputedStyle(document.querySelector('.sidebar-toggle-button')).webkitAppRegion"), "no-drag");
              if (platform === "darwin") {
                const strip = await rect(".desktop-window-drag-region");
                assert.equal(strip.height, 38);
                assert.equal(toggle.top, strip.bottom - toggle.bottom, "toggle is centered in the caption");
                assert.equal(strip.left, 0);
                assert.equal(strip.right, await js("innerWidth"));
                assert.equal(strip.bottom, (await rect(".app-content-frame")).top);
                assert.equal(await js("getComputedStyle(document.querySelector('.desktop-window-drag-region')).webkitAppRegion"), "drag");
                assert.equal(await js("getComputedStyle(document.querySelector('.conversation-header')).webkitAppRegion"), "none");
                assert.equal(await js("getComputedStyle(document.querySelector('.conversation-header button')).webkitAppRegion"), "no-drag");
              }
              if (platform === "win32") {
                assert.equal((await rect(".main-panel")).top, 41);
                assert.equal((await rect(".app-navigation")).top, 40);
                assert.ok((await rect(".conversation-header-actions")).right > 1200 - 138);
              }
              const body = await rect(".conversation-body"), header = await rect(".conversation-header");
              assert.ok(Math.abs(body.top - header.bottom) <= 1.02, "chat canvas begins below its caption");
              await assertCorner(".app-content-frame", true, `${platform} ${theme} chat ${open}`);
              if (!open) { await click(".sidebar-toggle-button"); await waitForSidebar("expanded"); }
              await click(".app-sidebar .tab-workbench");
              if (!open) { await click(".sidebar-toggle-button"); await waitForSidebar("collapsed"); }
              await assertCorner(".app-content-frame", true, `${platform} ${theme} workbench ${open}`);
              await click(".tab-sessions");
              if (open) {
                const sidebar = await rect(".app-sidebar"), resize = await rect(".sidebar-resizer");
                assert.ok(Math.abs(resize.top - sidebar.top) < 0.02, `${platform}: resize starts below caption`);
                assert.ok(Math.abs(resize.bottom - sidebar.bottom) < 0.02);
                if (platform === "darwin") {
                  assert.ok(Math.abs((await rect(".conversation-header")).bottom - sidebar.top) <= 1.02, "chat header meets sidebar edge");
                  assert.equal(await js(`document.elementFromPoint(${resize.left + resize.width / 2}, ${sidebar.top / 2})?.closest('.sidebar-resizer') !== null`), false, "caption must not become a sidebar resize target");
                  await click(".tab-workbench");
                  assert.ok(Math.abs((await rect(".content-panel")).top - sidebar.top) < 0.02, "workbench canvas meets the same caption edge");
                  await click(".tab-sessions");
                }
              }
            }
          }
        }

        if (process.env.LXE_SIDEBAR_SCREENSHOT) {
          await load(sidebarQuery + "&language=zh");
          await waitFor("document.querySelectorAll('.workspace-group').length === 3", "preview loaded");
          await click('.workspace-group[data-workspace-directory="/fixture/shop"] .workspace-group-toggle');
          await waitFor("document.querySelectorAll('.session-index-item').length > 10", "preview sessions");
          await js("document.documentElement.dataset.theme='dark'"); await delay(250);
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
          await js("document.documentElement.dataset.theme='light'"); await delay(250);
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT.replace(/\.png$/, "-light.png"), (await win.webContents.capturePage()).toPNG());
          await click(".sidebar-toggle-button"); await delay(220);
          await js("document.documentElement.dataset.theme='dark'"); await delay(250);
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT.replace(/\.png$/, "-collapsed.png"), (await win.webContents.capturePage()).toPNG());
          await js("document.documentElement.dataset.theme='light'"); await delay(250);
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT.replace(/\.png$/, "-collapsed-light.png"), (await win.webContents.capturePage()).toPNG());
          await click(".sidebar-toggle-button");
          await click(".tab-capabilities"); await delay(250);
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT.replace(/\.png$/, "-capabilities.png"), (await win.webContents.capturePage()).toPNG());
          await js("document.documentElement.dataset.theme='light'"); await delay(250);
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT.replace(/\.png$/, "-capabilities-light.png"), (await win.webContents.capturePage()).toPNG());
          await click(".tab-sessions"); await click(".app-sidebar .tab-workbench"); await delay(250);
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT.replace(/\.png$/, "-workbench.png"), (await win.webContents.capturePage()).toPNG());
          await js("document.documentElement.dataset.theme='dark'"); await settle();
          const shortcuts = await rect(".sidebar-shortcuts");
          move(shortcuts.left + 20, shortcuts.top + 16);
          await waitFor(`(() => {
            const chat = document.querySelector('.session-new-button:hover');
            return chat && getComputedStyle(chat).backgroundColor !== "rgba(0, 0, 0, 0)" && !chat.getAnimations().length;
          })()`, "hover New chat while Workbench is selected");
          await settle();
          const preview = await win.webContents.capturePage({ x: Math.floor(shortcuts.left) - 6, y: Math.floor(shortcuts.top) - 6,
            width: Math.ceil(shortcuts.width) + 12, height: Math.ceil(shortcuts.height) + 12 });
          require("node:fs").writeFileSync(process.env.LXE_SIDEBAR_SCREENSHOT.replace(/\.png$/, "-workbench-hover.png"), preview.toPNG());
        }
      });
    } else if (suite === "windows-titlebar" || suite === "windows-menu") {
      await require("./titlebar-contracts.cjs")({suite,win,js,step,load,waitFor,click,key,focus,settle,delay,waitForSidebar});
    } else if (suite === "workspaces") {
      await load("?app=1&workspaces=1&section=sessions");
      await waitFor("document.querySelectorAll('.workspace-group').length === 3", "workspace groups");
      const shop = '.workspace-group[data-workspace-directory="/fixture/shop"]';
      const group = directory => '.workspace-group[data-workspace-directory=' + JSON.stringify(directory) + ']';
      const addFolder = async () => {
        await waitFor('document.querySelector(".conversation-workspace-trigger")?.disabled === false', 'new chat workspace selector');
        await click('.conversation-workspace-trigger');
        await click('.conversation-workspace-add');
      };
      const expanded = directory => js('document.querySelector(' + JSON.stringify(group(directory) + ' .workspace-group-toggle') + ').getAttribute("aria-expanded")');
      const label = directory => js('document.querySelector(' + JSON.stringify(group(directory) + ' .workspace-group-toggle > span') + ').textContent');
      const beginRename = async directory => {
        await click(group(directory) + ' .workspace-actions-trigger');
        await key('Enter');
        await waitFor('document.activeElement?.id === "workspace-display-name"', 'rename input focused');
      };
      const enterName = async name => {
        await focus('#workspace-display-name');
        await js('document.querySelector("#workspace-display-name").select()');
        await key('Backspace');
        if (name) await win.webContents.insertText(name);
        await click('.workspace-rename-dialog button[type="submit"]');
      };
      await step("all workspaces are discoverable and expanded groups page independently", async () => {
        assert.match(await js("document.querySelector('.workspace-index').textContent"), /archive/);
        assert.equal((await state()).calls.some(call => call.operation === "sessions.list" && call.input.workspace_id === "/fixture/shop"), false);
        await click(shop + " .workspace-group-toggle");
        await waitFor(`document.querySelectorAll('${shop} .session-index-item').length === 10`, "first shop page");
        assert.match(await js(`document.querySelector('${shop}').textContent`), /Pinned/);
        await click(shop + " .workspace-load-more");
        await waitFor(`document.querySelectorAll('${shop} .session-index-item').length === 20`, "second shop page");
        await click(shop + " .workspace-load-more");
        await waitFor(`document.querySelectorAll('${shop} .session-index-item').length === 23`, "last shop page");
        assert.equal(await js(`document.querySelector('${shop}').textContent.includes('Default chat')`), false);
      });
      await step("group new chat creates a blank in its directory without sending", async () => {
        await click(shop + " .workspace-group-header > button:last-child");
        await waitFor("Boolean(document.querySelector('.conversation-workspace-trigger'))", "draft directory selector");
        assert.equal(await js("document.querySelector('.conversation-workspace-trigger').value"), "/fixture/shop");
        await type("Prepare the project report");
        assert.equal((await state()).calls.filter(call => call.operation === "sessions.send").length, 0);
        if (process.env.LXE_WORKSPACE_SCREENSHOT) {
          require("node:fs").writeFileSync(process.env.LXE_WORKSPACE_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
        }
      });
      await step("cancel, choose and failed send preserve the draft and actual directory", async () => {
        await js("behavior.chooseDirectory(null)");
        await addFolder();
        assert.equal(await js("(sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session) || '')"), "Prepare the project report");
        assert.equal(await js("document.querySelector('.conversation-workspace-trigger').value"), "/fixture/shop");
        await js('behavior.chooseDirectory("D:\\\\资料\\\\采购")');
        await addFolder();
        const selected = await js("document.querySelector('.conversation-workspace-trigger').value");
        assert.equal(selected, "D:\\资料\\采购");
        assert.equal(await js("document.querySelector('.conversation-workspace-trigger').title"), selected, "chip shows the chosen path on hover");
        assert.equal(await js("document.querySelector('.conversation-title-trigger, .conversation-header .workspace-open-split')"), null, "new conversation has no title menu");
        await js("behavior.failWorkspaceSend(true)");
        await focus(".reference-editor"); await key("Enter");
        await waitFor("document.body.textContent.includes('EACCES: fixture directory denied')", "actual failure displayed");
        const sent = (await state()).calls.findLast(call => call.operation === "sessions.send").input;
        assert.equal(sent.directory, undefined);
        assert.equal((await state()).sessions.find(row => row.session_id === sent.session_id).workspace.directory, selected);
        assert.equal(await js("(sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session) || '')"), "Prepare the project report");
        assert.equal(await js("document.querySelector('.conversation-workspace-trigger').disabled"), false);
      });
      await step("pending first send locks its directory and a late reply cannot switch a newer draft", async () => {
        await click(group("/fixture/default") + " .workspace-group-header > button:last-child");
        await js("behavior.failWorkspaceSend(false); behavior.holdWorkspaceSend(true)");
        await type("Shared default task"); await key("Enter");
        await waitFor("document.querySelector('.conversation-workspace-trigger').disabled", "directory locked");
        const sent = (await state()).calls.findLast(call => call.operation === "sessions.send").input;
        assert.equal((await state()).sessions.find(row => row.session_id === sent.session_id).workspace.directory, "/fixture/default");
        await click(shop + " .workspace-group-header > button:last-child");
        await js("behavior.releaseWorkspaceSend()");
        await settle();
        await waitFor("Boolean(document.querySelector('.conversation-workspace-trigger')) && document.querySelector('.conversation-workspace-trigger').value === '/fixture/shop'", "new draft retained");
        assert.equal(await js("(sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session) || '')"), "");
      });
      await step("global search labels the directory and an existing chat cannot change it", async () => {
        await click(".sidebar-search-button");
        await focus(".search-box input"); await win.webContents.insertText("Archived project"); await settle();
        await waitFor("document.querySelector('.session-workspace-result')?.textContent === '/fixture/archive'", "search directory label");
        await click(".session-index-open");
        await click(".conversation-title-trigger");
        await waitFor("document.querySelector('.conversation-title-menu [aria-haspopup=menu]')?.title === '/fixture/archive'", "existing chat directory");
        assert.equal(await js("Boolean(document.querySelector('.conversation-workspace-trigger'))"), false);
        await click(".conversation-title-menu [aria-haspopup=menu]");
        await click(".workspace-open-menu [role=menuitem]");
        assert.equal((await state()).calls.findLast(call => call.operation === "openWorkspace").input, "/fixture/archive");
        assert.equal(await js("!!document.querySelector('.conversation-title-menu:popover-open')"), false);
      });
      await step('selected empty directories retain a blank and survive reload without history entries', async () => {
        await click('.session-search-close');
        await js('behavior.chooseDirectory("/fixture/empty")');
        const sends = (await state()).calls.filter(call => call.operation === 'sessions.send').length;
        await click('.session-new-button');
        await addFolder();
        await waitFor('document.querySelector(".conversation-workspace-trigger")?.value === "/fixture/empty"', 'registered draft');
        assert.equal((await state()).calls.filter(call => call.operation === 'sessions.send').length, sends);
        assert.match(await js('document.querySelector(' + JSON.stringify(group('/fixture/empty')) + ').textContent'), /New chat/);
        await load('?app=1&workspaces=1&section=sessions');
        await waitFor('Boolean(document.querySelector(' + JSON.stringify(group('/fixture/empty')) + '))', 'empty registration after reload');
        assert.equal(await expanded('/fixture/empty'), 'true');
      });
      await step('rename failure keeps input, retry updates sidebar and selector while preserving the conversation directory', async () => {
        await beginRename('/fixture/archive');
        await js('behavior.failRename(true)');
        await enterName('  采购项目  ');
        await waitFor('document.querySelector(".workspace-rename-dialog [role=alert]")?.textContent.includes("SQLITE_READONLY")', 'actual rename failure');
        assert.equal(await js('document.querySelector("#workspace-display-name").value'), '  采购项目  ');
        await js('behavior.failRename(false)');
        await click('.workspace-rename-dialog button[type="submit"]');
        await waitFor('!document.querySelector(".workspace-rename-dialog")', 'rename saved');
        assert.equal(await label('/fixture/archive'), '采购项目');
        if (await expanded('/fixture/archive') !== 'true') await click(group('/fixture/archive') + ' .workspace-group-toggle');
        await click(group('/fixture/archive') + ' .session-index-open');
        await click(".conversation-title-trigger");
        await waitFor("document.querySelector('.conversation-title-menu [aria-haspopup=menu]')?.title === '/fixture/archive'", 'conversation retains directory after rename');
        await key("Escape");
        await click(group('/fixture/archive') + ' .workspace-group-header > button:last-child');
        assert.equal(await js('document.querySelector(".conversation-workspace-name").textContent'), '采购项目');
        await beginRename('/fixture/archive'); await enterName('');
        await waitFor('!document.querySelector(".workspace-rename-dialog")', 'reset saved');
        assert.equal(await label('/fixture/archive'), 'archive');
        assert.equal(await js('document.querySelector(".conversation-workspace-name").textContent'), 'archive');
      });
      await step('default aliases, duplicate names and default-directory changes remain distinct', async () => {
        await beginRename('/fixture/default'); await enterName('日常工作');
        await waitFor('!document.querySelector(".workspace-rename-dialog")', 'default renamed');
        assert.equal(await label('/fixture/default'), '日常工作');
        assert.equal(await js('document.querySelector(' + JSON.stringify(group('/fixture/default') + ' .workspace-default-badge') + ').textContent'), 'Default');
        await beginRename('/fixture/empty'); await enterName('日常工作');
        await waitFor('!document.querySelector(".workspace-rename-dialog")', 'duplicate saved');
        assert.equal(await label('/fixture/empty'), '日常工作 · /fixture/empty');
        assert.equal(await label('/fixture/default'), '日常工作 · /fixture/default');
        await js('behavior.setHealth({workspace_root:"/fixture/empty"})'); await settle();
        await waitFor('document.querySelector(".workspace-group")?.dataset.workspaceDirectory === "/fixture/empty"', 'new default first');
        assert.equal(await js('Boolean(document.querySelector(' + JSON.stringify(group('/fixture/default') + ' .workspace-default-badge') + '))'), false);
        assert.equal(await js('Boolean(document.querySelector(' + JSON.stringify(group('/fixture/empty') + ' .workspace-default-badge') + '))'), true);
        await beginRename('/fixture/empty'); await enterName(' ');
        await waitFor('!document.querySelector(".workspace-rename-dialog")', 'default reset');
        assert.equal(await label('/fixture/empty'), 'Default workspace');
        assert.equal(await label('/fixture/default'), '日常工作');
        await js('behavior.setHealth({workspace_root:"/fixture/default"})'); await settle();
        assert.equal(await label('/fixture/empty'), 'empty');
        if (process.env.LXE_WORKSPACE_SCREENSHOT) require('node:fs').writeFileSync(process.env.LXE_WORKSPACE_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
      });
      await step('fold preferences survive data refresh, search and reload; deliberate entry expands', async () => {
        for (const directory of ['/fixture/default', '/fixture/archive', '/fixture/shop']) {
          if (await expanded(directory) === 'true') await click(group(directory) + ' .workspace-group-toggle');
        }
        await js('behavior.refreshWorkspaces()'); await settle();
        assert.equal(await expanded('/fixture/archive'), 'false');
        await click('.sidebar-search-button'); await click('.session-search-close');
        assert.equal(await expanded('/fixture/shop'), 'false');
        await load('?app=1&workspaces=1&section=sessions');
        await waitFor('Boolean(document.querySelector(' + JSON.stringify(shop) + '))', 'groups restored');
        assert.equal(await expanded('/fixture/default'), 'false');
        assert.equal(await expanded('/fixture/archive'), 'false');
        await click('.sidebar-search-button');
        await focus('.search-box input'); await win.webContents.insertText('Archived project');
        await waitFor('document.querySelector(".session-workspace-result")?.textContent === "/fixture/archive"', 'search ready');
        await click('.session-index-open'); await click('.session-search-close');
        assert.equal(await expanded('/fixture/archive'), 'true');
        await click(shop + ' .workspace-group-header > button:last-child');
        assert.equal(await expanded('/fixture/shop'), 'true');
        assert.equal(await js('JSON.parse(localStorage.getItem("lxe.window.main.workspaces.expanded.v2"))["/fixture/shop"]'), true);
      });
      await step('registration cancel and failure retain the draft and retry registers without sending', async () => {
        await type('Keep my draft');
        const before = (await state()).calls.filter(call => call.operation === 'workspaces.register').length;
        await js('behavior.chooseDirectory(null)'); await addFolder();
        assert.equal((await state()).calls.filter(call => call.operation === 'workspaces.register').length, before);
        await js('behavior.chooseDirectory("/fixture/retry"); behavior.failRegistration(true)');
        await addFolder();
        await waitFor('document.querySelector(".conversation-workspace")?.textContent.includes("SQLITE_FULL")', 'registration failure');
        assert.equal(await js('(sessionStorage.getItem("lxe.composer-draft." + document.querySelector(".reference-editor").dataset.session) || "")'), 'Keep my draft');
        assert.equal(await js('document.querySelector(".conversation-workspace-trigger").value'), '/fixture/shop');
        await js('behavior.failRegistration(false)'); await addFolder();
        await waitFor('document.querySelector(".conversation-workspace-trigger").value === "/fixture/retry"', 'retry registered');
        assert.equal(await js('(sessionStorage.getItem("lxe.composer-draft." + document.querySelector(".reference-editor").dataset.session) || "")'), 'Keep my draft');
      });
      await step('late registration cannot switch a newer draft or pull the user off another page', async () => {
        await js('behavior.chooseDirectory("/fixture/late"); behavior.holdRegistration(true)');
        await addFolder();
        await click(shop + ' .workspace-group-header > button:last-child');
        await js('behavior.releaseRegistration()'); await settle();
        await waitFor('Boolean(document.querySelector(' + JSON.stringify(group('/fixture/late')) + '))', 'late directory registered');
        assert.equal(await js('document.querySelector(".conversation-workspace-trigger").value'), '/fixture/shop');
        await js('behavior.chooseDirectory("/fixture/later")'); await addFolder();
        await click('.app-sidebar .tab-workbench');
        await js('behavior.releaseRegistration()'); await settle();
        assert.equal(await js('Boolean(document.querySelector(".conversation-workspace"))'), false);
        await click('.tab-sessions');
        await click('.session-new-button');
      });
      await step('workspace drafts merge text and attachments while sidebar new keeps them separate', async () => {
        await js('behavior.holdRegistration(false); behavior.chooseDirectory("/fixture/merge-b")');
        await addFolder();
        await waitFor('document.querySelector(".conversation-workspace-trigger")?.value === "/fixture/merge-b"', 'register second workspace');
        await js('behavior.chooseDirectory("/fixture/merge-a")');
        await addFolder();
        await waitFor('document.querySelector(".conversation-workspace-trigger")?.value === "/fixture/merge-a"', 'first blank');
        await type('Draft A'); await js('behavior.chooseFile("a.txt")'); await click('[aria-label="Add files"]');
        await waitFor('document.querySelectorAll(".input-attachment-draft .input-attachment-chip").length === 1', 'first attachment');
        await click(group('/fixture/merge-b') + ' .workspace-group-header > button:last-child');
        await waitFor('document.querySelector(".conversation-workspace-trigger")?.value === "/fixture/merge-b"', 'second blank');
        assert.equal(await js('(sessionStorage.getItem("lxe.composer-draft." + document.querySelector(".reference-editor").dataset.session) || "")'), '');
        assert.equal(await js('document.querySelectorAll(".input-attachment-draft .input-attachment-chip").length'), 0);
        await type('Draft B'); await js('behavior.chooseFile("b.txt"); behavior.chooseDirectory("/fixture/merge-a")');
        await click('[aria-label="Add files"]');
        await waitFor('document.querySelectorAll(".input-attachment-draft .input-attachment-chip").length === 1', 'second attachment');
        await addFolder();
        await waitFor('document.querySelector(".conversation-workspace-trigger")?.value === "/fixture/merge-a"', 'merged blank');
        assert.equal(await js('(sessionStorage.getItem("lxe.composer-draft." + document.querySelector(".reference-editor").dataset.session) || "")'), 'Draft A\n\nDraft B');
        assert.equal(await js('document.querySelectorAll(".input-attachment-draft .input-attachment-chip").length'), 2);
      });
      await step('blank creation failure preserves the selected draft and attachments', async () => {
        await js('behavior.failCreation(true)'); await click('.session-new-button');
        await waitFor('document.body.textContent.includes("SQLITE_FULL: fixture session creation failed")', 'creation error');
        assert.equal(await js('(sessionStorage.getItem("lxe.composer-draft." + document.querySelector(".reference-editor").dataset.session) || "")'), 'Draft A\n\nDraft B');
        assert.equal(await js('document.querySelectorAll(".input-attachment-draft .input-attachment-chip").length'), 2);
        await js('behavior.failCreation(false)');
      });
      await step('late blank creation cannot steal selection and repeated clicks reuse one blank', async () => {
        await js('behavior.holdCreation(true)'); await click('.session-new-button');
        await click(shop + ' .session-index-open');
        await waitFor('!document.querySelector(".conversation-workspace-trigger")', 'history selected');
        await js('behavior.releaseCreations()'); await settle();
        assert.equal(await js('Boolean(document.querySelector(".conversation-workspace-trigger"))'), false);
        await js('behavior.holdCreation(true)');
        await click(shop + ' .workspace-group-header > button:last-child');
        await click(shop + ' .workspace-group-header > button:last-child');
        await js('behavior.releaseCreations()');
        await waitFor('document.querySelector(".conversation-workspace-trigger")?.value === "/fixture/shop"', 'reused blank selected');
        assert.equal((await state()).sessions.filter(row => row.blank && row.workspace.directory === '/fixture/shop').length, 1);
      });
      await step('corrupt preferences and blocked local storage still allow toggling', async () => {
        await js('localStorage.setItem("lxe.window.main.workspaces.expanded.v2", "{")');
        await load('?app=1&workspaces=1&section=sessions');
        await waitFor('Boolean(document.querySelector(' + JSON.stringify(shop) + '))', 'groups after corrupt preferences');
        assert.equal(await expanded('/fixture/default'), 'true');
        await js('Storage.prototype.setItem = () => { throw new Error("fixture storage unavailable"); }; undefined');
        await click(group('/fixture/default') + ' .workspace-group-toggle');
        assert.equal(await expanded('/fixture/default'), 'false');
        await click(group('/fixture/default') + ' .workspace-group-toggle');
        assert.equal(await expanded('/fixture/default'), 'true');
      });
    } else throw new Error(`Unknown suite: ${suite}`);
  }
}

app.whenReady().then(async () => {
  if (mode === "--worker") {
    // Windows GUI Electron can see EOF on stdin before the first suite arrives.
    if (!process.connected) throw new Error("Renderer worker requires a parent IPC channel");
    const requests = on(process, "message", { close: ["disconnect"] });
    process.send("ready");
    for await (const [{ id, suite }] of requests) {
      const report = await runSuite({ suite, profile, url, partition: `behavior-${id}-${suite}` });
      process.send({ id, ...report });
    }
    app.exit(0);
    return;
  }

  const report = await runSuite({ suite: mode, profile, url, nativeFocus: nativeFocusSuites.includes(mode),
    catalog: mode === "overview-pages" || mode === "style-snapshot" });
  if (report.ok) {
    console.log("LXE_BEHAVIOR_RESULT=" + JSON.stringify({ suite: mode, passed: report.passed }));
    app.exit(0);
  } else {
    console.error(report.error);
    console.error("Completed scenarios:", JSON.stringify(report.passed));
    console.error("Renderer errors:", JSON.stringify(report.errors));
    console.error("State:", JSON.stringify(report.state));
    app.exit(1);
  }
}).catch(error => { console.error(error); app.exit(1); });
