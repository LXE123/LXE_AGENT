const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ win, js, step, load, waitFor, click, key, focus, settle, state }) => {
  const open = extra => load("?app=1&workspaces=1&platform=darwin&language=zh" + extra);
  const editor = ".reference-editor";
  const rect = selector => js(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  const themes = async name => {
    const dir = process.env.LXE_START_PAGE_SCREENSHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme='${theme}'; document.fonts.ready`); await settle();
      await waitFor("document.getAnimations().every(a => a.effect?.getComputedTiming().endTime === Infinity || a.playState !== 'running')", "capture settled");
      writeFileSync(join(dir, name + "-" + theme + ".png"), (await win.webContents.capturePage()).toPNG());
    }
  };
  async function checkLayout() {
    const body = await rect(".conversation-body"), block = await rect(".conversation-start");
    const heading = await rect(".conversation-start h1"), picker = await rect(".conversation-start .conversation-workspace");
    const composer = await rect(".conversation-composer");
    assert.ok(Math.abs(block.top + block.bottom - body.top - body.bottom) <= 2, "start block vertically centered");
    assert.ok(Math.abs(composer.left + composer.right - body.left - body.right) <= 2, "composer horizontally centered");
    assert.ok(heading.bottom <= picker.top && picker.bottom <= composer.top);
    assert.equal(picker.width, composer.width);
    assert.ok(await js("[...document.querySelectorAll('.conversation-start, .conversation-start *')].every(e => { const r=e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; })"), "start controls fit the window");
    assert.ok(await js("document.querySelector('.conversation-start').scrollWidth <= document.querySelector('.conversation-start').clientWidth"));
    assert.ok(await js("document.documentElement.scrollWidth <= innerWidth"));
  }

  await step("Sessions opens on a centered new task with six destinations", async () => {
    await open("&contracts=1");
    await waitFor("document.querySelector('.conversation-start .conversation-workspace-trigger')?.value", "new conversation ready");
    assert.ok((await state()).sessions.some(s => !s.blank), "fixture includes past conversations");
    assert.equal(await js("document.querySelector('.conversation-start h1').textContent"), "接下来做点什么？");
    assert.equal(await js("document.querySelector('.conversation-header h2').textContent"), "新对话");
    assert.equal(await js("document.querySelector('.app-navigation nav button:first-child').matches('.tab-sessions[aria-current=page]')"), true);
    assert.equal(await js("document.querySelectorAll('.navigation-rail-button').length"), 5);
    assert.equal(await js("document.querySelector('.session-new-button + .tab-workbench')?.textContent"), "工作台");
    assert.equal(await js("document.querySelector('.tab-home')"), null);
    assert.equal(await js("document.querySelector('.conversation-start').children.length"), 4, "companion, greeting, picker and composer");
    const hero = await rect(".conversation-companion .brand-mark");
    assert.ok(hero.width >= 48 && hero.bottom <= (await rect(".conversation-start h1")).top);
    assert.equal(await js("document.querySelector('.conversation-companion .brand-mark').dataset.shape"), "x");
    if (await js("!document.hidden && document.documentElement.dataset.motion === 'on'")) {
      const spin = await js(`(() => {
        const button = document.querySelector('.conversation-companion button');
        const pose = button.querySelector('.brand-pose');
        button.click();
        const [turn] = pose.getAnimations();
        button.click();
        const frames = turn.effect.getKeyframes();
        const capped = pose.getAnimations({ subtree: true })
          .every(a => {
            const { duration, easing } = a.effect.getTiming();
            const steps = Number(easing.match(/^steps\\((\\d+)/)?.[1]);
            return Math.abs(steps * 1000 / duration - 24) < 0.001;
          });
        return { uninterrupted: pose.getAnimations()[0] === turn, end: frames.at(-1).transform, capped };
      })()`);
      assert.ok(spin.uninterrupted, "repeated clicks should not restart a spin");
      assert.ok(spin.capped, "the pose and eye details share a 24 Hz cadence");
      assert.match(spin.end, /rotate\(360deg\)/);
    }
    assert.equal((await state()).calls.some(c => c.operation === "stats.skills.list"), false, "start page reads no skill stats");
    await checkLayout(); await themes("start-wide");
    win.setContentSize(800, 700); await settle();
    if (await js("document.querySelector('.sidebar-dismiss')?.checkVisibility()")) await click(".sidebar-dismiss");
    await checkLayout(); await themes("start-narrow");
    win.setContentSize(1200, 900); await settle();
    if (await js("document.querySelector('.app-sidebar').classList.contains('is-collapsed')")) await click(".sidebar-toggle-button");
    // The pane slides on sidebar changes. Sample its width only at its final position.
    await waitFor("document.querySelector('.file-layout-main')?.getAnimations().length === 0", "chat pane settled");
  });
  await step("draft, editor, focus and follow-up text survive the first send and rail return", async () => {
    const id = await js("document.querySelector('.reference-editor').dataset.session");
    const draft = "sessionStorage.getItem(" + JSON.stringify("lxe.composer-draft." + id) + ")";
    await focus(editor);
    await win.webContents.insertText("整理本周库存"); await settle();
    const message = await js(draft);
    assert.equal(message, "整理本周库存");
    const width = (await rect(".conversation-composer")).width;
    await js("window.startEditor = document.querySelector('.reference-editor'); behavior.holdWorkspaceSend(true)");
    await key("Enter");
    await waitFor("behavior.state().calls.some(c => c.operation === 'sessions.send')", "first send in flight");
    assert.equal(await js(draft), message);
    await js("window.getSelection().selectAllChildren(window.startEditor)");
    await win.webContents.insertText("继续核对"); await settle();
    await js("behavior.releaseWorkspaceSend()");
    await waitFor(`document.querySelector('.conversation-header h2')?.textContent === ${JSON.stringify(message)}`, "sent conversation title");
    assert.equal((await state()).calls.find(c => c.operation === "sessions.send").input.session_id, id);
    assert.equal(await js("document.querySelector('.conversation-start')"), null);
    assert.ok(await js("!!document.querySelector('.conversation-header h2 + .conversation-title-trigger')"),
      "the first send makes workspace actions available beside the title");
    assert.equal((await rect(".conversation-composer")).width, width);
    assert.equal((await rect(".conversation-composer-dock")).bottom, (await rect(".conversation-body")).bottom);
    assert.ok(await js("window.startEditor === document.querySelector('.reference-editor') && document.activeElement === window.startEditor"));
    assert.equal(await js(draft), "继续核对");
    assert.equal(await js("window.startEditor.textContent"), "继续核对");
    await themes("conversation");
    await click(".tab-activity"); await click(".tab-sessions");
    assert.equal(await js("document.querySelector('.reference-editor').dataset.session"), id);
    assert.equal(await js("document.querySelector('.conversation-header h2').textContent"), message);
    assert.equal(await js("document.querySelector('.reference-editor').textContent"), "继续核对");
  });
  await step("the first rail click from another page opens a new conversation", async () => {
    await open("&section=activity"); await click(".tab-sessions");
    await waitFor("document.querySelector('.conversation-start .conversation-workspace-trigger')?.value", "blank session workspace");
    assert.equal(await js("document.querySelector('.conversation-start h1').textContent"), "接下来做点什么？");
    assert.equal(await js("document.querySelector('.reference-editor').isContentEditable"), true);
  });
  await step("the workspace chip lists workspaces, marks the current one and switches the new conversation", async () => {
    await open("&contracts=1");
    const trigger = ".conversation-start .conversation-workspace-trigger";
    const radios = ".conversation-workspace-menu [role=menuitemradio]";
    await waitFor(`document.querySelector(${JSON.stringify(trigger)})?.value`, "new conversation ready");
    const before = await js(`document.querySelector(${JSON.stringify(trigger)}).value`);
    assert.equal(await js("document.querySelector('.conversation-start :is(.workspace-open-part, select)')"), null, "no open button or native select");
    await click(trigger);
    assert.equal(await js("document.querySelector('.conversation-workspace-menu').matches(':popover-open')"), true);
    const items = await js(`Array.from(document.querySelectorAll(${JSON.stringify(radios)}), b => ({ path: b.querySelector('.ui-menu-item-description').textContent, checked: b.getAttribute('aria-checked') }))`);
    assert.ok(items.length >= 2, "fixture has several workspaces");
    assert.deepEqual(items.filter(i => i.checked === "true").map(i => i.path), [before]);
    assert.equal(await js("document.querySelectorAll('.conversation-workspace-menu .conversation-workspace-add').length"), 1);
    await themes("workspace-menu");
    const target = items.find(i => i.checked !== "true").path;
    await js(`[...document.querySelectorAll(${JSON.stringify(radios)})].find(b => b.querySelector('.ui-menu-item-description').textContent === ${JSON.stringify(target)}).click()`);
    await waitFor(`document.querySelector(${JSON.stringify(trigger)})?.value === ${JSON.stringify(target)}`, "workspace switched");
    assert.equal(await js("document.querySelector('.conversation-workspace-menu').matches(':popover-open')"), false);
    assert.equal(await js(`document.activeElement === document.querySelector(${JSON.stringify(trigger)})`), true, "focus returns to the chip");
  });
  await step("the first send hands the same companion to progress without leaving an overlay", async () => {
    await open("&contracts=1");
    await waitFor("document.querySelector('.conversation-start .conversation-workspace-trigger')?.value", "new conversation workspace");
    const id = await js("document.querySelector('.reference-editor').dataset.session");
    const shape = await js("document.querySelector('.conversation-companion .brand-mark').dataset.shape");
    const animate = await js("!document.hidden && document.documentElement.dataset.motion === 'on'");
    await js(`window.landings = [];
      window.observer = new MutationObserver(records => {
        for (const record of records) for (const mark of record.addedNodes) {
          if (mark.matches?.('.brand-mark')) window.landings.push(mark.dataset.shape);
        }
      });
      window.observer.observe(document.body, { childList: true })`);
    await focus(editor);
    await win.webContents.insertText("检查助手形象"); await settle();
    await key("Enter");
    await waitFor("behavior.state().calls.some(c => c.operation === 'sessions.send')", "message submitted");
    await js(`behavior.busySession(${JSON.stringify(id)})`);
    await waitFor("document.querySelector('.live-progress-status .brand-mark')", "companion running");
    await settle();
    assert.equal(await js("document.querySelector('.live-progress-status .brand-mark').dataset.shape"), shape);
    assert.deepEqual(await js("window.landings"), animate ? [shape] : []);
    await waitFor("!document.querySelector('body > .brand-mark')", "flight removed");
    await js("window.observer.disconnect()");
  });
  await step("Activity opens on its statistics", async () => {
    await open("&section=activity&stats=1");
    await waitFor("document.querySelectorAll('.usage-chart-day').length === 30", "activity data ready");
    assert.deepEqual(await js("[...document.querySelectorAll('.activity-theme [role=tab]')].map(tab => tab.ariaSelected)"),
      ["true", "false", "false"]);
    assert.equal(await js("document.querySelector('.activity-theme [role=tabpanel] .usage-details h3').textContent"), "模型用量");
    await themes("activity");
  });
};
