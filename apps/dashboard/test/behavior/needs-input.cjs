const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ win, js, step, load, waitFor, click, focus, key, settle }) => {
  const parent = '[data-session-id="Default chat"]';
  const branch = '[data-session-id="report-branch"]';
  const normal = '[data-session-id="notes"]';
  const plain = '[data-session-id="ungrouped-note"]';
  const group = '[data-workspace-id="/fixture/default"]';
  const visibleMenu = '[role="menu"]:popover-open';
  const badge = ".session-index-waiting";
  const indicator = ".tab-sessions .navigation-rail-indicator";
  const attr = (selector, name) => js(`document.querySelector('${selector}').getAttribute('${name}')`);
  const railName = name => waitFor(`document.querySelector('.tab-sessions')?.getAttribute('aria-label') === ${JSON.stringify(name)}`, name);
  const pollCounts = "['sessions.questions', 'sessions.approvals'].map(op => behavior.state().calls.filter(c => c.operation === op).length)";
  const pollWaiting = async (questions, approvals) => {
    await waitFor("behavior.clock.pending >= 2", "question and approval polls scheduled");
    const [before, early, after] = await js(`(() => {
      behavior.setWaitingRequests(${JSON.stringify(questions)}, ${JSON.stringify(approvals)});
      const counts = () => ${pollCounts};
      const before = counts();
      behavior.clock.advance(4999);
      const early = counts();
      behavior.clock.advance(1);
      return [before, early, counts()];
    })()`);
    assert.deepEqual(early, before, "no early refresh");
    assert.deepEqual(after, before.map(n => n + 1), "one question and one approval request per poll");
    return before;
  };
  const waitForTooltip = label => waitFor(`[...document.querySelectorAll('.ui-tooltip:popover-open')].some(el => el.textContent === ${JSON.stringify(label)})`, label);
  const hover = async selector => {
    const point = await js(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    win.webContents.sendInputEvent({ type: "mouseMove", ...point });
    await settle();
  };
  const checkRowActions = async (row, actions, expectedInsets) => {
    const geometry = await js(`(() => {
      const header = document.querySelector('${row}');
      const bounds = header.getBoundingClientRect();
      return [...header.querySelectorAll('${actions}')].map(button => {
        const box = button.getBoundingClientRect();
        return [box.width, box.height, box.top - bounds.top, bounds.bottom - box.bottom, bounds.right - box.right];
      });
    })()`);
    assert.deepEqual(geometry, expectedInsets.map(right => [24, 24, 4, 4, right]), row);
  };
  const layout = selector => js(`(() => {
    const row = document.querySelector('${selector}'), title = row.querySelector('.primary-cell');
    const label = row.querySelector('${badge}'), actions = row.querySelector('.session-index-actions');
    const visible = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    return { row: row.getBoundingClientRect().toJSON(), title: title.getBoundingClientRect().toJSON(), label: label.getBoundingClientRect().toJSON(),
      disclosure: row.querySelector('.session-branch-toggle')?.getBoundingClientRect().toJSON(),
      actions: actions?.getBoundingClientRect().toJSON(), showLabel: visible(label),
      ellipsis: getComputedStyle(title).textOverflow, truncated: title.scrollWidth > title.clientWidth,
      whole: getComputedStyle(label).whiteSpace === 'nowrap' && label.scrollWidth === label.clientWidth
        && label.getBoundingClientRect().right <= row.getBoundingClientRect().right };
  })()`);
  const capture = async (theme, name) => {
    const dir = process.env.LXE_NEEDS_INPUT_CAPTURE_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await waitFor("document.getAnimations().every(a => a.effect?.getComputedTiming().endTime === Infinity || a.playState !== 'running')", "theme and layout settled for capture");
    await settle();
    const bounds = name !== "activity" ? await js(`(() => {
      const r = document.querySelector('.app-sidebar').getBoundingClientRect();
      const menu = document.querySelector('${visibleMenu}')?.getBoundingClientRect();
      return { x: 0, y: 0, width: Math.min(innerWidth, Math.ceil(Math.max(r.right, menu ? menu.right + 12 : 0))), height: Math.ceil(r.bottom) };
    })()`) : undefined;
    const image = await win.webContents.capturePage(bounds);
    assert.ok(!image.isEmpty());
    writeFileSync(join(dir, theme + "-" + name + ".png"), image.toPNG());
  };
  const menuCount = () => js(`document.querySelectorAll('${visibleMenu}').length`);
  const items = () => js(`[...document.querySelectorAll('${visibleMenu} [role="menuitem"]')].map(el => [el.textContent, el.disabled])`);
  const escapeTo = async selector => {
    await key("Escape");
    assert.equal(await menuCount(), 0);
    assert.ok(await js(`document.activeElement.matches('${selector}')`), "Escape returns focus to " + selector);
  };
  const rightClick = async (selector, offset) => {
    const point = await js(`(() => {
      const target = document.querySelector('${selector}'), r = target.getBoundingClientRect();
      const x = Math.floor(${offset} < 0 ? r.right + ${offset} : r.left + ${offset}), y = Math.floor(r.top + r.height / 2);
      if (!target.contains(document.elementFromPoint(x, y))) throw Error('Obscured target: ' + target.outerHTML);
      window.lastRowContext = null;
      window.addEventListener('contextmenu', event => { window.lastRowContext = event; }, {capture: true, once: true});
      return {x, y};
    })()`);
    win.webContents.sendInputEvent({ type: "mouseMove", ...point });
    for (const type of ["mouseDown", "mouseUp"]) win.webContents.sendInputEvent({ type, button: "right", clickCount: 1, ...point });
    await settle();
    assert.ok(await js("window.lastRowContext?.defaultPrevented"), "contextmenu prevented on " + selector);
    return point;
  };
  const atPoint = async point => {
    assert.equal(await menuCount(), 1, "one visible menu at the click point");
    const box = await js(`document.querySelector('${visibleMenu}').getBoundingClientRect().toJSON()`);
    assert.ok(Math.abs(box.left - point.x) <= 2 && Math.abs(box.top - point.y) <= 2,
      `menu at (${box.left}, ${box.top}), click at (${point.x}, ${point.y})`);
  };
  const sessionMenu = async (row, offset) => {
    await atPoint(await rightClick(row, offset));
    assert.equal(await js(`document.querySelectorAll('.session-index-item.menu-open').length`), 1);
    assert.equal(await js(`document.querySelector('${row}').classList.contains('menu-open')`), true);
    assert.ok((await attr(visibleMenu, "aria-label")).includes(await attr(row + " .session-index-open", "title")));
    if (await js(`!!document.querySelector('${row} .session-index-actions')`))
      assert.equal(await attr(row + " .session-index-actions", "aria-controls"), await attr(visibleMenu, "id"));
  };
  const keyboardMenu = async (selector, shortcut, expected) => {
    await focus(selector);
    if (shortcut === "Shift+F10") await key("F10", ["shift"]);
    else {
      assert.equal(await js(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown",
        { key: "ContextMenu", bubbles: true, cancelable: true }))`), false);
      await settle();
    }
    assert.equal(await menuCount(), 1);
    assert.deepEqual(await items(), expected);
    assert.ok(await js(`document.activeElement === document.querySelector('${visibleMenu} [role="menuitem"]')`));
    await escapeTo(selector);
  };

  // The workspace fixture restores these records before the first list request.
  await js(`(() => {
    const { sessions, workspaces } = behavior.state();
    const parent = sessions[0];
    parent.title = '核对各店铺本月销售数据与退货明细';
    const child = { ...parent, session_id: 'report-branch', title: '导出销售汇总表',
      source: { ...parent.source, fork: { session_id: parent.session_id, turn_id: 'turn', entry_id: 'entry' } } };
    sessions.push(child, { ...parent, session_id: 'notes', title: '整理会议记录并发送本月销售汇总报告' },
      { ...parent, workspace_id: null, session_id: 'ungrouped-note', title: '旧笔记' });
    sessionStorage.setItem('workspaceFixture', JSON.stringify({ sessions, registry: workspaces }));
  })()`);
  await load("?app=1&workspaces=1&section=sessions&language=zh&theme=light&clock=requests");
  win.webContents.debugger.attach("1.3");
  await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  await pollWaiting(["Default chat"], ["report-branch"]);

  await step("question, approval and normal rows expose their own status in the group and fork tree", async () => {
    await railName("主页，2 个会话等你处理");
    assert.equal(await js(`document.querySelectorAll('.session-index-item ${badge}').length`), 2);
    assert.equal(await js(`!!document.querySelector('.session-branch-children ${branch} ${badge}')`), true);
    for (const [row, state, label] of [[parent, "waiting_input", "等你回答"], [branch, "waiting_approval", "等你审批"]]) {
      assert.equal(await js(`document.querySelector('${row} ${badge}').textContent`), label);
      const dot = row + " .session-index-icon";
      assert.equal(await attr(dot, "data-session-state"), state);
      assert.equal(await attr(dot, "aria-label"), label);
      assert.ok((await attr(row + " .session-index-open", "aria-label")).endsWith(" · " + label));
      await hover(dot);
      await waitForTooltip(label);
    }
    assert.equal(await js(`document.querySelector('[data-session-id="notes"]').querySelector('${badge}') === null`), true);
    await hover(".tab-sessions");
    await waitForTooltip("主页，2 个会话等你处理");
    assert.equal(await attr(indicator, "aria-hidden"), "true");
    assert.equal(await attr(".tab-sessions", "aria-current"), "page");
  });

  await step("waiting rows show the label instead of the ellipsis and nothing moves on hover or focus at minimum width", async () => {
    await hover(normal + " .session-index-actions");
    await checkRowActions(normal, ".session-index-actions", [4]);
    await capture("light", "session-action");
    // An ellipsis menu closes and gives focus back to its row when the row starts waiting.
    await click(normal + " .session-index-actions");
    assert.equal(await menuCount(), 1);
    assert.ok(await js(`document.querySelector('${visibleMenu}').contains(document.activeElement)`));
    await pollWaiting(["Default chat", "notes"], ["report-branch"]);
    await railName("主页，3 个会话等你处理");
    await waitFor(`document.querySelector('${normal} ${badge}')`, "normal row starts waiting");
    assert.equal(await menuCount(), 0);
    assert.equal(await js(`document.querySelectorAll('.session-index-item.menu-open').length`), 0);
    assert.ok(await js(`document.activeElement.matches('${normal} .session-index-open')`));
    await click(parent + " .session-index-open");
    assert.equal(await attr(parent + " .session-index-open", "aria-current"), "page");
    assert.equal(await attr(".sidebar-resizer", "aria-valuenow"), await attr(".sidebar-resizer", "aria-valuemin"));
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme = '${theme}'`);
      assert.ok(await js(`[...document.querySelectorAll('.session-index-item[data-waiting] .session-index-icon')].every(e => {
        const s = getComputedStyle(e);
        return s.opacity === '1' && s.animationName === 'none' && s.backgroundColor === getComputedStyle(document.querySelector('${indicator}')).backgroundColor;
      })`));
      assert.equal(await js(`getComputedStyle(document.querySelector('${indicator}')).outlineColor`),
        await js("getComputedStyle(document.querySelector('.app-navigation')).backgroundColor"));
      for (const row of [parent, normal, branch]) {
        await hover(".sidebar-list-header > span");
        await js("document.activeElement.blur()");
        const before = await layout(row);
        assert.ok(before.showLabel && before.whole && !before.actions && before.title.right <= before.label.left);
        // The label keeps the status dot's 8px inset from the row edge.
        assert.equal(before.row.right - before.label.right, 8);
        assert.equal(await attr(row + " .session-index-open", "aria-keyshortcuts"), "Shift+F10");
        if (row !== branch) assert.ok(before.truncated && before.ellipsis === "ellipsis");
        if (row === parent) await capture(theme, "sidebar");
        for (const interaction of ["hover", "focus"]) {
          if (interaction === "hover") await hover(row + " .primary-cell");
          else {
            await hover(".sidebar-resizer");
            await focus(row + " .session-index-open");
          }
          const after = await layout(row);
          assert.ok(after.showLabel && after.whole && !after.actions);
          if (after.disclosure) assert.ok(after.title.right <= after.disclosure.left && after.disclosure.right <= after.label.left);
          assert.deepEqual(after.title, before.title);
          assert.deepEqual(after.label, before.label);
          assert.deepEqual(after.row, before.row);
          if (row === parent && interaction === "hover") await capture(theme, "sidebar-hover");
        }
      }
    }
  });

  await step("session pointer menu matches the ellipsis, marks the row and restores its open button", async () => {
    const toggle = '[data-workspace-id="ungrouped"] .workspace-group-toggle';
    if (await attr(toggle, "aria-expanded") !== "true") await click(toggle);
    await waitFor(`document.querySelector('${plain} .session-index-actions')`, "a session that is not waiting");
    const trigger = plain + " .session-index-actions";
    await click(trigger);
    const expected = await items();
    assert.ok(expected.length > 0);
    await escapeTo(trigger);
    await sessionMenu(plain, 60);
    assert.deepEqual(await items(), expected);
    await escapeTo(plain + " .session-index-open");
    // A waiting row has no ellipsis; right-click and Shift+F10 open the same menu.
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme = '${theme}'`);
      await sessionMenu(parent, 85);
      const waiting = await items();
      assert.ok(waiting.length > 0);
      await capture(theme, "session-context-menu");
      await hover(".sidebar-list-header > span");
      const open = await layout(parent);
      assert.ok(open.showLabel && !open.actions);
      await escapeTo(parent + " .session-index-open");
      await keyboardMenu(parent + " .session-index-open", "Shift+F10", waiting);
    }
  });

  await step("both keyboard shortcuts on the session open button focus the first action", async () => {
    await click(plain + " .session-index-actions");
    const expected = await items();
    await escapeTo(plain + " .session-index-actions");
    for (const shortcut of ["Shift+F10", "ContextMenu"]) await keyboardMenu(plain + " .session-index-open", shortcut, expected);
  });

  await step("repeated right-click moves the open menu on the same row, to another row and to a branch", async () => {
    await sessionMenu(normal, 120);
    await sessionMenu(normal, 80);
    await sessionMenu(parent, 50);
    await sessionMenu(branch, 30);
    await escapeTo(branch + " .session-index-open");
  });

  await step("workspace actions appear on header hover, keyboard focus and while the menu is open", async () => {
    const trigger = group + " .workspace-actions-trigger", toggle = group + " .workspace-group-toggle";
    const checkActions = visible => waitFor(`(() => {
      const buttons = [...document.querySelectorAll('${group} .workspace-icon-button')];
      return buttons.length === 2 && buttons.every(button => {
        const style = getComputedStyle(button);
        return style.opacity === '${visible ? 1 : 0}' && (style.pointerEvents !== 'none') === ${visible};
      });
    })()`, `workspace actions ${visible ? 'visible' : 'hidden'}`);
    await hover(parent);
    await checkActions(false);
    const titleWidth = () => js(`document.querySelector('${toggle}').getBoundingClientRect().width`);
    const before = await titleWidth();
    await hover(toggle);
    await checkActions(true);
    assert.equal(await titleWidth(), before);
    await hover(trigger);
    await checkActions(true);
    await checkRowActions(group + " .workspace-group-header", ".workspace-icon-button", [32, 4]);
    await capture("dark", "workspace-action");
    await click(trigger);
    await hover(".tab-sessions");
    await checkActions(true);
    const expected = await items();
    assert.equal(expected.length, 2);
    await escapeTo(trigger);
    await key("Tab");
    assert.ok(await js(`document.activeElement.matches('${group} .workspace-icon-button:last-child:focus-visible')`));
    await checkActions(true);
    await focus(".tab-sessions");
    await checkActions(false);
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme = '${theme}'`);
      await atPoint(await rightClick(group + " .workspace-group-header", -2));
      assert.ok(await js("window.lastRowContext.target.matches('.workspace-group-header')"));
      await atPoint(await rightClick(toggle, 80));
      assert.deepEqual(await items(), expected);
      assert.equal(await attr(trigger, "aria-controls"), await attr(visibleMenu, "id"));
      await capture(theme, "workspace-context-menu");
      await escapeTo(toggle);
    }
    for (const shortcut of ["Shift+F10", "ContextMenu"]) await keyboardMenu(toggle, shortcut, expected);
  });

  await step("a failed pointer pin reopens with the reported error and delete confirms the same session", async () => {
    await js("behavior.failPin(true)");
    await sessionMenu(normal, 50);
    await js(`[...document.querySelectorAll('${visibleMenu} [role="menuitem"]')].find(el => el.textContent === '置顶').click()`);
    await waitFor(`document.querySelector('${visibleMenu} .session-actions-error')?.textContent.includes('SQLITE_READONLY: fixture pin denied')`, "pin error in the reopened menu");
    await js("behavior.failPin(false)");
    await click(visibleMenu + ' [role="menuitem"][data-tone="danger"]');
    assert.equal(await menuCount(), 0);
    assert.ok(await js(`document.querySelector('.session-delete-confirm-dialog:modal')?.textContent.includes(document.querySelector('${normal} .primary-cell').textContent)`));
    await key("Escape");
    assert.ok(await js(`document.activeElement.matches('${normal} .session-index-open')`));
  });

  await step("ungrouped, add-session and disabled workspace controls suppress the context menu", async () => {
    await rightClick('[data-workspace-id="ungrouped"] .workspace-group-toggle', 10);
    assert.equal(await menuCount(), 0);
    await hover(group + " .workspace-group-toggle");
    await rightClick(group + " .workspace-group-header > button:last-child", 12);
    assert.equal(await menuCount(), 0);
    await js("behavior.setHealth({agent_cli:'starting'})");
    await waitFor(`document.querySelector('${group} .workspace-actions-trigger')?.disabled`, "disabled workspace actions");
    await rightClick(group + " .workspace-group-toggle", 15);
    assert.equal(await menuCount(), 0);
    await js("behavior.setHealth({agent_cli:'ready'})");
    await waitFor(`document.querySelector('${group} .workspace-actions-trigger')?.disabled === false`, "workspace actions enabled");
  });

  await step("approval wins for both requests and the search result opens its own context menu", async () => {
    await pollWaiting(["Default chat", "report-branch", "Shop chat 23"], ["report-branch"]);
    await railName("主页，3 个会话等你处理");
    await waitFor(`!document.querySelector('${normal} ${badge}')`, "poll applied the new waiting set");
    assert.equal(await js(`document.querySelector('${branch} ${badge}').textContent`), "等你审批");
    assert.equal(await js("!!document.querySelector('[data-session-id=\"Shop chat 23\"]')"), false);
    await click(".sidebar-search-button");
    await focus(".search-box input");
    await win.webContents.insertText("导出销售汇总表");
    await waitFor(`document.querySelectorAll('.session-index-item').length === 1 && document.querySelector('${branch} .session-workspace-result')`, "single branch search result");
    assert.equal(await js(`document.querySelector('${branch} ${badge}').textContent`), "等你审批");
    assert.ok((await layout(branch)).showLabel);
    await sessionMenu(branch, 45);
    const open = await layout(branch);
    assert.ok(open.showLabel && open.whole && !open.actions && open.title.right <= open.label.left);
    await escapeTo(branch + " .session-index-open");
  });

  await step("Activity shows the global count and both the indicator and its name clear on the next poll", async () => {
    await click(".tab-activity");
    await railName("主页，3 个会话等你处理");
    assert.equal(await attr(".tab-activity", "aria-current"), "page");
    assert.equal(await js(`document.querySelector('${indicator}').checkVisibility()`), true);
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme = '${theme}'`);
      await capture(theme, "activity");
    }
    const before = await pollWaiting([], []);
    await railName("主页");
    assert.deepEqual(await js(pollCounts), before.map(n => n + 1));
    assert.equal(await js(`!!document.querySelector('${indicator}')`), false);
    await hover(".tab-sessions");
    await waitForTooltip("主页");
  });

  await step("English names read correctly for one and multiple waiting sessions", async () => {
    await load("?app=1&workspaces=1&section=sessions&language=en&theme=light&clock=requests");
    await pollWaiting([], ["report-branch"]);
    await railName("Home, 1 waiting for you");
    assert.equal(await js(`document.querySelector('${branch} ${badge}').textContent`), "Needs your approval");
    assert.ok((await layout(branch)).whole);
    await pollWaiting(["Default chat"], ["report-branch"]);
    await railName("Home, 2 waiting for you");
    assert.equal(await js(`document.querySelector('${parent} ${badge}').textContent`), "Needs your answer");
  });
  win.webContents.debugger.detach();
};
