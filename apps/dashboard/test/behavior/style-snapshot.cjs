// Executed in the renderer by the manual style-snapshot.ts entry point.
const assert = require("node:assert/strict");
const { appendFileSync } = require("node:fs");

function collectStyles() {
  const styles = [], ids = new Map(), elements = [];
  const entries = css => Array.from(css).sort().map(name => [name, css.getPropertyValue(name)]);
  const base = Object.fromEntries(entries(getComputedStyle(document.documentElement)));
  // Chromium reports an auto margin as its used length only when layout was not served
  // from cache, so the same page can read 0px or 121px. The box records where the element
  // really is; record such margins as the stable computed keyword instead.
  const margins = ["margin-top", "margin-right", "margin-bottom", "margin-left", "margin-block-start",
    "margin-block-end", "margin-inline-start", "margin-inline-end"];
  function styleId(css, el) {
    const values = Object.fromEntries(entries(css));
    if (el) {
      const typed = el.computedStyleMap();
      for (const prop of margins) if (prop in values && String(typed.get(prop)) === "auto") values[prop] = "auto";
    }
    const changes = {};
    for (const prop of Object.keys(base)) {
      if (!(prop in values)) changes[prop] = null;
    }
    for (const [prop, value] of Object.entries(values)) {
      if (base[prop] !== value) changes[prop] = value;
    }
    const signature = JSON.stringify(changes);
    if (!ids.has(signature)) {
      ids.set(signature, styles.length);
      styles.push(changes);
    }
    return ids.get(signature);
  }
  function visit(el, parent, index) {
    const classes = [...el.classList].sort().map(c => "." + CSS.escape(c)).join("");
    const key = parent + CSS.escape(el.localName) + classes + ":nth-of-type(" + index + ")";
    const rect = el.getBoundingClientRect();
    const view = el.ownerDocument.defaultView;
    const row = { key, box: [rect.x, rect.y, rect.width, rect.height].map(n => Math.round(n * 2) / 2),
      style: styleId(view.getComputedStyle(el), el) };
    for (const pseudo of ["before", "after"]) {
      const css = view.getComputedStyle(el, "::" + pseudo);
      if (css.content && css.content !== "none") row[pseudo] = styleId(css);
    }
    elements.push(row);
    const counts = new Map();
    for (const child of el.children) {
      const type = child.namespaceURI + "/" + child.localName;
      const n = (counts.get(type) ?? 0) + 1;
      counts.set(type, n);
      visit(child, key + " > ", n);
    }
    if (el.localName === "iframe" && el.contentDocument?.documentElement) {
      visit(el.contentDocument.documentElement, key + " / ", 1);
    }
  }
  visit(document.documentElement, "", 1);
  return { base, styles, elements };
}

// Freeze wall time while leaving Chromium's animation frames and timers running.
function fixtureClock() {
  const instant = Date.UTC(2026, 9, 15, 12);
  window.Date = new Proxy(Date, {
    construct(target, args, receiver) { return Reflect.construct(target, args.length ? args : [instant], receiver); },
    apply(target) { return new target(instant).toString(); },
    get(target, key) { return key === "now" ? () => instant : target[key]; },
  });
  if (window === window.top) { localStorage.clear(); sessionStorage.clear(); localStorage.setItem("lxe.window.main.motion.v1", "off"); }
}

