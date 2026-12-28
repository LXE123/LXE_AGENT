const { assertFocus } = require("../../behavior/focus.cjs");
// Local Electron only. Real input events exercise production controls and pseudo states.
// Run by page.test.ts; frame bounds shared by every page are covered by the app-frame behavior suite.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const [profile, url] = process.argv.slice(2);
app.disableHardwareAcceleration();
app.setPath("userData", profile);
const passed = [], errors = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 1000, show: false,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const js = code => win.webContents.executeJavaScript(code);
  win.webContents.session.webRequest.onBeforeRequest((request, callback) => {
    const local = request.url.startsWith(new URL(url).origin + "/") || request.url.startsWith(new URL(url).origin.replace(/^http/, "ws") + "/") || /^(data:|blob:)/.test(request.url);
    if (!local) errors.push(`Unexpected request: ${request.url}`);
    callback({ cancel: !local });
  });
  win.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
  win.webContents.on("render-process-gone", (_, details) => { console.error(details); app.exit(1); });
  // Polls every 30ms and returns as soon as the condition holds; `limit` only bounds how long a failure takes to report.
  async function wait(code, limit = 4800) {
    for (const end = Date.now() + limit; Date.now() < end; await delay(30)) if (await js(`Boolean(${code})`)) return;
    throw new Error(`Timed out: ${code}\n${await js("document.body.innerText.slice(0, 2500)")}`);
  }
  async function load(theme, scenario = "normal", language = "zh") {
    await win.loadURL(`${url}?theme=${theme}&scenario=${scenario}&language=${language}`);
    // A cold Vite dev server (fresh CI runner, no cache) transforms the whole app on first request.
    await wait("document.querySelector('.automations-page')", 30_000);
    if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach("1.3");
    await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await js("document.fonts.ready");
    if (scenario === "schedules") await wait("document.querySelectorAll('.automation-row').length >= 2");
    else if (!["empty", "error", "loading"].includes(scenario)) await wait(`document.querySelectorAll('.automation-row').length === ${["expired-once", "resume-error"].includes(scenario) ? 1 : 2}`);
    await delay(120); off();
  }
  // Wait for the new viewport to apply before checking layout or clicking by coordinates.
  async function resize(width, height) {
    win.setContentSize(width, height);
    await wait(`innerWidth === ${width} && innerHeight === ${height}`);
    await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  }
  function off() { win.webContents.sendInputEvent({ type: "mouseMove", x: 1, y: 1 }); }
  async function point(selector) {
    return js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw Error('Missing ' + ${JSON.stringify(selector)}); el.scrollIntoView({block:'nearest'}); const r = el.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
  }
  // Layout can still be settling after a save or page change, so re-aim at the element's current center until :hover holds.
  // Only measure() needs the final colors. Pointer input can proceed as soon as :hover holds.
  const settled = "Promise.all(document.getAnimations().filter(animation => animation instanceof CSSTransition).map(animation => animation.finished.catch(() => {})))";
  async function hover(selector) {
    const hovered = `document.querySelector(${JSON.stringify(selector)})?.matches(':hover')`;
    for (let attempt = 0; attempt < 10; attempt++) {
      win.webContents.sendInputEvent({ type: "mouseMove", ...await point(selector) });
      for (let i = 0; i < 5; i++) { await delay(30); if (await js(hovered)) return; }
    }
    assert.fail(`Pointer never hovered ${selector}`);
  }
  async function click(selector) {
    await hover(selector); const p = await point(selector);
    win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...p });
    win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...p }); await delay(80);
  }
  async function key(keyCode, modifiers = []) {
    win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if (keyCode === "Enter") win.webContents.sendInputEvent({ type: "char", keyCode: "\r", modifiers });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers }); await delay(55);
  }
  async function tabTo(selector) {
    for (let i = 0; i < 35; i++) {
      await key("Tab");
      if (await js(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`)) {
        assert.equal(await js("document.activeElement.matches(':focus-visible')"), true); return;
      }
    }
    throw new Error(`Tab did not reach ${selector}`);
  }
  async function type(selector, value) {
    await click(selector); win.webContents.selectAll(); await delay(30); await win.webContents.insertText(value); await delay(60);
  }
  async function select(name, value) {
    if (name === 'schedule') { await click('button[name=schedule]'); await click(`[role=option][data-value="${value}"]`); return; }
    await js(`(() => { const e=document.querySelector('select[name=${name}]'); e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await delay(50);
  }
  const chooseWorkspace = () => select('workspace', 'workspace');
  // Computed state of one control plus the token values it is expected to resolve to.
  async function measure(selector) {
    await js(settled);
    return js(`(() => { const e=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(e),r=e.getBoundingClientRect();
      const token = name => { const p=document.createElement('span'); p.style.color=s.getPropertyValue(name); document.body.append(p); const c=getComputedStyle(p).color; p.remove(); return c; };
      return { expected:{surface:token('--surface'),field:token('--field'),selected:token('--fill-selected'),disabledInk:token('--text-disabled'),disabledFill:token('--fill'),border:token('--border'),muted:token('--text-muted'),popover:token('--surface-popover'),accent:token('--accent')},
      background:s.backgroundColor,color:s.color,border:s.borderColor,shadow:s.boxShadow,outline:s.outline,opacity:s.opacity,
      width:r.width,height:r.height,focus:e.matches(':focus-visible'),hover:e.matches(':hover'),disabled:e.matches(':disabled'),invalid:e.matches(':user-invalid'),
      selected:s.getPropertyValue('--fill-selected').trim(),
      field:s.getPropertyValue('--field').trim(),disabledInk:s.getPropertyValue('--text-disabled').trim(),placeholder:getComputedStyle(e,'::placeholder').color};})()`);
  }
  async function noOverflow() {
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true, "No horizontal page overflow");
    assert.equal(await js("document.querySelector('.content-panel').scrollWidth <= document.querySelector('.content-panel').clientWidth"), true, "No horizontal content panel overflow");
    assert.equal(await js("!document.querySelector('dialog[open]') || document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth"), true, "No horizontal dialog overflow");
    assert.equal(await js("(() => { const b=document.querySelector('dialog[open] button[type=submit]'); if(!b) return true; const r=b.getBoundingClientRect(); return r.top>=0 && r.bottom<=innerHeight; })()"), true, "Save action stays visible while form content scrolls");
  }
  const create = ".automation-create", search = "input[aria-label='搜索定时任务']";
  const name = "input[name='name']", prompt = "textarea[name='prompt']", save = "button[type='submit']";
  async function saveWithPendingList(check) {
    await js("window.listRefresh.hold()");
    try {
      await click(save);
      await wait("!document.querySelector('dialog') && window.listRefresh.pending");
      await check();
    } finally {
      await js("window.listRefresh.release()");
    }
  }
  try {
    await load("light", "normal", "en");
    const activeIndex = await js("[...document.querySelectorAll('.automation-row')].findIndex(row => row.querySelector('strong').textContent === '每日运营简报')");
    assert.ok(activeIndex >= 0);
    await click(`.automation-row:nth-of-type(${activeIndex + 1})`);
    await wait("document.querySelector('.automation-runs li strong')?.textContent === 'Completed'");
    assert.equal(await js("document.querySelector('.automations-header h1').textContent"), "Automations");
    assert.equal(await js("document.querySelector('.automation-create').textContent"), "New task");
    assert.equal(await js("document.querySelector('.automations-list input').placeholder"), "Search tasks");
    assert.deepEqual(await js("[...document.querySelectorAll('.automation-status-filter option')].map(o => o.text)"), ["All tasks", "Active", "Paused", "Finished"]);
    assert.equal(await js("document.querySelector('.automation-row.selected small').textContent"), "Active");
    assert.equal(await js("document.querySelector('.automation-next span').textContent"), "Asia/Shanghai · Every day at 09:00");
    await click('.automation-detail-heading button');
    await wait("document.querySelector('dialog[open] button[name=schedule]')");
    await click('.automation-advanced-toggle');
    await wait("document.querySelector('select[name=effort] option[value=high]')");
    assert.equal(await js("document.querySelector('dialog button[name=schedule]').textContent"), "Every day");
    const chrome = await js(`(() => {
      const page = document.querySelector('.automations-page').cloneNode(true);
      const dialog = document.querySelector('dialog[open]').cloneNode(true);
      // Task titles and prompts are user content. The workspace and model names come from the fixture's providers.
      page.querySelectorAll('.automation-row strong, .automation-detail-heading h2, .automation-prompt').forEach(el => el.remove());
      dialog.querySelector('textarea[name=prompt]').textContent = '';
      dialog.querySelectorAll('select[name=workspace] option:not([value=""]), select[name=model] option:not([value=""])').forEach(el => el.remove());
      return [page, dialog].flatMap(root => [root.textContent, ...Array.from(root.querySelectorAll('[aria-label], [placeholder], [title]'),
        el => ['aria-label', 'placeholder', 'title'].map(attr => el.getAttribute(attr)).join(' '))]).join('\\n');
    })()`);
    assert.match(chrome, /Task prompt/);
    assert.match(chrome, /Thinking effort/);
    assert.doesNotMatch(chrome, /\p{Script=Han}/u);
    passed.push("English page and editor chrome, task status, run state, dates and schedule summary");
    // Both themes exercise the resume dialog, one with a failed request followed by a retry.
    for (const [theme, scenario] of [["light", "expired-once"], ["dark", "resume-error"]]) {
      await load(theme);
      const geometry = selector => js(`(() => { const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect(),s=getComputedStyle(e);return {x:r.x,y:r.y,width:r.width,font:s.fontSize,weight:s.fontWeight,line:s.lineHeight};})()`);
      const title = await geometry('.automations-header h1');
      const shell = await js(`(() => ({background:getComputedStyle(document.querySelector('.content-panel')).backgroundColor,padding:getComputedStyle(document.querySelector('.automations-page')).padding}))()`);
      assert.equal(shell.padding, '0px', 'Only the outer panel owns page padding');
      assert.notEqual(shell.background, 'rgba(0, 0, 0, 0)');
      await click('.tab-capabilities'); await wait("document.querySelector('.workspace-view-header h1')");
      const reference = await geometry('.workspace-view-header h1');
      assert.ok(Math.abs(title.x - reference.x) < 1 && Math.abs(title.y - reference.y) < 1, 'Title aligns with Capabilities');
      assert.equal(title.font, reference.font); assert.equal(title.weight, reference.weight); assert.equal(title.line, reference.line);
      await wait("document.querySelector('.skills-catalog .catalog-section') && !document.querySelector('.content-panel [role=status]')");
      assert.equal(await js("!!document.querySelector('.content-panel [role=alert]')"), false, 'Reference page has no fixture errors');
      off();
      await click('.tab-automations'); await wait("document.querySelectorAll('.automation-row').length === 2");
      passed.push(`${theme}: outer panel owns padding and the title aligns with Capabilities`);
      const field = await measure(search);
      assert.equal(field.background, field.expected.field); assert.equal(field.border, field.expected.border); assert.equal(field.placeholder, field.expected.muted);
      await hover(search); const hovered = await measure(search);
      assert.notEqual(hovered.border, field.border);
      await tabTo(search); const focus = await measure(search);
      await assertFocus(js, "--focus-glow-shadow"); assert.equal(focus.width, field.width); assert.equal(focus.height, field.height);
      await hover(search); assert.equal((await measure(search)).shadow, focus.shadow);
      await win.webContents.insertText("不会匹配的任务"); await wait("document.querySelector('.automation-detail .ui-empty-title')?.textContent === '没有匹配的任务'");
      assert.equal(await js("!!document.querySelector('.automation-detail-heading')"), false);
      win.webContents.selectAll(); await delay(30); await key("Backspace"); await wait("document.querySelector('.automation-row.selected')");
      passed.push(`${theme}: field hover/focus, editable search and filtered empty state`);
      const row = ".automation-row.selected";
      off(); await delay(50); const selected = await measure(row); assert.equal(selected.background, selected.expected.selected);
      await hover(row); assert.equal((await measure(row)).background, selected.background);
      await tabTo(row); const rowFocus = await measure(row);
      await assertFocus(js, "--focus-shadow-inset"); assert.equal(rowFocus.background, selected.background);
      await hover(row); assert.equal((await measure(row)).background, selected.background);
      await hover(".automation-row:not(.selected)"); const rowHover = await measure(".automation-row:not(.selected)");
      assert.notEqual(rowHover.background, selected.background);
      await click(".automation-row:not(.selected)"); assert.equal(await js("document.querySelectorAll('.automation-row[aria-pressed=true]').length"), 1);
      passed.push(`${theme}: row selection persists through hover/focus and switches on click`);
      off(); const primary = await measure(create);
      await hover(create); const primaryHover = await measure(create); assert.notEqual(primary.background, primaryHover.background);
      const p = await point(create); win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...p });
      win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...p });
      await wait("document.querySelector('dialog')?.open");
      assert.equal(await js("document.activeElement.name"), "name");
      assert.equal(await js("document.querySelector('input[name=name]').required"), false);
      assert.equal(await js("document.querySelector('select[name=workspace]').value"), '', 'No workspace is selected implicitly');
      const dialog = await measure("dialog");
      const nameDefault = await measure(name);
      assert.equal(dialog.background, dialog.expected.popover); assert.equal(nameDefault.background, nameDefault.expected.field); await assertFocus(js, "--focus-glow-shadow");
      if (theme === "dark") assert.equal(dialog.background, "rgb(35, 35, 34)");
      assert.notEqual(await js("getComputedStyle(document.querySelector('dialog'), '::backdrop').backgroundColor"), "rgba(0, 0, 0, 0)");
      await key("Tab", ["shift"]); assert.equal(await js("document.activeElement.getAttribute('aria-label')"), "关闭");
      await key("Tab", ["shift"]); assert.equal(await js("document.activeElement.type"), "submit");
      await key("Tab"); assert.equal(await js("document.activeElement.getAttribute('aria-label')"), "关闭");
      // Attempting to focus the background cannot move focus out of a native modal.
      await js("document.querySelector('.automations-header button').focus()");
      assert.equal(await js("!!document.activeElement.closest('dialog')"), true);
      passed.push(`${theme}: modal surface/backdrop, autofocus, focus containment and reverse tab wrap`);
      await click(save); await wait("document.querySelector('textarea[name=prompt]').matches(':user-invalid')");
      const invalid = await measure(prompt);
      // The invalid field keeps the error colour while focused.
      assert.notEqual(invalid.shadow, nameDefault.shadow); await assertFocus(js, "--focus-invalid-glow-shadow"); await hover(name);
      assert.equal((await measure(prompt)).shadow, invalid.shadow);
      await click("dialog h2"); off(); const invalidRest = await measure(prompt);
      await hover(name); assert.equal((await measure(prompt)).border, invalidRest.border);
      await type(name, "每周运营复盘与异常跟进"); await type(prompt, "汇总运营变化，列出需要确认的异常，并将结果保存在对话中。");
      assert.equal((await measure(name)).invalid, false);
      await chooseWorkspace();
      assert.equal(await js("!!document.querySelector('#automation-advanced')"), false);
      await click('.automation-advanced-toggle');
      await select('conversation', 'reuse');
      await wait("document.querySelector('select[name=session]')");
      assert.equal(await js("!!document.querySelector('select[name=permission]')"), false);
      assert.match(await js("document.querySelector('#automation-advanced').textContent"), /模型、思考强度和权限沿用该对话的设置。/);
      await tabTo('select[name=conversation]');
      await select('conversation', 'new'); await wait("document.querySelector('select[name=workspace]')");
      await hover("select[name=workspace]");
      await tabTo("select[name=workspace]");
      await tabTo(prompt);
      await hover(prompt);
      await noOverflow();
      await key("Escape"); await wait("!document.querySelector('dialog')");
      assert.equal(await js("document.activeElement === document.querySelector('.automation-create')"), true);
      passed.push(`${theme}: optional name, explicit workspace, validation/correction, collapsed advanced options, select/textarea focus, Escape restores opener`);
      off();
      await click("button[aria-label='删除任务'][data-variant=danger-soft]");
      await wait("document.querySelector('.automation-danger[data-variant=danger]')");
      await hover(".automation-danger");
      passed.push(`${theme}: delete confirmation preserves quiet danger semantics`);

      await load(theme, "offline");
      const disabled = await measure(create); assert.equal(disabled.opacity, "1"); assert.equal(disabled.disabled, true);
      // A disabled secondary Button keeps its outline and greys its label; only filled variants switch to the disabled fill.
      assert.equal(disabled.color, disabled.expected.disabledInk); assert.equal(disabled.background, "rgba(0, 0, 0, 0)"); assert.equal(disabled.border, disabled.expected.border);
      await hover(create); const disabledHover = await measure(create);
      assert.equal(disabledHover.color, disabled.color); assert.equal(disabledHover.background, disabled.background);
      await click(create); assert.equal(await js("!!document.querySelector('dialog')"), false);
      await tabTo(search); assert.equal(await js("document.querySelector('#automation-availability')?.textContent.includes('尚未就绪')"), true);
      passed.push(`${theme}: offline explanation, disabled button ignores hover/click and Tab skips it`);

      await load(theme, "empty"); await wait("document.querySelector('.automations-page > .ui-empty-state')");
      assert.equal(await js("document.querySelectorAll('.automation-primary').length"), 1);
      assert.equal(await js("document.querySelectorAll('.automation-create').length"), 1);
      assert.equal(await js("!!document.querySelector('.automations-list, .automations-body')"), false);
      await resize(390, 844); await noOverflow(); await resize(1280, 1000);
      passed.push(`${theme}: full-page empty view has one create action and no inactive list/filter`);
      // The empty layout is checked in both themes. Persistence and RPC errors do not depend on colors.
      if (theme === "light") {
        await click(create); await wait("document.querySelector('dialog')?.open");
        await type(name, '第一个任务'); await type(prompt, '生成一份简报'); await chooseWorkspace();
        await saveWithPendingList(async () => {
          assert.equal(await js("document.querySelectorAll('.automation-row').length"), 1);
          assert.equal(await js("document.querySelector('.automation-detail h2')?.textContent"), '第一个任务');
        });
        assert.equal(await js("!!document.querySelector('.automations-list input')"), true);
        const savedTarget = () => js("window.automationFixtureCalls.filter(c => c.operation === 'automations.save').at(-1).input.definition.target");
        assert.equal(Object.hasOwn(await savedTarget(), 'permission_mode'), false);
        const edit = "button[aria-label='编辑任务']", confirmation = '.permission-confirm-dialog';
        const permission = () => js("document.querySelector('select[name=permission]').value");
        await click(edit); await click('.automation-advanced-toggle');
        assert.equal(await permission(), 'workspace-write');
        await select('permission', 'read-only');
        await select('permission', 'danger-full-access'); await wait("document.querySelector('.permission-confirm-dialog')?.open");
        assert.equal(await permission(), 'read-only');
        await click(confirmation + ' button[data-autofocus]');
        await wait("!document.querySelector('.permission-confirm-dialog')");
        assert.equal(await permission(), 'read-only');
        await select('permission', 'danger-full-access'); await click(confirmation + ' footer button:last-child');
        assert.equal(await permission(), 'danger-full-access');
        await click(save); await wait("!document.querySelector('dialog')");
        assert.equal((await savedTarget()).permission_mode, 'danger-full-access');
        await click(edit); await click('.automation-advanced-toggle');
        assert.equal(await permission(), 'danger-full-access');
        await key('Escape');
        passed.push(`${theme}: default permission omitted; Full access requires confirmation, survives save and pre-fills on edit`);
        await click("button[aria-label='删除任务']"); await click('.automation-danger');
        await wait("document.querySelector('.automation-empty-start')");
        assert.equal(await js("document.querySelectorAll('.automation-create').length"), 1);
        assert.equal(await js("!!document.querySelector('.automations-list')"), false);
        passed.push(`${theme}: first creation reveals both panes and last deletion restores full-page empty view`);
        await load(theme, "loading"); assert.equal(await js("document.querySelector('.automations-page > .ui-loading-state[role=status]').textContent.includes('正在加载')"), true);
        passed.push(`${theme}: loading does not show empty invitation`);
        await load(theme, "error"); await wait("document.querySelector('[role=alert]')");
        assert.match(await js("document.querySelector('[role=alert]').textContent"), /SQLITE_BUSY/);
        assert.equal(await js("!!document.querySelector('.automations-page > .ui-empty-state')"), false);
        passed.push(`${theme}: real fixture error retained, no false empty state`);
        await load(theme, "save-error"); await click(create); await wait("document.querySelector('dialog')?.open");
        await type(name, "保存错误验收"); await type(prompt, "用于检查保存失败后的编辑和错误展示。"); await chooseWorkspace(); await click(save);
        await wait("document.querySelector('dialog [role=alert]')");
        assert.match(await js("document.querySelector('dialog [role=alert]').textContent"), /schedule.start_at/);
        assert.equal(await js("document.querySelector('input[name=name]').disabled"), false);
        passed.push(`${theme}: save failure retains diagnostic and allows correction`);
      }

      {
        await load(theme, scenario);
        const resume = ".automation-detail > .automation-actions > button:nth-child(2)";
        await click(resume); await wait("document.querySelector('dialog')?.open");
        assert.equal(await js("document.activeElement.type"), "datetime-local");
        assert.equal(await js("document.activeElement.value"), "");
        assert.equal(await js("document.querySelector('dialog button[type=submit]').textContent"), "保存并恢复");
        await noOverflow();
        await key("Escape"); await wait("!document.querySelector('dialog')");
        assert.match(await js("document.querySelector('.automation-eyebrow').textContent"), /已暂停/);
        assert.equal(await js("document.activeElement === document.querySelector(" + JSON.stringify(resume) + ")"), true);
        await click(resume); await wait("document.querySelector('dialog')?.open");
        await click(save);
        assert.equal(await js("document.querySelector('input[type=datetime-local]').validity.valueMissing"), true);
        async function dateInput(value) {
          await js(`(() => { const input=document.querySelector('input[type=datetime-local]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true})); })()`);
        }
        await dateInput(new Date(Date.now() - 3600_000).toISOString().slice(0, 16)); await click(save);
        await wait("document.querySelector('dialog [role=alert]')");
        assert.match(await js("document.querySelector('dialog [role=alert]').textContent"), /未来的时间/);
        await dateInput(new Date(Date.now() + 3600_000).toISOString().slice(0, 16));
        await click(save);
        if (scenario === "resume-error") {
          await wait("document.querySelector('dialog').getAttribute('aria-busy') === 'true'");
          assert.equal(await js("document.querySelector('input[type=datetime-local]').matches(':disabled')"), true);
          await key("Escape"); assert.equal(await js("document.querySelector('dialog').open"), true);
          await js("window.finishRequest()");
          await wait("document.querySelector('dialog [role=alert]')?.textContent.includes('connection lost')");
          assert.match(await js("document.querySelector('dialog [role=alert]').textContent"), /Fixture: connection lost/);
          assert.equal(await js("document.querySelector('input[type=datetime-local]').disabled"), false);
          await click(save); // The successful save's version must be used on retry.
        }
        await wait("!document.querySelector('dialog')");
        await wait("document.querySelector('.automation-eyebrow').textContent.includes('已启用')");
        assert.equal(await js("document.querySelector('.automation-prompt').textContent"), "保留原提示词");
        assert.equal(await js("document.querySelectorAll('.automation-runs li').length"), 0);
        passed.push(`${theme}: ${scenario} requires a new future time; cancel preserves pause; save resumes without immediate execution`);
        // The fixture service survives page reloads; remove this scenario's plan.
        await click("button[aria-label='删除任务']"); await click('.automation-danger');
        await wait("document.querySelector('.automation-empty-start')");
      }

      await load(theme, "pending"); await click(create); await wait("document.querySelector('dialog')?.open");
      await type(name, "保存中状态验收"); await type(prompt, "检查请求期间的字段和按钮状态。");
      await chooseWorkspace(); await click('.automation-advanced-toggle'); await select('schedule', 'weekly');
      await wait("document.querySelector('input[name=weekdays]:checked')");
      await click("dialog:modal .ui-dialog-footer-start button"); await wait("document.querySelector('dialog').getAttribute('aria-busy') === 'true'");
      for (const selector of [name, prompt, "select[name=workspace]", "button[name=schedule]", "button[name=time]", "input[name=weekdays]:checked", "select[name=conversation]", save]) {
        assert.equal((await measure(selector)).disabled, true, selector);
        const visible = selector === "input[name=weekdays]:checked" ? selector + " + .ui-chip-body" : selector;
        const d = await measure(visible); assert.equal(d.opacity, "1", selector);
        assert.equal(d.color, d.expected.disabledInk, selector); assert.equal(d.background, d.expected.disabledFill, selector);
        await hover(selector); assert.equal((await measure(visible)).background, d.background);
      }
      await key("Escape"); assert.equal(await js("document.querySelector('dialog').open"), true);
      await js("window.finishRequest()");
      await wait("document.querySelector('dialog').getAttribute('aria-busy') === 'false'");
      assert.equal(await js("document.querySelector('input[name=name]').matches(':disabled')"), false);
      passed.push(`${theme}: pending request explains disabled controls, preserves hover colors, prevents dismissal and restores editing`);
      await key("Escape");
      await resize(390, 844); await noOverflow();
      await click(create); await wait("document.querySelector('dialog')?.open"); await noOverflow();
      await tabTo(save); assert.equal(await js("document.activeElement.type"), "submit");
      passed.push(`${theme}: 390px page and dialog do not overflow; footer reachable by keyboard`);
      await resize(1280, 1000);
      await require('./schedule-controls.cjs')({ select, chooseWorkspace, theme, resize, js, load, wait, click, hover, key, tabTo, type, measure, noOverflow, passed, saveWithPendingList });
    }
    assert.deepEqual(errors, []);
    console.log("LXE_AUTOMATIONS_RESULT=" + JSON.stringify({ passed, errors }));
    win.destroy(); app.exit(0);
  } catch (error) { console.error({ completed: passed, errors, error }); win.destroy(); app.exit(1); }
});
