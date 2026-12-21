const setAnimations = require("./set-animations.cjs");
// Only the local component gallery is loaded. Browser input events exercise real pseudo states.
// Shared fields are covered on the real Automations page (test/features/automations); this runner
// covers the conversation, composer, choice controls, menus, feedback, tooltips and navigation.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const checkDashboard = require("./gallery-dashboard.cjs");
const checkPreview = require("./gallery-preview.cjs");
const checkNavigation = require("./gallery-navigation.cjs");
const checkFocus = require("./gallery-focus.cjs");
const checkConversation = require("./gallery-conversation.cjs");
const [profile, url] = process.argv.slice(2);
app.disableHardwareAcceleration();
app.setPath("userData", profile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runTheme(theme) {
  const passed = [], errors = [], timings = {};
  // Each theme owns its input focus, storage and request filter.
  const win = new BrowserWindow({ width: 1340, height: 1000, show: false,
    webPreferences: { partition: "gallery-" + theme, offscreen: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const js = code => win.webContents.executeJavaScript(code).catch(error => {
    throw new Error(`${error.message}\n${code}\n${errors.join("\n")}`);
  });
  win.webContents.session.webRequest.onBeforeRequest((request, callback) => {
    const local = request.url.startsWith(new URL(url).origin + "/") || /^(data:|blob:)/.test(request.url);
    if (!local) errors.push(`Unexpected request: ${request.url}`);
    callback({ cancel: !local });
  });
  win.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
  win.webContents.on("render-process-gone", (_, details) => { console.error(theme, details); app.exit(1); });
  const settle = () => js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  const themeColor = token => js(`(() => {
    const sample = document.createElement('span');
    sample.style.backgroundColor = 'var(' + ${JSON.stringify(token)} + ')';
    document.body.append(sample);
    const color = getComputedStyle(sample).backgroundColor;
    sample.remove();
    return color;
  })()`);
  const token = (name, prop) => js(`(() => {
    const el = document.body.appendChild(document.createElement('span'));
    el.style[${JSON.stringify(prop)}] = 'var(' + ${JSON.stringify(name)} + ')';
    const value = getComputedStyle(el)[${JSON.stringify(prop)}]; el.remove(); return value;
  })()`);
  async function wait(code) {
    for (let i = 0; i < 160; i++) { if (await js(code)) return; await delay(25); }
    throw new Error(`Timed out: ${code}\n${await js("document.body.innerText.slice(0, 2000)")}`);
  }
  async function load(component, clock = "") {
    await win.loadURL(`${url}?sample=1&component=${component}&theme=${theme}&clock=${clock}`);
    await wait("Boolean(document.querySelector('.sample-root'))");
    assert.equal(await js("document.documentElement.dataset.theme"), theme);
    assert.ok(await js(`document.body.classList.contains('sample-${component}')`), component);
    if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach("1.3");
    await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await js("document.fonts.ready");
    await settle();
    win.webContents.sendInputEvent({ type: "mouseMove", x: 1, y: 1 });
  }
  async function visit(component, check) {
    const start = performance.now();
    try {
      await load(component);
      const result = await check();
      timings[component] = Math.round(performance.now() - start);
      return result;
    } catch (error) {
      console.error(`Gallery failed in ${theme}/${component}`, errors);
      throw error;
    }
  }
  function sendKey(keyCode, modifiers = []) {
    win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if (keyCode === "Enter") win.webContents.sendInputEvent({ type: "char", keyCode: "\r" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
  }
  async function key(keyCode, modifiers) {
    sendKey(keyCode, modifiers);
    await settle();
  }
  async function hover(selector, center = false) {
    const point = await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw Error("Missing target"); el.scrollIntoView({block:"nearest"}); const r = el.getBoundingClientRect(); return {x:Math.round(r.x + (${center} ? r.width/2 : Math.min(r.width/2, 100))),y:Math.round(r.y + r.height/2)}; })()`);
    win.webContents.sendInputEvent({ type: "mouseMove", ...point });
    await wait(`document.querySelector(${JSON.stringify(selector)})?.matches(':hover')`);
    return point;
  }
  async function click(selector, center = false) {
    const point = await hover(selector, center);
    win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
    win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
    await settle();
  }
  async function tabTo(selector) {
    // Traverse the real tab order; no synthetic .focus() or forced pseudo classes.
    for (let i = 0; i < 40; i++) {
      // Wait for delivery of this Tab before inspecting focus. Paint-dependent
      // checks wait for their own animation or frame at the destination.
      await js(`window.galleryTabUp = false;
        window.addEventListener("keyup", event => { window.galleryTabUp = event.key === "Tab"; },
          { once: true, capture: true })`);
      sendKey("Tab");
      await wait("window.galleryTabUp");
      if (await js(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`)) {
        assert.equal(await js("document.activeElement.matches(':focus-visible')"), true); return;
      }
    }
    throw new Error(`Tab did not reach ${selector}`);
  }
  async function measure(selector) {
    // A fixed settle can end mid-transition on a slow runner; read the colours once this element's transitions finish.
    return js(`(async () => {
      const el = document.querySelector(${JSON.stringify(selector)});
      await Promise.all(el.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {})));
      const s = getComputedStyle(el), r = el.getBoundingClientRect();
      const color = selector => { const child = el.querySelector(selector); return child ? getComputedStyle(child).color : null; };
      return {background:s.backgroundColor,shadow:s.boxShadow,opacity:s.opacity,width:r.width,height:r.height,
        name:color('.tool-op-name'),argument:color('.tool-op-argument'),
        ancestorBackground:el.closest('.session-index-item') ? getComputedStyle(el.closest('.session-index-item')).backgroundColor : null};
    })()`);
  }
  const axNodes = async () => (await win.webContents.debugger.sendCommand("Accessibility.getFullAXTree")).nodes;
  async function checkTables() {
    const names = ["文件检查结果", "仓库库存", "工具调用记录"];
    const tree = await axNodes();
    for (const name of names) {
      assert.ok(tree.some(n => !n.ignored && n.role.value === "table" && n.name.value === name), name);
    }
    assert.deepEqual(await js(`[...document.querySelectorAll('.ui-table')].map(t =>
      [...t.tHead.rows[0].cells].map(cell => cell.scope))`), [3, 6, 2].map(length => Array(length).fill("col")));
    passed.push(`table/${theme}: accessible names and column headers`);

    const short = 'table[aria-label="文件检查结果"]';
    const cellStyle = selector => js(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
      return [s.color, s.fontWeight, s.fontSize, s.borderBottom]; })()`);
    assert.deepEqual(await cellStyle(short + " th"), [await themeColor("--text-soft"),
      await token("--font-weight-medium", "fontWeight"), await token("--font-size-small", "fontSize"),
      "1px solid " + await themeColor("--border")]);
    assert.equal((await cellStyle(short + " tbody td"))[3], "1px solid " + await themeColor("--fill"));
    assert.equal(await js(`[...document.querySelectorAll('${short} tbody tr:last-child td')].every(el => getComputedStyle(el).borderBottomWidth === '0px')`), true);
    passed.push(`table/${theme}: header typography and dividers through the penultimate row`);

    const row = short + " tbody tr";
    const rowColors = () => js(`(() => { const tr = document.querySelector('${row}');
      return [tr, ...tr.cells].map(el => getComputedStyle(el).backgroundColor); })()`);
    const resting = await rowColors();
    await hover(row + " td");
    assert.deepEqual(await rowColors(), resting);
    const noteLines = await js(`(() => { const range = document.createRange();
      range.selectNodeContents(document.querySelector('.gallery-cell-note')); return range.getClientRects().length; })()`);
    assert.ok(noteLines > 1);
    assert.equal(await js(`document.querySelectorAll('${short} td .ui-badge').length`), 2);
    passed.push(`table/${theme}: static row hover, wrapped note and status badges`);

    assert.ok(await js(`(() => { const cells = [...document.querySelectorAll('.ui-table [data-numeric]')];
      return cells.some(el => el.tagName === 'TH') && cells.some(el => el.tagName === 'TD') &&
        cells.every(el => getComputedStyle(el).textAlign === 'end' && getComputedStyle(el).fontVariantNumeric === 'tabular-nums'); })()`));
    passed.push(`table/${theme}: end alignment and tabular numbers`);

    const wide = '.ui-table-scroll:has(> table[aria-label="仓库库存"])';
    await tabTo(wide);
    assert.ok(await js(`document.activeElement.scrollWidth > document.activeElement.clientWidth && document.activeElement.scrollLeft === 0`));
    await key("Right");
    await wait(`document.activeElement.matches('${wide}') && document.activeElement.scrollLeft > 0`);
    passed.push(`table/${theme}: Tab reaches the horizontal scroller and Right scrolls it`);

    const sticky = await js(`(async () => {
      const table = document.querySelector('.ui-panel table'), head = table.tHead;
      const scroller = table.parentElement, top = () => head.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const before = top();
      scroller.scrollTop = scroller.clientHeight;
      await new Promise(requestAnimationFrame);
      return { before, after: top(), scroll: scroller.scrollTop, height: scroller.clientHeight,
        header: getComputedStyle(head).backgroundColor, panel: getComputedStyle(table.closest('.ui-panel')).backgroundColor };
    })()`);
    assert.ok(sticky.scroll >= sticky.height && Math.abs(sticky.before) <= 1 && Math.abs(sticky.after) <= 1, JSON.stringify(sticky));
    assert.equal(sticky.header, sticky.panel);
    assert.equal(sticky.header, await themeColor("--surface"));
    assert.match(sticky.header, /^rgb\(/);
    passed.push(`table/${theme}: scrolled header stays at the top on the opaque panel surface`);

    assert.equal(await js("getComputedStyle(document.querySelector('.message-markdown td')).backgroundColor"), await themeColor("--fill"));
    passed.push(`table/${theme}: message Markdown keeps its tiled cell background`);
  }
  async function checkTabs() {
    const selected = "document.querySelector('[role=tab][aria-selected=true]')";
    const panel = "document.querySelector('[role=tabpanel]')";
    await tabTo("[role=tab]");
    async function active(index) {
      assert.ok(await js(`(() => {
        const tabs = [...document.querySelectorAll('[role=tab]')], tab = tabs[${index}], panel = ${panel};
        return ${selected} === tab && document.activeElement === tab && panel.ariaLabelledByElements[0] === tab &&
          tabs.every((el, i) => el.ariaControlsElements[0] === panel && el.tabIndex === (i === ${index} ? 0 : -1) &&
            el.ariaSelected === String(i === ${index})) && panel.textContent === tab.textContent + '账户设置';
      })()`), "active tab, roving focus and labelled panel at index " + index);
    }
    await active(0);
    const tree = await axNodes();
    assert.ok(tree.some(n => !n.ignored && n.role.value === "tablist" && n.name.value === "账户设置"));
    assert.ok(tree.some(n => !n.ignored && n.role.value === "tab" && /雅仓.*有未保存的更改/.test(n.name.value)));
    passed.push(`tabs/${theme}: labels, panel relationship, roving focus and accessible adornment`);
    await key("Left"); await active(7);
    await key("Right"); await active(0);
    await key("End"); await active(7);
    assert.ok(await js(`(() => { const tab = ${selected}, list = tab.parentElement;
      return list.scrollWidth > list.clientWidth && list.scrollLeft > 0 &&
        tab.getBoundingClientRect().right <= list.getBoundingClientRect().right + 1; })()`));
    await key("Home"); await active(0);
    passed.push(`tabs/${theme}: both wraps, Home/End and scroll to the active panel tab`);
    await js("document.querySelector('[role=tablist]').dir = 'rtl'");
    await key("Right"); await active(7); await key("Left"); await active(0);
    await js("document.querySelectorAll('[role=tab]')[1].focus()");
    await active(1);
    passed.push(`tabs/${theme}: reversed horizontal arrows in RTL and automatic activation on focus`);
    await key("Tab");
    const nav = "nav[aria-label=工作台]";
    assert.ok(await js(`document.activeElement.matches('${nav} button:first-child[aria-current=page]')`));
    await key("Right");
    assert.ok(await js(`document.activeElement.matches('${nav} button:first-child')`));
    await key("Tab");
    assert.ok(await js(`document.activeElement.matches('${nav} button:last-child:not([aria-current])')`));
    await key("Enter");
    assert.ok(await js(`document.querySelectorAll('${nav} [aria-current]').length === 1 && document.activeElement.ariaCurrent === 'page'`));
    passed.push(`view-nav/${theme}: native Tab order and current page moves on activation`);
  }

  async function checkToasts() {
    // Record which live regions were present without text before the DOM update.
    await js(`window.primed = new WeakSet(); new MutationObserver(() => {
      for (const el of document.querySelectorAll('.ui-toast:empty')) window.primed.add(el);
    }).observe(document.body, {childList:true, subtree:true}); true`);
    for (const [tone, role, fill, border, ink] of [
      ["success", "status", "--success-soft", "--success-border", "--success"],
      ["danger", "alert", "--danger-soft", "--danger-border", "--danger"],
      ["neutral", "status", "--fill", "--border", "--text-soft"],
    ]) {
      await click("#toast-" + tone);
      const host = ".ui-toast[data-tone=" + tone + "]";
      await wait(`document.querySelector('${host} button')`);
      const jsHost = `document.querySelector('${host}')`;
      assert.equal(await js(jsHost + ".role"), role);
      assert.ok(await js("window.primed.has(" + jsHost + ")"));
      const styles = await js(`(() => { const el = ${jsHost}, style = getComputedStyle(el.firstElementChild);
        return [style.backgroundColor, style.borderTopColor, style.color, getComputedStyle(el).boxShadow]; })()`);
      assert.deepEqual(styles, [await themeColor(fill), await themeColor(border), await themeColor(ink), await token("--shadow-md", "boxShadow")]);
      const { root } = await win.webContents.debugger.sendCommand("DOM.getDocument");
      const { nodeId } = await win.webContents.debugger.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector: host });
      const { nodes } = await win.webContents.debugger.sendCommand("Accessibility.getPartialAXTree", { nodeId });
      assert.equal(nodes[0].ignored, false);
      assert.equal(nodes[0].role.value, role);
      assert.ok(nodes[0].properties.some(p => p.name === "live" && p.value.value === (role === "alert" ? "assertive" : "polite")));
      passed.push(`toast/${theme}/${tone}: primed live role, tone tokens and elevation`);
    }
    await wait("[...document.querySelectorAll('.ui-toast')].every(el => !el.getAnimations().length)");
    await click(".ui-toast details summary");
    assert.ok(await js("document.querySelector('.ui-toast details[open] pre').textContent.includes('EACCES')"));
    // Wait for entry animation to finish before comparing the visible edges.
    await wait("[...document.querySelectorAll('.ui-toast')].every(el => !el.getAnimations().length)");
    assert.ok(await js(`(() => {
      const els = [...document.querySelectorAll('.ui-toast-region:popover-open > .ui-toast')];
      const [a,b,c] = els.map(el => el.getBoundingClientRect());
      return els.map(el => el.dataset.tone).join() === 'success,danger,neutral' &&
        b.top - a.bottom === 8 && c.top - b.bottom === 8 && c.right === innerWidth - 16 &&
        c.bottom === innerHeight - 16 && c.width === 420 && b.height > a.height &&
        els.every(el => el.scrollWidth === el.clientWidth);
    })()`));
    passed.push(`toast/${theme}: wrapped details and newest at the bottom with clear spacing`);
    await click("#toast-dialog"); await wait("document.querySelector('dialog:modal')");
    await setAnimations(js, false); await click("#toast-dialog-save");
    const latest = ".ui-toast-region > .ui-toast:last-child";
    await wait(`document.querySelectorAll('.ui-toast').length === 4 && document.querySelector('${latest} button')`);
    assert.ok(await js(`(() => { const el = document.querySelector('${latest}'), rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2)); })()`));
    assert.ok(await js(`!document.querySelector('${latest}').getAnimations().length`));
    await click(".ui-toast details summary");
    assert.ok(await js("document.activeElement.matches('.ui-toast summary')"));
    await key("Escape");
    await wait("!document.querySelector('dialog:modal') && document.querySelectorAll('.ui-toast-region:popover-open > .ui-toast').length === 4");
    await click(latest + " button");
    await wait("document.querySelectorAll('.ui-toast').length === 3");
    passed.push(`toast/${theme}: modal hit testing, Escape preserves stack, reduced motion`);
    await setAnimations(js, true);
    // Stretch only these transitions and finish them ourselves, independent of frame timing.
    await js(`{
      const stack = document.querySelector('.ui-toast-region');
      stack.style.setProperty('--duration-fast', '5000ms');
      stack.style.setProperty('--duration-base', '5000ms');
      stack.querySelector('[data-tone=danger] button.ui-notice-dismiss').click();
    }`);
    const exiting = "document.querySelector('.ui-toast[inert]')";
    await wait(`${exiting}?.getAnimations().some(a => a.transitionProperty === 'opacity')`);
    await js(`${exiting}.getAnimations().forEach(a => a.finish())`);
    const remaining = "document.querySelector('.ui-toast[data-tone=success]')";
    await wait(`${remaining}.getAnimations().some(a => a.effect.getKeyframes()[0].translate)`);
    assert.equal(await js(`getComputedStyle(${remaining}.parentElement).overflow`), "visible");
    await js(`${remaining}.getAnimations().forEach(a => a.finish())`);
    assert.equal(await js("document.querySelectorAll('.ui-toast').length"), 2);
    passed.push(`toast/${theme}: inert exit and surviving toast settles into the gap`);
    const checkDismissal = async (visible, remainingMs) => {
      await wait("toastClock.pending === 1");
      assert.equal(await js(`toastClock.advance(${remainingMs - 1})`), 0, "no early dismissal");
      assert.equal(await js("document.querySelectorAll('.ui-toast:not([inert])').length"), visible);
      assert.equal(await js("toastClock.advance(1)"), 1, "one dismissal at the deadline");
    };
    for (const hold of ["hover", "focus"]) {
      await load("toast", "toast");
      await click("#toast-pair");
      const first = ".ui-toast[data-tone=success]";
      await wait(`document.querySelector('${first} button') && document.querySelector('.ui-toast[data-tone=neutral] button')`);
      // Pause part way through so resuming the old deadline cannot pass as a restart.
      await wait("toastClock.pending === 2");
      assert.equal(await js("toastClock.advance(300)"), 0);
      await hover(first);
      if (hold === "focus") {
        await js(`document.querySelector('${first} button').focus()`);
        await hover("#toast-pair");
      } else {
        await js(`document.querySelector('${first} button').focus(); document.querySelector('#toast-pair').focus()`);
      }
      // Only the unpaused sibling should expire. Its exit animation stays real.
      await checkDismissal(2, 600);
      await wait("!document.querySelector('.ui-toast[data-tone=neutral]')");
      assert.ok(await js(`document.querySelector('${first}')?.matches('${hold === "focus" ? ":focus-within" : ":hover"}')`));
      if (hold === "focus") await js("document.querySelector('#toast-pair').focus()");
      else await hover("#toast-pair");
      await checkDismissal(1, 900);
      await wait("!document.querySelector('.ui-toast-region')");
      assert.equal(await js("toastClock.pending"), 0);
      passed.push(`toast/${theme}: ${hold} pauses independently, leaving restarts dismissal`);
    }
  }
  // Existing conversation suites check standard-size picker spacing and plain quotes.
  // Combine the large type, narrow column and a mixed draft in one gallery visit.
  async function checkComposer() {
    await click('.gallery-composer-options .ui-segment:has([value="narrow"])');
    await click('.gallery-composer-options .ui-segment:has([value="large"])');
    await click("#quote-summary");
    await click(".conversation-attach-button");
    await wait("document.querySelector('.input-attachment-file') && document.querySelector('.input-attachment-preview')?.naturalWidth");
    const layout = await js(`(() => {
      const get = selector => document.querySelector(selector);
      const box = get('.conversation-compose-box');
      const quote = get('.message-quote-open > span');
      const close = get('.composer-quotes .quote-icon');
      const rect = close.getBoundingClientRect();
      const center = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      const controls = ['.conversation-context-trigger', '.conversation-compose-trailing .conversation-model-trigger',
        '.conversation-thinking-trigger', '.conversation-send-button'].map(get);
      const [, model, thinking, send] = controls;
      const labels = [get('.conversation-model-name'), get('.conversation-thinking-trigger > span'),
        model.querySelector('[data-provider-mark]')];
      return {
        font: document.documentElement.dataset.fontSize, width: box.offsetWidth, overflow: box.scrollWidth - box.clientWidth,
        clipped: quote.scrollWidth > quote.clientWidth,
        reachable: close.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)),
        aligned: [...controls, ...labels].every(el => Math.abs(center(el) - center(send)) < 1),
        gap: send.getBoundingClientRect().left - thinking.getBoundingClientRect().right,
        ready: !send.disabled && send.dataset.mode === 'send',
      };
    })()`);
    assert.equal(layout.font, "large");
    assert.equal(layout.width, 300);
    assert.ok(layout.overflow <= 1 && layout.clipped && layout.reachable, JSON.stringify(layout));
    assert.ok(layout.aligned && layout.gap >= 16 && layout.ready, JSON.stringify(layout));
    passed.push(`composer/${theme}: large type, quote removal and toolbar fit with mixed attachments`);
  }
  try {
    await visit("conversation", async () => {
      passed.push(...await checkConversation({ theme, js, wait, settle, click, hover, themeColor }));
    });
    const contrast = await visit("focus", () => checkFocus({ win, js, theme, tabTo, click, key, settle, themeColor, measure }));
    passed.push(`focus/${theme}: keyboard indicators, pointer modality, contrast and question field growth`);
    await visit("tabs", checkTabs);
    await visit("table", checkTables);
    await visit("toast", checkToasts);
    await visit("composer", checkComposer);
    await visit("surface", async () => {
      const surface = id => "document.getElementById(" + JSON.stringify(id) + ")";
      const backing = "getComputedStyle(" + surface("surface-first") + ", '::before')";
      for (const [id, fill, shadow] of [["surface-panel", "--surface", await token("--shadow-sm", "boxShadow")], ["surface-static", "--bg", "none"]]) {
        const style = "getComputedStyle(" + surface(id) + ")";
        assert.equal(await js(style + ".backgroundColor"), await themeColor(fill));
        assert.equal(await js(style + ".border"), "1px solid " + await themeColor("--border"));
        assert.equal(await js(style + ".boxShadow"), shadow);
        assert.equal(await js(style + ".borderRadius"), await token("--radius-lg", "borderRadius"));
      }
      passed.push(`surface/${theme}: resting colors, borders, radii and elevation`);
      assert.ok(await js(`(() => {
        const el = document.querySelector('#surface-panel'), h = el.querySelector('h2');
        return el.tagName === 'SECTION' && el.ariaLabelledByElements[0] === h &&
          h.clientHeight > parseFloat(getComputedStyle(h).lineHeight);
      })()`));
      passed.push(`surface/${theme}: labelled section and wrapped heading`);
      assert.equal(await js(backing + ".backgroundColor"), await themeColor("--bg"));
      // Click in the padding, outside the link text and the secondary button.
      const point = await js(`(() => { const r = document.querySelector('#surface-first').getBoundingClientRect();
        return {x: Math.round(r.left + 4), y: Math.round(r.top + 4)}; })()`);
      win.webContents.sendInputEvent({type: "mouseMove", ...point});
      // Hover tints the card with --fill over its own --bg, the same direction as buttons and menu items.
      const tint = "linear-gradient(" + await themeColor("--fill") + ", " + await themeColor("--fill") + ")";
      await wait(backing + ".backgroundColor === " + JSON.stringify(await themeColor("--bg")) + " && " + backing + ".backgroundImage === " + JSON.stringify(tint));
      win.webContents.sendInputEvent({type: "mouseDown", button: "left", clickCount: 1, ...point});
      await wait(backing + ".transform === 'matrix(0.99, 0, 0, 0.99, 0, 0)'");
      win.webContents.sendInputEvent({type: "mouseUp", button: "left", clickCount: 1, ...point});
      const counts = (opens, pins) => wait(surface("surface-counts") + ".value === " + JSON.stringify(`打开 ${opens} 次，收藏 ${pins} 次`));
      await counts(1, 0);
      passed.push(`surface/${theme}: hover, press and stretched hit area`);
      await tabTo("#surface-open");
      assert.equal((await measure("#surface-first")).shadow, await token("--focus-shadow", "boxShadow"));
      await key("Enter"); await counts(2, 0);
      await click("#surface-pin", true); await counts(2, 1);
      passed.push(`surface/${theme}: Tab focus ring, Enter and independent inner action`);
      await setAnimations(js, false);
      await wait(backing + ".transitionDuration === '0s' && " + backing + ".transitionProperty === 'none'");
      await setAnimations(js, true);
      passed.push(`surface/${theme}: reduced motion disables backing transitions`);
      const raised = "getComputedStyle(" + surface("surface-raised") + ", '::before')";
      assert.equal(await js(raised + ".backgroundColor"), await themeColor("--surface"));
      assert.equal(await js(raised + ".borderColor"), await themeColor("--border-strong"));
      assert.equal(await js(raised + ".backgroundImage"), "none");
      // A button shrinks to its content even as a block, so check the link really spans the card.
      assert.ok(await js(`(() => {
        const card = document.querySelector('#surface-raised'), link = card.querySelector('.ui-card-link');
        const pad = parseFloat(getComputedStyle(card).paddingRight), box = card.getBoundingClientRect();
        const contentRight = box.left + card.clientLeft + card.clientWidth - pad;
        return Math.abs(link.getBoundingClientRect().width - (card.clientWidth - 2 * pad)) < 1 &&
          Math.abs(document.querySelector('#surface-raised-end').getBoundingClientRect().right - contentRight) < 1;
      })()`), "card link spans the card and trailing content reaches its edge");
      const raisedPoint = await js(`(() => { const r = document.querySelector('#surface-raised').getBoundingClientRect();
        return {x: Math.round(r.left + 4), y: Math.round(r.top + 4)}; })()`);
      win.webContents.sendInputEvent({type: "mouseMove", ...raisedPoint});
      await wait(raised + ".backgroundColor === " + JSON.stringify(await themeColor("--surface")) + " && " + raised + ".backgroundImage === " + JSON.stringify(tint));
      passed.push(`surface/${theme}: raised card fill, edge, hover tint and full-width link`);
    });
    await visit("tooltip", async () => {
      const bubble = ".ui-tooltip:popover-open";
      const showing = text => wait(`document.querySelector('${bubble}')?.textContent === ${JSON.stringify(text)}`);
      await js(`(() => {
        const copy = document.querySelector('#hint-copy'), pin = document.querySelector('#hint-pin');
        const description = document.querySelector('#hint-description');
        const nameBubble = [...document.querySelectorAll('.ui-tooltip')].find(el => el.textContent === '复制');
        window.hintTimes = {};
        copy.addEventListener('pointerenter', () => { hintTimes.enter = performance.now(); });
        nameBubble.addEventListener('beforetoggle', event => { hintTimes[event.newState] = performance.now(); });
        pin.addEventListener('pointerenter', () => {
          hintTimes.neighbour = performance.now();
          hintTimes.immediate = document.querySelector('.ui-tooltip:popover-open')?.textContent;
        });
        description.addEventListener('focus', () => {
          requestAnimationFrame(() => { hintTimes.focus = description.ariaDescribedByElements[0]?.matches(':popover-open'); });
        });
      })()`);
      assert.ok(await js(`(() => {
        const described = document.querySelector('#hint-description').ariaDescribedByElements[0];
        return described?.matches('[role=tooltip][popover=hint]') && described.parentElement === document.body &&
          !described.matches(':popover-open') && !document.querySelector('#hint-copy').hasAttribute('aria-describedby');
      })()`));
      await hover("#hint-copy");
      await showing("复制");
      assert.ok(await js("hintTimes.open - hintTimes.enter >= 499"), "initial hover waited for the 500 ms delay");
      assert.ok(await js(`document.querySelector('${bubble}').matches('[aria-hidden=true]')`));
      assert.equal((await measure(bubble)).background, await themeColor("--tooltip-bg"));
      assert.equal(await js(`getComputedStyle(document.querySelector('${bubble}')).color`), await themeColor("--tooltip-fg"));
      passed.push(`tooltip/${theme}: delayed hover, themed colors and accessible name/description`);
      await hover("#hint-pin");
      assert.ok(await js("hintTimes.neighbour - hintTimes.closed < 300 && hintTimes.immediate === '置顶'"), "immediate neighbour");
      await hover("#hint-delete", true);
      await showing("删除");
      assert.ok(await js("document.querySelector('#hint-delete').disabled"));
      win.webContents.sendInputEvent({ type: "mouseMove", x: 1, y: 1 });
      await wait(`!document.querySelector('${bubble}')`);
      passed.push(`tooltip/${theme}: neighbour, disabled button and pointer leave`);
      await tabTo("#hint-description");
      await wait("Object.hasOwn(hintTimes, 'focus')");
      assert.equal(await js("hintTimes.focus"), true);
      await key("Escape");
      await wait(`!document.querySelector('${bubble}')`);
      await hover("#hint-wrap");
      await wait(`document.querySelector('${bubble}')?.textContent.endsWith('/report.csv')`);
      assert.ok(await js(`(() => { const el = document.querySelector('${bubble}'); return el.scrollWidth <= el.clientWidth &&
        el.clientHeight > 2 * parseFloat(getComputedStyle(el).lineHeight); })()`));
      passed.push(`tooltip/${theme}: immediate Tab focus, Escape and wrapping`);
      await click("#hint-wrap");
      assert.ok(await js(`document.activeElement.id === 'hint-wrap' && !document.querySelector('${bubble}')`));
      await click("#hint-description"); await wait("document.querySelector('dialog:modal')");
      await setAnimations(js, false);
      await tabTo("dialog:modal .ui-icon-button");
      await showing(await js("document.activeElement.getAttribute('aria-label')"));
      assert.equal(await js(`getComputedStyle(document.querySelector('${bubble}')).transitionDuration`), "0s");
      await key("Escape"); await wait(`document.querySelector('dialog:modal') && !document.querySelector('${bubble}')`);
      await key("Escape"); await wait("!document.querySelector('dialog:modal')");
      await setAnimations(js, true);
      passed.push(`tooltip/${theme}: pointer down, reduced motion and Tab/Escape inside modal dialog`);
      for (const [selector, text] of [["#hint-right", "窗口右侧的说明"], ["#hint-bottom", "窗口底部的说明"]]) {
        await hover(selector); await showing(text);
        assert.ok(await js(`(() => {
          const r = document.querySelector('${bubble}').getBoundingClientRect(), a = document.querySelector('${selector}').getBoundingClientRect();
          return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
            (${selector === "#hint-right"} ? r.right <= a.left : r.bottom <= a.top);
        })()`));
      }
      passed.push(`tooltip/${theme}: right and bottom edge flip inside viewport`);
      await click("#hint-menu-trigger");
      const menuOpen = "document.querySelector('[role=menu]:popover-open')";
      await wait(menuOpen);
      await hover("#hint-copy"); await showing("复制");
      assert.ok(await js(`!!${menuOpen}`));
      await key("Down"); await showing("在文件管理器中显示所选文件");
      await key("Escape"); await wait(`!document.querySelector('${bubble}') && ${menuOpen}`);
      await key("Escape"); await wait(`!${menuOpen}`);
      // Focus restored to the trigger after a layer closes is not keyboard navigation: no bubble, one Escape per layer.
      await wait("document.activeElement === document.querySelector('#hint-menu-trigger')");
      assert.ok(await js(`!document.querySelector('${bubble}')`), "restored focus shows no tooltip");
      passed.push(`tooltip/${theme}: hover and keyboard help preserve open menu until second Escape`);
    });
    await visit("feedback", async () => {
      await setAnimations(js, true);
      await js("document.querySelector('#feedback-spinners').scrollIntoView({block:'center'})");
      await wait("document.querySelector('#feedback-spinners svg').getAnimations()[0]?.playState === 'running'");
      assert.ok(await js(`Array.from(document.querySelectorAll('#feedback-spinners svg')).every(arc => {
        const s = getComputedStyle(arc);
        return arc.getAnimations()[0]?.playState === 'running' && s.animationDuration === '1s' &&
          s.animationTimingFunction === 'steps(24)' && s.animationIterationCount === 'infinite';
      })`));
      passed.push(`feedback/${theme}: all four arcs rotate continuously`);
      // Move the group out of view without changing its size or unmounting it.
      await js("document.querySelector('#feedback-spinners').style.translate = '0 -200vh'");
      await wait("[...document.querySelectorAll('#feedback-spinners svg')].every(arc => !arc.getAnimations().length)");
      await js("document.querySelector('#feedback-spinners').style.removeProperty('translate')");
      await wait("[...document.querySelectorAll('#feedback-spinners svg')].every(arc => arc.getAnimations()[0]?.startTime === 0)");
      await setAnimations(js, false);
      assert.ok(await js(`Array.from(document.querySelectorAll('#feedback-spinners svg')).every(arc =>
        !arc.getAnimations().length && arc.checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
        arc.getBoundingClientRect().width > 0)`));
      await setAnimations(js, true);
      passed.push(`feedback/${theme}: reduced motion leaves the stationary arcs visible`);
      assert.equal(await js("document.querySelectorAll('.ui-loading-state[role=status]').length"), 2);
      assert.equal(await js("document.querySelectorAll('.ui-inline-error[role=alert]').length"), 2);
      passed.push(`feedback/${theme}: status and alert semantics`);
      await tabTo("#feedback-retry button"); await key("Enter");
      assert.equal(await js("document.querySelector('#feedback-retry output').value"), "1");
      passed.push(`feedback/${theme}: keyboard retry`);
      assert.ok(await js(`(() => {
        const box = document.querySelector('#feedback-retry'), text = box.querySelector('.ui-inline-error-text');
        return box.scrollWidth <= box.clientWidth && text.scrollWidth <= text.clientWidth &&
          text.getBoundingClientRect().height > 2 * parseFloat(getComputedStyle(text).lineHeight);
      })()`));
      passed.push(`feedback/${theme}: multi-line diagnostic wraps inside the sample`);
    });
    await visit("field", async () => {
      // Choice controls: solid accent when checked, opaque fill when disabled, arrow keys move the segment.
      const fill = await themeColor("--fill");
      const accent = await themeColor("--accent");
      const thumb = await themeColor("--control-thumb");
      await click("#choice-switch input:enabled");
      win.webContents.sendInputEvent({ type: "mouseMove", x: 1, y: 1 }); await settle();
      for (const [id, surface] of [["checkbox", ""], ["chips", " + .ui-chip-body"], ["switch", ""]]) {
        const input = "#choice-" + id + " input";
        assert.equal((await measure(input + ":enabled:checked" + surface)).background, accent, id + " checked fill");
        const disabled = await measure(input + ":disabled" + surface);
        assert.equal(disabled.background, fill, id + " disabled fill");
        assert.equal(disabled.opacity, "1", id + " disabled opacity");
      }
      passed.push(`choice/${theme}: checked and disabled fills`);
      const group = '#choice-segmented [aria-label="时间范围"]';
      await tabTo(group + " input:checked");
      assert.equal(await js("document.activeElement.value"), "30");
      await key("Left");
      assert.equal(await js(`document.querySelector('${group} input:checked').value`), "7");
      assert.equal(await js("document.activeElement.value"), "7");
      assert.equal((await measure(group + " input:checked + .ui-segment-body")).background, thumb);
      passed.push(`choice/${theme}: arrow key selects and focuses the raised segment`);
    });
    await visit("menu", async () => {
      await setAnimations(js, true);
      const actions = '#menu-actions', sort = '#menu-sort', popup = '[role="menu"]:popover-open';
      const focused = () => js("document.activeElement.textContent");
      const closed = () => wait("!document.querySelector('.ui-popover:popover-open') && !document.querySelector('[aria-haspopup=menu][aria-expanded=true]')");
      // Input delivery can lag behind the two paint frames in key(). Wait for
      // the native popover, then check focus immediately without moving it.
      const opened = label => wait(`!!document.querySelector('[role=menu][aria-label="${label}"]:popover-open')`);
      await click(actions); await opened("更多操作");
      assert.equal(await focused(), "重命名");
      assert.equal((await measure(popup)).background, await themeColor("--surface-popover"));
      passed.push(`menu/${theme}: click opens the surface and focuses its first item`);

      const color = selector => js(`getComputedStyle(document.querySelector(${JSON.stringify(popup + " " + selector)})).color`);
      assert.equal(await color("[data-tone=danger]"), await themeColor("--danger"));
      assert.equal(await color(":disabled"), await themeColor("--text-disabled"));
      passed.push(`menu/${theme}: danger and disabled colors`);

      for (const [code, label] of [["Down", "复制"], ["Up", "重命名"], ["Up", "删除"], ["Down", "重命名"], ["End", "删除"], ["Home", "重命名"]]) {
        await key(code);
        assert.equal(await focused(), label, code);
      }
      passed.push(`menu/${theme}: arrows wrap, skip disabled items, Home and End jump`);

      // Make the exit finish on the same turn as the real ArrowUp, before React
      // reopens the menu. No wall-clock timing or scripted focus is involved.
      await js(`document.querySelector('${popup}').style.setProperty('--duration-fast', '5000ms')`);
      await key("Escape"); await closed();
      await js(`{
        const menu = document.querySelector('[role=menu][aria-label="更多操作"]');
        const exit = menu.getAnimations();
        if (!exit.some(a => a.transitionProperty === 'display')) throw Error('Missing menu exit transition');
        document.addEventListener('keydown', () => exit.forEach(a => a.finish()), { capture: true, once: true });
      }`);
      await key("Up"); await opened("更多操作");
      assert.equal(await focused(), "删除", "ArrowUp at the end of the exit transition");
      await js(`{
        const menu = document.querySelector('${popup}');
        menu.getAnimations().forEach(a => a.finish());
        menu.style.removeProperty('--duration-fast');
      }`);
      passed.push(`menu/${theme}: reopening at the exit boundary focuses the last enabled item`);

      await key("Escape"); await closed();
      assert.equal(await js("document.activeElement.id"), "menu-actions");
      passed.push(`menu/${theme}: Escape restores trigger focus`);

      await key("Up"); await opened("更多操作");
      assert.equal(await focused(), "删除");
      await key("Enter"); await closed();
      assert.equal(await js("document.querySelector('#menu-last').textContent"), "最近操作：删除");
      assert.equal(await js("document.activeElement.id"), "menu-actions");
      passed.push(`menu/${theme}: ArrowUp opens at the end and Enter runs the action`);

      await click(actions); await click(actions); await closed();
      passed.push(`menu/${theme}: a second trigger click keeps the menu closed`);
      await click(actions); await click(".sample-inspector summary", true); await closed();
      assert.equal(await js("document.activeElement.matches('.sample-inspector summary')"), true);
      passed.push(`menu/${theme}: outside click dismisses and keeps outside focus`);

      await tabTo(actions); await key("Down"); await opened("更多操作");
      assert.equal(await focused(), "重命名");
      await key("Tab"); await closed();
      assert.equal(await js("document.activeElement.id"), "menu-sort");
      await key("Enter"); await opened("排序");
      assert.equal(await js("document.activeElement.getAttribute('aria-checked')"), "true");
      assert.ok(await js("(() => { const r = document.querySelector(':popover-open').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()"));
      await key("Down"); await key("Enter"); await closed();
      await click(sort); await opened("排序");
      assert.equal(await js("document.querySelector(':popover-open [aria-checked=true] .ui-menu-item-text').textContent"), "按修改时间");
      passed.push(`menu/${theme}: Tab advances to the right-edge radio menu, which fits the viewport`);
      assert.equal(await color(".ui-menu-item-description"), await themeColor("--text-soft"));
      passed.push(`menu/${theme}: radio descriptions use the secondary text color`);
      await key("Escape"); await closed();
      await click("#filter-trigger"); await wait("document.querySelector('#filter-panel:popover-open')");
      await key("Tab");
      assert.ok(await js("document.activeElement.matches('#filter-panel input')"));
      await key("Escape"); await closed();
      assert.equal(await js("document.activeElement.id"), "filter-trigger");
      passed.push(`menu/${theme}: Tab enters the filter panel and Escape restores trigger focus`);
    });
    await visit("dashboard", async () => {
      passed.push(...await checkDashboard({ theme, js, wait, click, tabTo, key, measure, token, themeColor,
        insertText: value => win.webContents.insertText(value) }));
    });
    await visit("preview", async () => {
      passed.push(...await checkPreview({ theme, js, wait, click, tabTo, key, measure, token, themeColor }));
    });
    await visit("navigation", async () => {
      passed.push(...await checkNavigation({ theme, js, wait, hover, tabTo, key, measure, token }));
    });
    await visit("tool", async () => {
      // Tool rows keep status on the action label and use the full end of the row for arguments.
      for (const [status, label] of [["running", "运行中"], ["success", "已完成"], ["error", "执行失败"]]) {
        const selector = `#tool-${status} .tool-op-summary`;
        win.webContents.sendInputEvent({ type: "mouseMove", x: 1, y: 1 }); await settle();
        assert.equal(await js(`document.querySelector('${selector}').getAttribute('aria-description')`), label);
        assert.equal(await js(`document.querySelectorAll('${selector} svg').length`), 0);
        assert.deepEqual(await js(`(() => {
          const row = document.querySelector('${selector}'), line = row.querySelector('.process-summary-line');
          return {
            labelThenArgument: line.children.length === 2 && !!line.querySelector(':scope > .tool-op-name.process-name + .tool-op-argument'),
            masked: getComputedStyle(line.parentElement).maskImage.includes('linear-gradient'),
            animations: row.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation)
              .map(a => [a.animationName, a.effect.target === line ? 'text' : a.effect.target.className]),
          };
        })()`), {
          labelThenArgument: true, masked: status === "running",
          animations: status === "running" ? [["process-row-shimmer", "process-sweep-mask"], ["process-row-shimmer", "text"]] : [],
        });
        if (status === "running") {
          // Scrub both layers without timing assumptions about the display or CI machine.
          assert.ok(await js(`(() => {
            const line = document.querySelector('#tool-running .process-summary-line');
            const mask = line.parentElement, clip = mask.parentElement.getBoundingClientRect();
            const pair = mask.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation);
            if (!pair.every(a => a.startTime === 0 && a.effect.getKeyframes().every(k => k.transform && !k.maskPosition))) return false;
            function sample(ms) {
              for (const a of pair) { a.pause(); a.currentTime = ms; }
              const text = line.getBoundingClientRect(), layer = mask.getBoundingClientRect();
              return { x: layer.left, drift: Math.max(Math.abs(text.left - clip.left), Math.abs(text.right - clip.right)) };
            }
            const positions = [0, 40, 43, 1000, 2000, 2400].map(sample);
            for (const a of pair) { a.play(); a.startTime = 0; }
            const [first, hold, step, middle, end, rest] = positions;
            return positions.every(p => p.drift < .1) && first.x === hold.x && hold.x < step.x
              && step.x < middle.x && middle.x < end.x && end.x === rest.x && Math.abs(end.x - clip.left) < .1;
          })()`), "24 Hz mask moves without displacing text or its right edge");
        }
        const rest = await measure(selector);
        await hover(selector);
        const active = await measure(selector);
        assert.equal(active.background, "rgba(0, 0, 0, 0)");
        assert.notEqual(active.argument, rest.argument);
        if (status === "error") {
          assert.equal(rest.name, await themeColor("--danger"));
          assert.equal(active.name, rest.name);
        } else assert.notEqual(active.name, rest.name);
        assert.equal(active.width, rest.width); assert.equal(active.height, rest.height);
        await tabTo(selector);
        const focused = await measure(selector);
        assert.equal(focused.shadow, await token("--focus-shadow-inset", "boxShadow"));
        assert.equal(focused.argument, active.argument);
        await key("Enter");
        assert.equal(await js(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-expanded')`), "true");
        const body = `#tool-${status} .tool-op-body`;
        assert.equal(await js(`getComputedStyle(document.querySelector('${body}')).borderTopWidth`), "0px");
        assert.equal(await js(`getComputedStyle(document.querySelector('${body}')).backgroundColor`), "rgba(0, 0, 0, 0)");
        assert.doesNotMatch(await js(`document.querySelector('${body}').textContent`), /lxeskill list/);
        if (status === "success" || status === "error") {
          assert.ok(await js(`document.querySelector('${body} .tool-result-full')?.textContent.includes('示例数据')`));
        }
        await click(selector);
        assert.equal(await js(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-expanded')`), "false");
      }
      await setAnimations(js, false);
      assert.ok(await js(`(() => {
        const line = document.querySelector('#tool-running .process-summary-line');
        return !line.parentElement.getAnimations({ subtree: true }).length && getComputedStyle(line.parentElement).maskImage === 'none';
      })()`), "reduced motion keeps the running row static and unmasked");
      await setAnimations(js, true);
      passed.push(`tool/${theme}: row shimmer, reduced motion + status colors`, `tool/${theme}: three statuses focus + expand/collapse`);
    });
    return { theme, passed, errors, contrast, timings };
  } finally {
    win.destroy();
  }
}

app.whenReady().then(async () => {
  const reports = await Promise.all(["light", "dark"].map(runTheme));
  console.log("LXE_CDS_RESULT=" + JSON.stringify(reports));
  app.exit(0);
}).catch(error => { console.error(error.stack || error); app.exit(1); });