module.exports = async ({ win, js, step, load, waitFor, click, settle }) => {
  const devtools = win.webContents.debugger;
  devtools.attach("1.3");
  await devtools.sendCommand("Page.enable");
  await devtools.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixtureClock})()` });
  await devtools.sendCommand("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  let width, theme;
  const height = 900;
  const viewport = async w => {
    width = w;
    win.setContentSize(width, height);
    await devtools.sendCommand("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  };
  const ready = selector => waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
  const open = async (section, extra = "") => {
    await load(`?app=1&workspaces=1&contracts=1&platform=darwin&section=${section}&theme=${theme}${extra}`);
    await ready(`.tab-${section}[aria-current=page]`);
    assert.equal(await js("new Date().toISOString()"), "2026-10-15T12:00:00.000Z", "fixture clock");
  };
  const record = (page, data, w = width, h = height) => {
    assert.ok(data.elements.length && Object.keys(data.base).length > 300, "expected Chromium computed styles");
    appendFileSync(process.env.LXE_STYLE_SNAPSHOT, JSON.stringify({ page, theme, width: w, height: h, ...data }) + "\n");
    console.log(`${page}  ${theme}  ${w}×${h}  ${data.elements.length} elements`);
  };
  const capture = async page => {
    await step(`${page} ${theme} ${width}`, async () => {
      await devtools.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x: -10, y: -10 });
      await js("document.activeElement?.blur(); document.fonts.ready.then(() => true)");
      await settle();
      await js(`Promise.all(document.getAnimations().map(a => {
        if (a.effect.getComputedTiming().endTime === Infinity) { a.pause(); a.currentTime = 0; return; }
        return a.finished.catch(() => {});
      }))`);
      await settle();
      assert.deepEqual(await js(`[innerWidth, innerHeight, devicePixelRatio, document.documentElement.dataset.theme,
        document.documentElement.dataset.motion === 'off', !!document.querySelector(':hover,:focus')]`),
        [width, height, 1, theme, true, false]);
      record(page, await js(`(${collectStyles})()`));
    });
  };

  async function activity() {
    await open("activity", "&stats=1");
    await ready(".usage-chart-day");
    for (const days of [7, 30, 90]) {
      await click(`.usage-range input[value="${days}"]`);
      await waitFor(`document.querySelectorAll('.usage-chart-day').length === ${days} &&
        !document.querySelector('.dashboard-refresh-indicator')`, "range loaded");
      for (const mode of ["bars", "line"]) {
        await click(`.usage-chart-side input[value=${mode}]`);
        await ready(mode === "line" ? ".usage-chart-lines polyline" : ".usage-chart-bar");
        await js(`document.querySelectorAll('.usage-breakdown').forEach(el => el.open = ${mode === "line"})`);
        await capture(`activity/${days}/${mode}`);
        if (days === 30 && mode === "bars") {
          await js("document.querySelector('.usage-chart-day').click()");
          await ready(".usage-chart-tooltip");
          await capture("activity/30/tooltip");
        }
      }
    }
    for (const [state, selector] of [["empty", ".usage-page .ui-empty-state"], ["loading", ".usage-skeleton"]]) {
      await open("activity", "&stats=" + state);
      await ready(selector);
      await capture("activity/" + state);
    }
  }

  async function collateral() {
    await open("sessions");
    await ready(".conversation-start .reference-editor");
    await capture("home");
    await open("sessions", "&forkFixture=1");
    await click('[data-session-id="Default chat"] .session-index-open');
    await waitFor("document.querySelector('.conversation-feed')?.innerText.includes('assistant two')", "two completed turns");
    await capture("conversation");

    await open("capabilities");
    for (const [i, [name, selector]] of [
      ["skills", ".skills-catalog .catalog-item"], ["tools", ".toolset-stack .catalog-item"],
      ["connections", ".connection-row"], ["models", ".model-card"],
    ].entries()) {
      await click(`.workspace-view-header nav button:nth-child(${i + 1})`);
      await ready(selector);
      await capture("capabilities/" + name);
    }

    await open("workbench", "&workbench-fixture=1");
    await js("window.lxe.desktop.getAmazonV2Settings = async () => ({peak_boost_enabled: true, peak_boost_days: 14}); void 0");
    await ready(".home-shortcuts .workbench-tool-card");
    await capture("workbench/home");
    await click(".workbench-index-header nav button:nth-child(2)");
    await ready(".workbench-tool-card");
    await capture("workbench/tasks");
    await click(".workbench-tool-card");
    await ready(".skill-task-form");
    await capture("workbench/skill-task");
    await click(".workbench-back");
    await click(".workbench-index-header nav button:nth-child(3)");
    await ready(".workbench-tool-card:nth-child(2)");
    await capture("workbench/tools");
    for (const [i, [name, selector]] of [
      ["amazon-v2-settings", ".amazon-peak-days"],
      ["input-assets", ".asset-slot-previous"],
    ].entries()) {
      await click(`.workbench-tool-card:nth-child(${i + 1})`);
      await ready(selector);
      await capture("workbench/" + name);
      await click(".workbench-back");
    }

    await open("automations");
    await ready(".automation-empty-start");
    await capture("automations");
    await click(".automation-create");
    await ready(".automation-editor-fields");
    await capture("automations/editor");

    await open("sessions");
    await js("window.lxe.desktop.teamSkillsView = window.prepareCatalogFixture; window.lxe.desktop.teamSkillsBrowser = window.catalogBrowserFixture; void 0");
    await click(".tab-team-skills");
    await waitFor("document.querySelector('.team-skills-viewport iframe')?.contentDocument.querySelector('webview') && !document.querySelector('.team-skills-loading')", "local catalog guest loaded");
    await capture("team-skills");
    const guestId = await js("document.querySelector('.team-skills-viewport iframe').contentDocument.querySelector('webview').getWebContentsId()");
    const guest = require("electron").webContents.fromId(guestId);
    const [w, h] = await guest.executeJavaScript("[innerWidth, innerHeight]");
    record("team-skills/guest", await guest.executeJavaScript(`(${collectStyles})()`), w, h);

    await load(`?app=1&complete=false&theme=${theme}`);
    await ready(".desktop-onboarding-actions");
    await capture("onboarding");
    await open("sessions");
    await js(`window.lxe.desktop.getUsageBalance = async () => ({ status: "ready", source: "cloud",
      balances: [{ currency: "CNY", total_balance: "5.72" }], updated_at: null, error: null }); void 0`);
    await click(".sidebar-settings-button");
    await ready(".desktop-settings-modal:modal");
    const nav = ".desktop-settings-nav-item";
    const labels = await js(`[...document.querySelectorAll('${nav} strong')].map(el => el.textContent)`);
    assert.equal(labels.length, 10);
    assert.ok(labels.includes("About LXE"));
    for (const label of labels) {
      await js(`[...document.querySelectorAll('${nav}')].find(el => el.querySelector('strong').textContent === ${JSON.stringify(label)}).click()`);
      const heading = label === "ERP accounts" ? "Mabang TMS" : label;
      await waitFor(`document.querySelector('.desktop-settings-content h3')?.textContent === ${JSON.stringify(heading)}`, heading);
      if (label === "ERP accounts") {
        const tabs = ".desktop-erp-tabs [role=tab]";
        const count = await js(`document.querySelectorAll('${tabs}').length`);
        assert.ok(count > 1);
        for (let i = 0; i < count; i++) {
          const name = await js(`(() => { const tab = document.querySelectorAll('${tabs}')[${i}]; tab.click(); return tab.textContent; })()`);
          await capture("settings/ERP/" + name);
        }
      } else {
        await capture("settings/" + label);
      }
    }
  }

  try {
    for (theme of ["light", "dark"]) {
      require("electron").nativeTheme.themeSource = theme;
      await viewport(1280);
      await collateral();
      for (const w of [1280, 760, 480]) {
        await viewport(w);
        await activity();
      }
    }
  } finally { devtools.detach(); }
};
