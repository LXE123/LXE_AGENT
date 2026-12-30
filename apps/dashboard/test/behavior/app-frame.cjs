const setAnimations = require("./set-animations.cjs");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ win, js, step, load, waitFor, click, settle, resizeContent, waitForSidebar }) => {
  const rect = selector => js(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  const checkFrame = async () => {
    const bounds = await rect(".app-content-frame");
    const size = await js("({width:innerWidth,height:innerHeight})");
    assert.equal(size.width - bounds.right, 4);
    assert.equal(size.height - bounds.bottom, 4);
    assert.equal(bounds.left, (await rect(".app-navigation")).right);
    assert.equal(await js("document.documentElement.scrollHeight>innerHeight || document.documentElement.scrollWidth>innerWidth"), false);
    for (const [x, y] of [[bounds.left + 1, bounds.top + 1], [bounds.right - 1, bounds.top + 1],
      [bounds.left + 1, bounds.bottom - 1], [bounds.right - 1, bounds.bottom - 1]]) {
      assert.equal(await js(`document.elementsFromPoint(${x},${y}).some(el => !el.closest('.sidebar-dismiss, .app-sidebar') && el.closest('.app-content-frame'))`), false, "rounded cutout exposes the shell");
    }
    return bounds;
  };
  const capture = async name => {
    if (!process.env.LXE_FRAME_SCREENSHOTS) return;
    await waitFor("document.querySelector('.app-navigation').getAnimations({ subtree: true }).length === 0", "navigation ready for screenshot");
    await settle();
    mkdirSync(process.env.LXE_FRAME_SCREENSHOTS, { recursive: true });
    writeFileSync(join(process.env.LXE_FRAME_SCREENSHOTS, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  await step("sidebar follows Feishu avatars without a profile request or a stale image after sign-out", async () => {
    await load("?app=1&workspaces=1&contracts=1&language=en");
    const icon = ".sidebar-status-icon";
    const mark = `Boolean(document.querySelector('${icon} svg'))`;
    const avatar = `document.querySelector('${icon} img')?.naturalWidth === 1`;
    await waitFor(mark, "default companion");
    await js(`window.avatarLoads = [];
      window.profileReads = 0;
      window.lxe.desktop.getAccount = async () => { profileReads++; return null; };
      window.lxe.desktop.getAccountAvatar = async id => {
        avatarLoads.push(id);
        if (id === 'pending') return new Promise(resolve => { window.finishAvatar = resolve; });
        if (id === 'failed') throw new Error("avatar unavailable");
        return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
      };
      behavior.ui.cloud({auth_mode:'account', account_avatar_id:'first'})`);
    await waitFor(avatar, "signed-in avatar");
    assert.equal((await rect(icon + " img")).width, 30);
    await js("behavior.ui.cloud({account_role:'admin'})"); await settle();
    assert.deepEqual(await js("avatarLoads"), ["first"]);
    await js("behavior.ui.cloud({account_expired:true})");
    await waitFor(mark, "expired account");
    await js("behavior.ui.cloud({account_expired:false, account_avatar_id:'failed'})");
    await waitFor("avatarLoads.includes('failed')", "avatar unavailable"); await settle();
    assert.ok(await js(mark));
    await js("behavior.ui.cloud({account_avatar_id:'second'})");
    await waitFor(avatar, "updated avatar");
    await js("behavior.ui.cloud({account_avatar_id:undefined})");
    await waitFor(mark, "profile without avatar");
    await js("behavior.ui.cloud({account_avatar_id:'pending'})");
    await waitFor("!!window.finishAvatar", "new avatar in flight");
    await js("behavior.ui.cloud({auth_mode:'device'})"); await settle();
    await js("window.lxe.desktop.getAccountAvatar('late').then(finishAvatar)"); await settle();
    assert.ok(await js(mark), "late response never replaces the companion");
    assert.equal(await js("profileReads"), 0);
    await click(".sidebar-settings-button");
    await waitFor("!!document.querySelector('.desktop-settings-modal')", "settings still accessible");
  });
  await step("account settings retry an offline profile and support sign-in and logout", async () => {
    await load("?app=1&workspaces=1&contracts=1&language=en");
    await js(`let reads = 0;
      Object.assign(window.lxe.desktop, {
      getAccount: async () => {
        reads++;
        if (reads === 2) throw new Error("HTTP 404");
        const offline = reads === 1;
        return {name:offline ? "Cached fixture" : "Refreshed fixture",departments:["Sales"],department_sync_status:"ok",offline};
      },
      signInAccount: async () => ({name:"Account fixture",departments:["Sales","AI"],department_sync_status:"ok",avatar_id:"fixture"}),
      getAccountAvatar: async id => id === "fixture"
        ? "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" : null,
      signOutAccount: async () => {}
    }); void 0`);
    await click(".sidebar-settings-button");
    await js(`[...document.querySelectorAll('.desktop-settings-nav-item')].find(el => el.querySelector('strong')?.textContent === "Account & Cloud").click()`);
    const notice = "document.querySelector('.desktop-cloud-identity .ui-notice[role=status]')?.textContent";
    const actions = "[...document.querySelectorAll('.desktop-account-actions button')].map(el => el.textContent)";
    await waitFor(notice + " === 'Offline — showing cached account info'", "offline notice");
    assert.ok(await js("document.querySelector('.desktop-settings-content').textContent.includes('Cached fixture')"));
    assert.deepEqual(await js(actions), ["Sign out", "Retry"]);
    const retry = () => js(`[...document.querySelectorAll('.desktop-account-actions button')].find(el => el.textContent === "Retry").click()`);
    await retry();
    await waitFor("document.querySelector('.desktop-cloud-identity [role=alert]')?.textContent === 'HTTP 404'", "API error");
    assert.equal(await js(notice), undefined);
    assert.deepEqual(await js(actions), ["Sign in with Feishu instead", "Sign out", "Retry"]);
    assert.equal(await js("document.querySelector('.desktop-settings-content').textContent.includes('Cached fixture')"), false);
    await retry();
    await waitFor("document.querySelector('.desktop-settings-content').textContent.includes('Refreshed fixture')", "refreshed profile");
    assert.equal(await js(notice), undefined);
    assert.deepEqual(await js(actions), ["Sign out"]);
    await click(".desktop-account-actions button");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in with Feishu instead'", "device restored after sign-out");
    await click(".desktop-account-actions button");
    await waitFor("document.querySelector('.desktop-settings-content').textContent.includes('Account fixture')", "account name");
    const image = ".desktop-cloud-identity .device-permission-icon img";
    await waitFor(`document.querySelector('${image}')?.naturalWidth === 1`, "Feishu avatar decoded");
    const avatar = await rect(image);
    assert.equal(avatar.width, avatar.height);
    assert.ok(avatar.width > 0);
    const identity = ".desktop-account-identity";
    assert.equal(await js(`document.querySelector('${identity} [role=group]').textContent`), "Sales · AI");
    const name = await rect(identity + " h4");
    const departments = await rect(identity + " [role=group]");
    assert.equal(departments.left, name.left);
    assert.ok(departments.top >= name.bottom && departments.top - name.bottom <= 8, "departments sit just below the name");
    await click(".desktop-account-actions button");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in with Feishu instead'", "logged out");
    assert.equal(await js(`document.querySelector('${image}') === null`), true);
    await js(`const loadImage = window.lxe.desktop.getAccountAvatar;
      window.lxe.desktop.getAccountAvatar = async () => "data:image/png;base64,AQID"; void 0`);
    await click(".desktop-account-actions button");
    await waitFor("document.querySelector('.desktop-account-identity h4')?.textContent === 'Account fixture'", "account still usable");
    await settle();
    await waitFor("!!document.querySelector('.device-permission-icon .lucide-user-round')", "invalid avatar fallback");
    await js(`Object.assign(window.lxe.desktop, {
      getAccountAvatar: loadImage, getAccount: window.lxe.desktop.signInAccount,
      refreshCloudContext: window.lxe.desktop.getCloudState
    }); void 0`);
    await click(".device-permission-refresh");
    await waitFor(`document.querySelector('${image}')?.naturalWidth === 1`, "refresh retries the same avatar");
    await click(".desktop-account-actions button");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in with Feishu instead'", "logged out after fallback");
    await js(`Object.assign(window.lxe.desktop, {
      signInAccount: () => new Promise(resolve => { window.finishLogin = resolve; }),
      cancelAccountLogin: async () => {}, getAccount: async () => null
    }); void 0`);
    await click(".desktop-account-actions button");
    await waitFor("document.querySelector('.desktop-account-actions [role=status]')?.textContent === 'Waiting for browser authorization…'", "login waiting");
    await click(".desktop-account-actions button");
    await js("window.finishLogin({name:'Cancelled account', departments:[], department_sync_status:'ok'})");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in with Feishu instead'", "cancelled login");
    assert.equal(await js("document.querySelector('.desktop-account-identity h4').textContent"), "Finance-PC-01");
  });
  await step("appearance settings send the selected mode, including a return to system", async () => {
    await load("?app=1&workspaces=1&contracts=1&theme=system&language=en");
    await click(".sidebar-settings-button");
    await click(".desktop-settings-nav-item[data-section=appearance]");
    await waitFor("Boolean(document.querySelector('.desktop-appearance-panel'))", "appearance settings");
    // The selected font-size segment stays mounted and selected across theme changes.
    // Sample in the native appearance callback, before the click helper waits for paint.
    await js(`window.fontSegment = document.querySelector('[aria-label="Font size"] input:checked + .ui-segment-body');
      window.lxe.desktop.applyAppearance = async mode => {
        const probe = window.fontSegment.appendChild(document.createElement('span'));
        probe.style.backgroundColor = 'var(--control-thumb)';
        window.appearanceSample = { mode, expected: getComputedStyle(probe).backgroundColor,
          actual: getComputedStyle(window.fontSegment).backgroundColor,
          transitioning: window.fontSegment.getAnimations().some(a => a instanceof CSSTransition && a.playState === 'running') };
        probe.remove();
      }; void 0`);
    for (const mode of ["dark", "light", "system"]) {
      const previous = await js("getComputedStyle(window.fontSegment).backgroundColor");
      const previousTheme = await js("document.documentElement.dataset.theme");
      const transition = await js("getComputedStyle(window.fontSegment).transitionProperty");
      await click(`[aria-label="Appearance theme"] input[value="${mode}"]`);
      const sample = await js("window.appearanceSample");
      assert.equal(sample.mode, mode);
      assert.equal(sample.transitioning, false, mode);
      assert.equal(sample.actual, sample.expected, mode);
      // Restore the previous transition setting after the palette is painted.
      await waitFor("!('themeSwitching' in document.documentElement.dataset)", `${mode}: theme switch mark cleared`);
      assert.equal(await js("getComputedStyle(window.fontSegment).transitionProperty"), transition, mode);
      assert.equal(await js("localStorage.getItem('lxe.window.main.theme.v1')"), mode);
      const resolved = mode === "system" ? await js("matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'") : mode;
      assert.equal(await js("document.documentElement.dataset.theme"), resolved);
      if (resolved !== previousTheme) assert.notEqual(sample.actual, previous, mode);
    }
    await click(".desktop-settings-nav-item");
    await click(".desktop-general-panel .language-switch input[value=zh]");
    await waitFor("document.querySelector('.desktop-settings-content h3')?.textContent === '通用'", "language applied immediately");
    assert.equal(await js("document.querySelectorAll('.desktop-settings-modal button[type=submit], .desktop-settings-dirty-dot').length"), 0);
    await click(".desktop-general-panel .language-switch input[value=en]");
    await waitFor("document.querySelector('.desktop-settings-content h3')?.textContent === 'General'", "English restored");
  });
  await step("shell motion keeps a steady chat width, survives reversals and respects explicit motion choices", async () => {
    await load("?app=1&workspaces=1&contracts=1&section=sessions&platform=darwin&language=zh");
    await waitFor("Boolean(document.querySelector('.reference-editor'))", "conversation ready");
    const size = win.getContentSize();
    // At this width the preview overlays the chat with the left sidebar open, and splits with it closed.
    win.setContentSize(1000, 720);
    await waitFor("!!document.querySelector('.file-layout.preview-full')", "narrow conversation");
    const media = value => win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value }] });
    win.webContents.debugger.attach("1.3");
    try {
      await media("reduce");
      assert.equal(await js("matchMedia('(prefers-reduced-motion: reduce)').matches && document.documentElement.dataset.motion === 'on'"), true);
      await js(`
        window.motionEvents = new Set();
        document.addEventListener("transitionrun", event => {
          if (event.propertyName !== "opacity") return;
          for (const name of ["app-sidebar", "file-sidebar", "permission-menu", "desktop-settings-modal"]) {
            if (event.target.classList.contains(name)) motionEvents.add(name);
          }
        });
        window.chatWidths = new Set();
        const chat = document.querySelector(".file-layout-main");
        const widths = new ResizeObserver(() => chatWidths.add(chat.offsetWidth));
        widths.observe(chat);
        window.finishTransitions = async () => {
          await Promise.allSettled(document.getAnimations().filter(a =>
            a.effect.target?.matches?.(".app-content-frame, .app-sidebar, .file-layout-main, .file-sidebar, .permission-menu, .desktop-settings-modal")
          ).map(a => a.finished));
        };
        void 0`);
      const finish = async () => { await js("finishTransitions()"); await settle(); };
      await click(".file-header-actions button");
      await finish();
      assert.equal(await js("chat.parentElement.matches('.has-preview.preview-full')"), true);
      await click(".file-panel-hide");
      await finish();
      assert.equal(await js("chatWidths.size"), 1, "full-width preview leaves the chat layout unchanged");
      const toggles = [".sidebar-toggle-button", ".file-header-actions button", ".file-panel-hide", ".sidebar-toggle-button"];
      for (const toggle of toggles) {
        await js("chatWidths.clear(); chatWidths.add(chat.offsetWidth); void 0");
        await click(toggle);
        await finish();
        assert.equal(await js("chatWidths.size"), 2, toggle + " has only initial and final layout widths");
      }
      await js("widths.disconnect()");
      const checkLayers = async () => {
        await click(".permission-picker > button");
        await click(".permission-picker > button");
        assert.equal(await js("!!document.querySelector('.permission-menu:popover-open')"), false);
        await click(".sidebar-settings-button");
        await click(".desktop-settings-dismiss");
        await click(".sidebar-settings-button");
        await finish();
        assert.equal(await js("document.querySelectorAll('.desktop-settings-modal:modal').length"), 1);
        await click(".desktop-settings-dismiss");
        await finish();
        assert.equal(await js("!!document.querySelector('.desktop-settings-modal')"), false);
      };
      await checkLayers();
      assert.deepEqual(await js("[...motionEvents].sort()"), ["app-sidebar", "desktop-settings-modal", "file-sidebar", "permission-menu"]);
      await media("no-preference");
      await setAnimations(js, false);
      await js("motionEvents.clear()");
      for (const toggle of toggles) {
        await click(toggle);
        assert.equal(await js("chat.getAnimations().length"), 0);
      }
      await checkLayers();
      assert.deepEqual(await js("[...motionEvents]"), []);
    } finally {
      await setAnimations(js, true);
      win.webContents.debugger.detach();
      win.setContentSize(...size);
    }
  });
  const destinations = {
    workbench: ".workbench-home",
    automations: ".automations-page",
    capabilities: ".skills-catalog button.catalog-item",
    activity: ".activity-theme .workspace-view",
    "team-skills": ".team-skills-page",
    sessions: ".reference-editor",
  };
  for (const platform of ["darwin", "win32"]) {
    await step(`${platform}: every destination shares one rounded canvas in both themes`, async () => {
      await load(`?app=1&workspaces=1&contracts=1&section=sessions&platform=${platform}&language=zh`);
      assert.equal(await js("window.lxe.desktop.platform"), platform, "explicit fixture platform overrides the host");
      await waitFor("Boolean(document.querySelector('.reference-editor'))", "conversation ready");
      if (await js("document.querySelector('.app-sidebar').inert")) await click(".sidebar-toggle-button");
      await waitForSidebar("expanded");
      for (const theme of ["light", "dark"]) {
        await js(`document.documentElement.dataset.theme='${theme}'`);
        const first = await checkFrame();
        for (const [page, content] of Object.entries(destinations)) {
          await click(".tab-" + page);
          await waitFor(`Boolean(document.querySelector('.tab-${page}[aria-current="page"]'))
            && document.querySelector('${content}')?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`,
            `${page} selected and visible`);
          assert.deepEqual(await checkFrame(), first, `${page}: outer bounds stay fixed`);
          if (page === "capabilities") {
            assert.equal(await js(`getComputedStyle(document.querySelector('${content}')).webkitAppRegion`), "none",
              "scrolling skill cards cannot subtract from the native title-bar drag region");
          }
          await capture(`${platform}-${theme}-${page}`);
        }
      }
    });
    await step(`${platform}: panes, caption slots and draft survive expansion and resizing`, async () => {
      await js("window.frameDraft = document.querySelector('.reference-editor'); window.frameDraft.focus()");
      await win.webContents.insertText("保留草稿 / keep this draft");
      const first = await checkFrame();
      await js(`window.frameFilesCall = window.lxe.files.call;
        window.lxe.files.call = call => { if (call.operation === 'focus-preview') window.framePreviewFocused = call.input.focused; return window.frameFilesCall(call); }; void 0`);
      // The preview hears about focus through focusin, which Chromium only fires while the window
      // has system focus. The suite took focus when it loaded, but other apps can take it since.
      if (process.platform === "darwin") require("electron").app.focus({ steal: true });
      win.focus(); win.webContents.focus();
      await waitFor("document.hasFocus()", "test window regains system focus before opening tools");
      await click(".file-header-actions button");
      await waitFor("Boolean(document.querySelector('.file-sidebar'))", "tools visible");
      await settle();
      assert.equal(await js("document.querySelectorAll('.file-header-actions button, .file-panel-hide').length"), 1, "only the far-right tools toggle remains when open");
      assert.equal(await js("document.activeElement === document.querySelector('.file-panel-hide')"), true, "focus follows the visible toggle");
      assert.equal(await js("window.framePreviewFocused"), true, await js("document.hasFocus()")
        ? "opening tools also transfers native preview focus" : "test window lost system focus while opening tools, so no focusin fired");
      await click('.file-tab [role="tab"]');
      assert.equal(await js("window.framePreviewFocused"), true, "caption tabs keep native preview focus");
      const modifier = platform === "darwin" || process.platform === "darwin" ? "metaKey" : "ctrlKey";
      assert.equal(await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'w', bubbles:true, cancelable:true, ${modifier}:true }))`), false,
        "caption shortcut is handled by its tool pane");
      await settle(); // Closing the last tool keeps the existing Start tab behavior.
      await js("window.lxe.files.call = window.frameFilesCall; void 0");
      for (const expanded of [false, true]) {
        if (expanded) await click(".file-panel-expand");
        await settle();
        assert.deepEqual(await checkFrame(), first);
        const pane = await rect(".file-sidebar"), strip = await rect(".file-tab-strip");
        if (platform === "darwin") {
          assert.equal(strip.bottom, first.top, "file tabs end at the top of the content frame");
          assert.equal(await js("getComputedStyle(document.querySelector('.file-tab-strip')).webkitAppRegion"), "none");
          assert.equal(await js("getComputedStyle(document.querySelector('.file-tab [role=tab]')).webkitAppRegion"), "no-drag");
        }
        assert.equal(await js("document.querySelectorAll('.file-header-actions button, .file-panel-hide').length"), 1, "split and full-width tools each have one toggle");
        assert.ok(Math.abs(pane.right - first.right + 1) < 0.02);
        assert.ok(Math.abs(strip.right - pane.right) < 0.02, "tool caption aligns with its pane");
        assert.ok(Math.abs(pane.bottom - first.bottom + 1) < 0.02);
        assert.equal(await js("document.querySelector('.reference-editor') === window.frameDraft"), true);
        assert.match(await js("window.frameDraft.textContent"), /保留草稿/);
        await capture(`${platform}-tools-${expanded ? "full" : "split"}`);
      }
      await click(".file-panel-hide");
      assert.equal(await js("document.querySelector('.app-caption-tools')?.children.length ?? 0"), 0, "closing tools releases its caption slot");
      assert.equal(await js("document.querySelectorAll('.file-header-actions button, .file-panel-hide').length"), 1, "closing tools restores the conversation toggle");
      assert.equal(await js("document.activeElement === document.querySelector('.file-header-actions button')"), true, "focus returns to the conversation toggle");
      const expanded = await js("document.querySelector('.app-sidebar').classList.contains('is-expanded')");
      await click(".sidebar-toggle-button");
      await waitForSidebar(expanded ? "collapsed" : "expanded");
      assert.deepEqual(await checkFrame(), first);
      await resizeContent(800, 700);
      await checkFrame();
      await click(".file-header-actions button"); await settle();
      const strip = await rect(".file-tab-strip"), toggle = await rect(".sidebar-toggle-button");
      if (platform === "darwin") {
        const firstTab = await rect(".file-tab");
        assert.ok(firstTab.left >= toggle.right, "narrow tools avoid the sidebar toggle");
        assert.equal(strip.top, 0);
      }
      await capture(`${platform}-narrow-tools`);
      await click(".file-panel-hide");
      assert.equal(await js("document.querySelector('.reference-editor') === window.frameDraft"), true);
      await resizeContent(1200, 900);
    });
  }
  await step("both splitters collapse at the edge and reverse within one pointer gesture", async () => {
    await load("?app=1&workspaces=1&contracts=1&section=sessions&platform=darwin&language=zh");
    await waitFor("Boolean(document.querySelector('.reference-editor'))", "conversation ready");
    if (await js("document.querySelector('.app-sidebar').inert")) await click(".sidebar-toggle-button");
    // A physical mouse move with no buttons down cancels Chromium's pointer
    // capture mid-gesture. This last scenario only needs webContents input.
    win.hide();
    await waitForSidebar("expanded");
    const rail = await rect(".app-navigation");
    const input = async (type, x) => {
      win.webContents.sendInputEvent({ type, button: "left", x, y: 300, clickCount: 1,
        modifiers: type === "mouseMove" ? ["leftButtonDown"] : [] });
      await settle();
    };
    for (const left of [true, false]) {
      const selector = left ? ".sidebar-resizer" : ".file-preview-resizer";
      const pane = left ? ".app-sidebar" : ".file-sidebar";
      const toggle = left ? ".sidebar-toggle-button" : ".file-header-actions button";
      if (!left) {
        // Leave enough room for the right splitter even on small CI displays.
        await click(".sidebar-toggle-button");
        if (!await js("!!document.querySelector('.file-sidebar')")) await click(toggle);
        await waitFor("document.querySelector('.file-preview-resizer')?.ariaValueMax >= 390", "resizable preview");
        await click(".tools-start-card button");
      }
      const tab = "document.querySelector('.file-tab [aria-selected=true]')?.textContent";
      const selected = await js(tab);
      const shown = () => js(`!!document.querySelector('${selector}:not([hidden])')`);
      const center = async () => { const r = await rect(selector); return Math.round(r.left + r.width / 2); };
      const checkWidth = async (width, label) => {
        // Drag updates are batched in requestAnimationFrame. Wait for the separator
        // to report the new value, then check the actual pane independently.
        await waitFor(`document.querySelector('${selector}')?.ariaValueNow === '${width}'`, `${selector} reports ${width}px`);
        assert.equal((await rect(pane)).width, width, label);
      };
      const resizing = left ? "[data-sidebar-resizing]" : "[data-preview-resizing]";
      const beginDrag = async x => {
        win.webContents.sendInputEvent({ type: "mouseMove", x, y: 300 });
        await waitFor(`Boolean(document.querySelector('${selector}:hover'))`, `${selector} under pointer`);
        await input("mouseDown", x);
        await waitFor(`Boolean(document.querySelector('${resizing}'))`, `${selector} drag started`);
      };
      const endDrag = async x => {
        await input("mouseUp", x);
        await waitFor(`!document.querySelector('${resizing}')`, `${selector} drag released`);
      };
      const saved = left ? 310 : 380;
      const delta = left ? 1 : -1;
      const x = await center();
      const target = x + delta * (saved - Math.round((await rect(pane)).width));
      await beginDrag(x);
      await input("mouseMove", target);
      await endDrag(target);
      await checkWidth(saved);
      const start = await center();
      const moveTo = width => input("mouseMove", start + delta * (width - saved));
      await beginDrag(start);
      await moveTo(155);
      await checkWidth(left ? 230 : 320);
      await moveTo(75);
      await waitFor(`Boolean(document.querySelector('${selector}[hidden]'))`, selector + " hides before mouseup");
      assert.deepEqual(await rect(".app-navigation"), rail);
      if (!left) await waitFor("!document.querySelector('.file-sidebar')", "preview fully unmounted");
      await moveTo(94);
      assert.equal(await shown(), false, "small reversals do not reopen the pane");
      await moveTo(120);
      await waitFor(`Boolean(document.querySelector('${selector}:not([hidden])'))`, "reopened while still holding the same pointer");
      await moveTo(saved + 10);
      await checkWidth(saved + 10);
      await moveTo(60);
      await endDrag(start + delta * (60 - saved));
      assert.equal(await shown(), false);
      const fadingWidth = await js(`document.querySelector('${pane}')?.offsetWidth`);
      if (fadingWidth) assert.equal(fadingWidth, left ? 230 : 320, "no width jump during the final fade");
      await click(toggle);
      await checkWidth(saved, "collapse preserves the last committed width");
      if (!left) {
        assert.ok(selected);
        assert.equal(await js(tab), selected);
      }
    }
  });
};
