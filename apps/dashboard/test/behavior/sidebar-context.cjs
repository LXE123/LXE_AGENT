const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, load, waitFor, click, settle, delay, rect, move, railWidth, resizeContent, waitForSidebar }) => {
  const preference = () => js("localStorage.getItem('lxe.dashboard.sidebar.expanded')");
  const absent = async () => {
    await waitFor(`document.querySelector('.main-panel')?.getBoundingClientRect().left === ${railWidth + 1}`, "content uses the released sidebar space");
    assert.equal(await js("document.querySelectorAll('.content-panel').length"), 1);
    assert.equal(await js("document.querySelector('.app-sidebar').checkVisibility()"), false);
    assert.equal(await js("document.querySelector('.app-sidebar').inert"), true);
    assert.equal(await js("document.querySelector('.sidebar-toggle-button').checkVisibility()"), false);
    assert.equal(await js("document.querySelector('.sidebar-resizer').checkVisibility()"), false);
    assert.equal(await js("Boolean(document.querySelector('.sidebar-dismiss'))"), false);
    assert.equal(await js("document.querySelector('.navigation-rail-button').checkVisibility()"), true);
    assert.equal(await js("document.querySelectorAll('.tab-workbench').length"), 0, "a page without a session sidebar must not expose Workbench");
    assert.equal(await js("document.documentElement.scrollWidth > innerWidth"), false);
  };

  await step("Sessions and Workbench share the same list, preserving selection, groups and scroll", async () => {
    const shop = '.workspace-group[data-workspace-directory="/fixture/shop"] .workspace-group-toggle';
    await click(shop);
    await waitFor("document.querySelectorAll('.session-index-item').length > 10", "scrollable session list");
    await click('.workspace-group[data-workspace-directory="/fixture/shop"] .workspace-load-more');
    await waitFor("document.querySelectorAll('.session-index-item').length > 20", "second page creates real overflow");
    await click('[data-session-id="Shop chat 1"] .session-index-open');
    const saved = await js(`(() => {
      const list = document.querySelector('.workspace-index-scroll');
      window.sidebarListBeforeNavigation = list;
      window.homePanelBeforeNavigation = document.querySelector('.reference-editor').closest('.main-panel');
      list.scrollTop = 150;
      return {scroll: list.scrollTop, session: document.querySelector('.reference-editor').dataset.session};
    })()`);
    assert.ok(saved.scroll > 0, "the fixture must actually exercise scroll preservation");
    const before = await preference();
    await click(".app-sidebar .tab-workbench");
    await waitFor("Boolean(document.querySelector('.workbench-index'))", "workbench directory");
    assert.equal(await js("document.querySelector('.workbench-index').closest('.main-panel') === window.homePanelBeforeNavigation"), true);
    const chat = await rect(".session-new-button"), workbench = await rect(".app-sidebar .tab-workbench");
    const session = await rect('[data-session-id="Shop chat 2"] .session-index-open');
    const nextSession = await rect('[data-session-id="Shop chat 3"] .session-index-open');
    assert.deepEqual([chat.height, workbench.height], [session.height, nextSession.height], "shortcuts match session title rows");
    assert.ok(workbench.top > chat.bottom, "hover and selection backgrounds stay separate");
    assert.equal(workbench.top - chat.bottom, nextSession.top - session.bottom, "shortcuts match the session row gap");
    assert.equal(await js("document.querySelectorAll('.tab-workbench').length"), 1);
    assert.equal(await js("document.querySelector('.app-navigation [aria-current=page]').matches('.tab-sessions.active')"), true);
    assert.equal(await js("document.querySelector('.app-sidebar [aria-current=page]').matches('.tab-workbench')"), true);
    assert.equal(await js("document.querySelector('.session-index-open[aria-current=page]')"), null);
    assert.equal(await js("document.querySelector('.workspace-index-scroll') === window.sidebarListBeforeNavigation"), true);
    assert.equal(await js("document.querySelector('.workspace-index-scroll').scrollTop"), saved.scroll);
    await click('[data-session-id="Shop chat 1"] .session-index-open');
    await waitFor("Boolean(document.querySelector('.reference-editor'))", "conversation opened directly from Workbench");
    assert.equal(await js("document.querySelector('.reference-editor').dataset.session"), saved.session);
    assert.equal(await js("document.querySelector('.tab-workbench').hasAttribute('aria-current')"), false);
    for (const section of ["automations", "capabilities", "activity", "team-skills"]) {
      await click(".tab-" + section);
      await absent();
      assert.equal(await js("window.homePanelBeforeNavigation.checkVisibility()"), false);
      assert.equal(await preference(), before, "route hiding must not persist a collapse");
      if (section === "capabilities") {
        for (let i = 0; i < 4; i++) {
          await js(`document.querySelectorAll('.workspace-view-header nav button')[${i}].click()`);
          await absent();
        }
      }
    }
    await click(".tab-sessions");
    assert.equal(await js("document.querySelector('.main-panel') === window.homePanelBeforeNavigation"), true);
    assert.equal(await js("document.querySelector('.app-sidebar').checkVisibility()"), true);
    assert.equal(await js("document.querySelectorAll('.app-sidebar .tab-workbench').length"), 1, "returning restores the expanded sidebar shortcut");
    await waitFor("Boolean(document.querySelector('.reference-editor'))", "conversation restored");
    assert.equal(await js("document.querySelector('.reference-editor').dataset.session"), saved.session);
    assert.equal(await js("document.querySelector('.workspace-index-scroll') === window.sidebarListBeforeNavigation"), true);
    assert.equal(await js("document.querySelector('.workspace-index-scroll').scrollTop"), saved.scroll);
    assert.equal(await js(`document.querySelector(${JSON.stringify(shop)}).getAttribute('aria-expanded')`), "true");
  });

  await step("scrollbar follows scrolling and native dragging, not hover or focus", async () => {
    // Native scrollbar press/release states need focus even in an offscreen test window.
    win.webContents.debugger.attach("1.3");
    await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    const transparent = "rgba(0, 0, 0, 0)";
    const thumbColor = "getComputedStyle(document.querySelector('.workspace-index-scroll'), '::-webkit-scrollbar-thumb').backgroundColor";
    const thumb = () => js(thumbColor);
    const scrollTop = () => js("document.querySelector('.workspace-index-scroll').scrollTop");
    const bounds = await rect(".workspace-index-scroll");
    const advance = ms => js(`behavior.clock.advance(${ms})`);
    // A wheel gesture can keep producing scroll events after scrollTop first changes.
    // Let Chromium finish the real gesture before advancing the idle timer.
    const scroll = async action => {
      await js(`window.sidebarScrollEnded = false;
        document.querySelector('.workspace-index-scroll').addEventListener('scrollend',
          () => { window.sidebarScrollEnded = true; }, { once: true })`);
      await action();
      await waitFor("window.sidebarScrollEnded && behavior.clock.pending === 1", "native scroll ended with an idle timer");
    };
    const resetScroll = async () => {
      await scroll(() => js("document.querySelector('.workspace-index-scroll').scrollTop = 0"));
      assert.equal(await advance(800), 1);
    };
    const checkIdle = async label => {
      await waitFor("behavior.clock.pending === 1", "scrollbar idle timer scheduled");
      assert.equal(await advance(799), 0, label);
      assert.notEqual(await thumb(), transparent, label);
      assert.equal(await advance(1), 1);
      assert.equal(await js("document.querySelector('.workspace-index-scroll').hasAttribute('data-scrollbar-active')"), false,
        "800 ms of inactivity clears scroll activity");
      // Chromium can paint the native :active thumb for another frame after mouseup.
      await waitFor(`${thumbColor} === '${transparent}'`, "idle thumb is transparent under the pointer");
    };
    await resetScroll();
    const x = Math.round(bounds.left + 60), y = Math.round(bounds.top + 70);
    move(x, y); await settle();
    assert.equal(await thumb(), transparent, "hover alone must not reveal the scrollbar");
    await click(".session-index-open");
    assert.equal(await scrollTop(), 0, "focusing the visible row must not scroll");
    assert.equal(await thumb(), transparent, "focus alone must not reveal the scrollbar");
    const wheel = () => win.webContents.sendInputEvent({ type: "mouseWheel", x, y, deltaY: -90, canScroll: true });
    await scroll(wheel);
    assert.ok(await scrollTop() > 0, "native wheel scroll");
    assert.notEqual(await thumb(), transparent);
    assert.equal(await advance(550), 0);
    const previous = await scrollTop();
    await scroll(wheel);
    assert.ok(await scrollTop() > previous, "second native wheel scroll");
    await checkIdle("continued scrolling restarts the idle delay");
    assert.deepEqual(await rect(".workspace-index-scroll"), bounds, "show/hide must not change layout");

    await resetScroll();
    const tx = Math.round(bounds.right - 4), ty = Math.round(bounds.top + 12);
    move(tx, ty); await settle();
    assert.equal(await thumb(), transparent, "hovering the native gutter must also stay hidden");
    win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, x: tx, y: ty });
    move(tx, ty + 100);
    await waitFor("document.querySelector('.workspace-index-scroll').scrollTop > 0", "native thumb drag");
    await settle();
    assert.equal(await advance(800), 0, "no idle timeout while dragging");
    assert.notEqual(await thumb(), transparent, "holding the thumb pauses auto-hide");
    win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, x: tx, y: ty + 100 });
    await settle();
    await checkIdle("release starts a fresh idle delay");

    await js("document.querySelector('.workspace-index-scroll').scrollTop = 0");
    await waitFor("Boolean(document.querySelector('.workspace-index-scroll[data-scrollbar-active]'))", "scroll activity before navigation");
    await click(".tab-automations");
    assert.equal(await thumb(), transparent, "hiding the sidebar clears activity immediately");
    assert.equal(await js("behavior.clock.pending"), 0, "navigation cancels idle hiding");
    await click(".tab-sessions");
    assert.equal(await thumb(), transparent, "returning does not restore stale scroll activity");
    win.webContents.debugger.detach();
  });

  await step("leaving a hover peek cancels it without changing the collapsed preference", async () => {
    await click(".sidebar-toggle-button");
    move(800, 400); await waitForSidebar("collapsed");
    const toggle = await rect(".sidebar-toggle-button");
    move(toggle.left + 10, toggle.top + 10);
    await waitForSidebar("peek");
    assert.equal(await js("document.querySelectorAll('.app-navigation .tab-workbench').length"), 0, "peek keeps the rail stable");
    assert.equal(await js("document.querySelector('.app-sidebar .tab-workbench').checkVisibility({ visibilityProperty: true })"), true);
    const before = await preference();
    await click(".app-sidebar .tab-workbench");
    await waitFor("document.querySelector('.workbench-index')", "Workbench opens from a temporary sidebar");
    assert.equal(await preference(), before);
    await click(".tab-capabilities");
    await absent();
    move(toggle.left + 10, toggle.top + 10); await delay(220);
    assert.equal(await js("document.querySelector('.app-shell').classList.contains('sidebar-peeking')"), false);
    assert.equal(await preference(), before);
    await click(".tab-sessions");
    assert.equal(await js("document.querySelector('.app-sidebar').classList.contains('is-collapsed')"), true);
    assert.equal(await js("document.querySelectorAll('.app-navigation .tab-workbench').length"), 0);
    assert.equal(await js("document.querySelector('.app-sidebar').checkVisibility({visibilityProperty: true})"), false);
    // A pending hover timer must also be discarded if navigation wins the race.
    move(800, 400);
    await waitFor("!document.querySelector('.sidebar-window-controls:hover')", "pointer left the sidebar toggle");
    move(toggle.left + 10, toggle.top + 10);
    await click(".tab-activity");
    await delay(220); await absent();
    await click(".tab-sessions");
    assert.equal(await js("document.querySelector('.app-sidebar').classList.contains('is-collapsed')"), true);
    assert.equal(await preference(), before);
    await click(".sidebar-toggle-button");
  });

  await step("direct entry, browser history and narrow drawers honor the same page scope", async () => {
    const before = await preference();
    await load("?app=1&workspaces=1&section=capabilities");
    await absent();
    assert.equal(await preference(), before);
    await click(".tab-sessions");
    assert.equal(await js("document.querySelector('.app-sidebar').checkVisibility()"), true);
    await js("history.back()");
    await waitFor("document.querySelector('.tab-capabilities').getAttribute('aria-current') === 'page'", "history restores capabilities");
    await absent();
    await js("history.forward()");
    await waitFor("document.querySelector('.tab-sessions').getAttribute('aria-current') === 'page'", "history restores Sessions");
    assert.equal(await preference(), before);
    await resizeContent(800, 900);
    assert.equal(await js("document.querySelector('.sidebar-dismiss').checkVisibility()"), true);
    await click(".app-sidebar .tab-workbench");
    await waitForSidebar("collapsed");
    assert.equal(await js("document.querySelectorAll('.app-navigation .tab-workbench').length"), 0);
    assert.equal(await js("document.querySelector('.app-navigation [aria-current=page]').matches('.tab-sessions.active')"), true);
    assert.equal(await js("document.querySelector('.workbench-index').checkVisibility()"), true);
    assert.equal(await preference(), before, "dismissing an overlay leaves the docked preference unchanged");
    await click(".sidebar-toggle-button"); await waitForSidebar("expanded");
    assert.equal(await js("document.querySelector('.app-sidebar .tab-workbench').getAttribute('aria-current')"), "page");
    await click(".app-sidebar .tab-workbench"); await waitForSidebar("collapsed");
    await resizeContent(1200, 900); await waitForSidebar("expanded");
    await resizeContent(800, 900); await waitForSidebar("collapsed");
    await click(".tab-capabilities"); await absent();
    await click(".sidebar-settings-button");
    await waitFor("Boolean(document.querySelector('.desktop-settings-modal'))", "global settings still reachable");
    await click(".desktop-settings-dismiss");
    await click(".tab-sessions");
    assert.equal(await js("document.querySelector('.app-sidebar').checkVisibility()"), true);
    assert.equal(await preference(), before);
    await resizeContent(1200, 900);
    await waitFor("document.querySelectorAll('.workspace-group').length === 3", "workspace list restored");
    const shop = '.workspace-group[data-workspace-directory="/fixture/shop"] .workspace-group-toggle';
    if (await js(`document.querySelector(${JSON.stringify(shop)}).getAttribute('aria-expanded') === 'true'`)) await click(shop);
  });
};
