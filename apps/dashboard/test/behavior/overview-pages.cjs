const setAnimations = require("./set-animations.cjs");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ win, js, step, load, waitFor, click, key, focus, settle, state }) => {
  const open = async (section, language = "zh") => {
    await load(`?app=1&workspaces=1&contracts=1&stats=1&section=${section}&language=${language}`);
    await waitFor("Boolean(document.querySelector('.app-shell'))", "App ready");
  };
  const settleLayout = async () => {
    await js("document.fonts.ready"); await settle();
    await waitFor("document.getAnimations().every(a => a.effect?.getComputedTiming().endTime === Infinity || a.playState !== 'running')", "transitions settled");
  };
  const screenshot = async name => {
    if (!process.env.LXE_OVERVIEW_SCREENSHOTS) return;
    await settleLayout();
    mkdirSync(process.env.LXE_OVERVIEW_SCREENSHOTS, { recursive: true });
    writeFileSync(join(process.env.LXE_OVERVIEW_SCREENSHOTS, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const noOverflow = async selector => {
    const sizes = await js(`Array.from(document.querySelectorAll('${selector}')).map(e=>({width:e.clientWidth,scroll:e.scrollWidth}))`);
    assert.ok(sizes.length > 0, "layout check must inspect real elements");
    assert.ok(sizes.every(s => s.width > 0 && s.scroll <= s.width + 1), JSON.stringify(sizes));
  };
  const tab = async index => {
    await click(`.activity-theme [role=tab]:nth-child(${index}) .usage-summary-value strong`);
    await waitFor(`document.querySelector('.activity-theme [role=tab]:nth-child(${index})').ariaSelected === 'true'
      && !!document.querySelector('.usage-details tbody tr')`, "active tab ready");
  };
  const values = () => js("[...document.querySelectorAll('.usage-summary-value strong')].map(e=>e.textContent)");
  const headings = () => js("[...document.querySelectorAll('.usage-details th')].map(e=>e.textContent)");
  await step("the three usage totals switch local-day trends and load only their own details", async () => {
    await open("activity");
    await waitFor("document.querySelectorAll('.usage-chart-day').length===30 && document.querySelector('.usage-summary-value strong')?.textContent === '637.44万'", "30 days and totals");
    assert.deepEqual(await values(), ["637.44万", "4", "30"]);
    assert.equal(await js("document.querySelectorAll('.activity-theme [role=tab]').length"), 3);
    assert.ok(await js("document.querySelector('.activity-theme [aria-selected=true]').textContent.includes('Token 消耗')"));
    const initial = (await state()).calls.filter(c => c.operation.startsWith("stats.")).map(c => c.operation);
    assert.deepEqual([...new Set(initial)].sort(), ["stats.models", "stats.summary"]);
    assert.equal(await js("document.querySelector('.usage-period > span').textContent"),
      await js("[':first-child', ':last-child'].map(end => document.querySelector('.usage-chart-day' + end).dataset.day).join(' – ')"));
    assert.equal(await js("document.querySelector('.usage-details-head span').textContent"), "总 Token 包含非缓存输入、输出、缓存读取和缓存写入。");
    assert.deepEqual(await headings(), ["模型", "总 Token", "非缓存输入", "输出", "缓存读取", "缓存写入", "缓存命中率"]);
    assert.deepEqual(await js("[...document.querySelectorAll('.usage-details tbody td:last-child')].map(e=>e.textContent)"),
      ["88.89%", "88.89%"]);
    assert.deepEqual(await js("[...document.querySelectorAll('.usage-details tfoot td')].map(e=>e.textContent)"),
      ["合计", "637.44万", "26.56万", "39.84万", "531.2万", "39.84万", "88.89%"]);
    assert.ok(await js("document.querySelector('.usage-chart-day:last-child').ariaLabel.includes('Token 消耗: 134,400')"));
    await screenshot("activity-models");
    // Hit-test the displayed value, then keep the hover independent of the desktop cursor
    // during the tooltip delay. The component gallery exercises native mouse movement.
    await settleLayout();
    const pointMetric = type => js(`(() => {
      const target = document.querySelector('.usage-summary-value strong');
      const r = target.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!target.contains(hit)) throw new Error('Obscured usage metric');
      hit.closest('[role=tab]').dispatchEvent(new PointerEvent(${JSON.stringify(type)}, { pointerType: 'mouse' }));
    })()`);
    await pointMetric("pointerenter");
    const tip = "document.querySelector('.ui-tooltip:popover-open')?.textContent";
    await waitFor(`${tip} === "6,374,400"`, "hover reveals exact total");
    await pointMetric("pointerleave");
    await waitFor(`!${tip}`, "hover ended");
    await focus(".usage-range input:checked");
    await key("Tab");
    await waitFor(`${tip} === "6,374,400"`, "keyboard reveals exact total");
    await key("Escape");
    await focus(".usage-details tbody .usage-model");
    await key("Tab");
    await waitFor(`${tip} === "6,182,400"`, "keyboard reveals exact model count");
    await key("Escape");
    assert.ok(await js("document.querySelector('.usage-chart-yaxis').textContent.includes('20万')"));
    await focus('.usage-chart-day[tabindex="0"]');
    await waitFor("Boolean(document.querySelector('.usage-chart-tooltip[role=tooltip]'))", "focused day data");
    assert.ok(await js("document.querySelector('.usage-chart-tooltip[role=tooltip]').textContent.includes(document.activeElement.dataset.day)"));
    assert.equal(await js("document.querySelector('.usage-chart-tooltip b').textContent"), "13.44万");
    assert.equal(await js("document.querySelector('.usage-chart-tooltip small').textContent"), "(134,400)");
    assert.deepEqual(await js("[...document.querySelectorAll('.usage-chart-breakdown span')].map(e=>e.textContent)"),
      ["缓存命中率88.89%", "非缓存输入5,600", "输出8,400", "缓存读取11.2万", "缓存写入8,400"]);
    await screenshot("activity-cache");
    await key("Left");
    assert.equal(await js("document.activeElement.dataset.day===document.querySelectorAll('.usage-chart-day')[28].dataset.day"), true);
    await key("Home");
    assert.equal(await js("document.activeElement===document.querySelector('.usage-chart-day')"), true);
    assert.equal(await js("document.querySelector('.usage-chart-tooltip b').textContent"), "0");
    assert.equal(await js("document.querySelector('.usage-chart-breakdown')"), null);
    await key("Escape");
    await waitFor("!document.querySelector('.usage-chart-tooltip[role=tooltip]')", "Escape dismissed the day tooltip");
    await click('.usage-chart-side input[value=line]');
    assert.equal(await js("document.querySelectorAll('.usage-chart-lines polyline').length"), 1);
    await focus(".usage-chart-day:last-child");
    await waitFor("document.querySelector('.usage-chart-breakdown b')?.textContent === '88.89%'", "line chart cache breakdown");
    await key("Escape");
    for (const days of [7, 90, 30]) {
      await click(`.usage-range input[value="${days}"]`);
      await waitFor(`document.querySelectorAll('.usage-chart-day').length===${days} && !document.querySelector('.dashboard-refresh-indicator')`, "range ready");
      for (const op of ["stats.summary", "stats.models"]) {
        assert.ok((await state()).calls.some(c => c.operation === op && c.input.days === days));
      }
      assert.equal(await js("document.querySelectorAll('.usage-range input:checked').length"), 1);
      assert.ok(await js(`[':first-child', ':last-child'].every(end => {
        const day = document.querySelector('.usage-chart-day' + end);
        return day.querySelector('.usage-chart-label').textContent === day.dataset.day.slice(5);
      })`));
    }
    await click(".usage-source input[value=unknown]");
    await waitFor("document.querySelector('.usage-summary-value strong').textContent === '0'", "empty unknown chat source");
    assert.ok((await state()).calls.some(c => c.operation === "stats.models" && c.input.credential_source === "unknown"));
    assert.equal(await js("document.querySelectorAll('.usage-summary-value strong')[2].textContent"), "30");
    await focus('.activity-theme [role=tab][aria-selected=true]');
    await key("Right");
    await waitFor("document.querySelector('.usage-details h3')?.textContent === '技能明细'", "keyboard switches to skill uses");
    assert.equal(await js("document.querySelector('.usage-details-head span').textContent"), "同一轮对话中重复使用同一技能只计一次。");
    assert.deepEqual(await headings(), ["技能名称", "使用次数", "最近使用"]);
    assert.deepEqual(await js("[...document.querySelectorAll('.usage-details tbody tr')].map(row=>row.cells[1].textContent)"), ["3", "1"]);
    assert.ok(await js("document.querySelector('.usage-chart-day:last-child').ariaLabel.includes('技能使用: 4')"));
    await screenshot("activity-skills");
    await tab(3);
    assert.equal(await js("document.querySelector('.usage-details-head span').textContent"), "各供应商的 Token 分开统计，缺少用量时显示「—」。");
    assert.deepEqual(await headings(), ["模型", "密钥来源", "输入图片", "生成图片", "生图 Token"]);
    assert.deepEqual(await js("[...document.querySelectorAll('.usage-details tbody tr')].map(row=>row.cells[1].textContent)"),
      ["公司", "个人", "个人"]);
    assert.equal(await js("document.querySelector('.usage-details tr:last-child .usage-token-detail').textContent"), "—");
    const tokenTips = await js(`[...document.querySelectorAll('.usage-details .usage-token-detail')].map(cell =>
      document.getElementById(cell.getAttribute('aria-describedby')).textContent)`);
    assert.equal(await js("document.querySelector('.usage-token-detail').textContent"), "2.4万");
    assert.ok(tokenTips[0].includes("总 Token 23,950"));
    assert.ok(tokenTips[0].includes("文本 200 · 图像 300") && tokenTips[0].includes("文本 0 · 图像 23,450"));
    assert.ok(tokenTips[1].includes("输入 Token —"));
    for (const [source, count, rows] of [["company", "27", 1], ["personal", "3", 2]]) {
      await click(`.usage-source input[value=${source}]`);
      await waitFor(`document.querySelectorAll('.usage-details tbody tr').length === ${rows}`, "source-filtered models");
      assert.deepEqual(await values(), ["637.44万", "4", count]);
      assert.equal(await js("document.querySelectorAll('.usage-chart-day[aria-label$=\": 1\"]').length"), Number(count));
      assert.ok((await state()).calls.some(c => c.operation === "stats.images" && c.input.credential_source === source));
    }
    await click(".usage-range input[value='7']");
    await waitFor("!!document.querySelector('.usage-page .ui-empty-state') && document.querySelectorAll('.usage-summary-value strong')[2].textContent === '0'", "filtered empty state");
    assert.ok(await js("document.querySelector('.usage-source input[value=personal]').checked"));
    await click(".usage-source input[value=all]");
    await waitFor("document.querySelectorAll('.usage-chart-day').length===7", "clear empty filter");
    await click(".usage-source input[value=company]");
    await tab(1);
    assert.equal((await values())[2], "7");
    await tab(3);
    assert.equal(await js("document.querySelector('.usage-source input[value=all]').checked"), true);
    assert.equal(await js("document.querySelector('.usage-chart-side input[value=line]').checked"), true);
    const calls = (await state()).calls;
    assert.ok(!calls.some(c => ["stats.overview", "stats.tools.list"].includes(c.operation)));
    assert.ok(calls.some(c => c.operation === "stats.skills.list" && c.input.days === 30));
    await load("?app=1&workspaces=1&contracts=1&stats=empty&section=activity&language=zh");
    await waitFor("!!document.querySelector('.usage-page .ui-empty-state')", "no activity");
    assert.deepEqual(await values(), ["0", "0", "0"]);
  });
  await step("activity charts remain readable across themes and narrow windows", async () => {
    await open("activity");
    await waitFor("document.querySelectorAll('.usage-chart-day').length===30", "chart loaded");
    try {
      await setAnimations(js, false);
      await tab(3);
      for (const theme of ["light", "dark"]) {
        await js(`document.documentElement.dataset.theme='${theme}'`); await settle();
        await noOverflow(".content-panel, .workspace-view, .usage-page, .usage-summary-value");
        const color = await js("getComputedStyle(document.querySelector('.usage-chart-bar')).backgroundColor");
        assert.notEqual(color, "rgba(0, 0, 0, 0)");
        const table = await js(`(() => {
          const grid = document.querySelector('.usage-details table');
          return {
            named: grid.ariaLabel === document.querySelector('.usage-details h3').textContent,
            maxHeight: getComputedStyle(grid.parentElement).maxHeight,
            headerMatchesSurface: getComputedStyle(grid.tHead).backgroundColor === getComputedStyle(document.querySelector('.content-panel')).backgroundColor,
            numeric: [...grid.tHead.rows[0].cells].map(th => th.hasAttribute('data-numeric')),
          };
        })()`);
        assert.deepEqual(table, { named: true, maxHeight: "360px", headerMatchesSurface: true,
          numeric: [false, false, true, true, true] });
        await screenshot("activity-" + theme);
      }
      await click(".usage-chart-side input[value=line]");
      await screenshot("activity-line-dark");
      await focus('.usage-chart-day[tabindex="0"]'); await key("Left");
      assert.equal(await js("document.querySelector('.usage-chart-breakdown')"), null);
      await screenshot("activity-keyboard-dark");
      await win.setContentSize(480, 900);
      await open("activity", "en");
      await waitFor("document.querySelectorAll('.usage-chart-day').length===30", "narrow chart");
      assert.equal(await js("document.documentElement.dataset.motion"), "off");
      assert.equal((await values())[0], "6.37M");
      await focus(".usage-chart-day:last-child");
      await waitFor("document.querySelector('.usage-chart-tooltip b')?.textContent === '134.4K'", "English compact daily tokens");
      assert.equal(await js("document.querySelector('.usage-chart-breakdown span').textContent"), "Cache hit rate88.89%");
      assert.ok(await js(`(() => {
        const r = document.querySelector('.usage-chart-tooltip').getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      })()`), "the enlarged tooltip fits at the right edge of a narrow window");
      await screenshot("activity-cache-narrow");
      await key("Escape");
      await click(".usage-range input[value='90']");
      await waitFor("document.querySelectorAll('.usage-chart-day').length===90 && !document.querySelector('.dashboard-refresh-indicator')", "90 days");
      await noOverflow(".content-panel, .workspace-view, .usage-page, .usage-chart, .activity-theme [role=tablist], .activity-theme [role=tab], .usage-summary-value");
      const labels = await js("Array.from(document.querySelectorAll('.usage-chart-label')).filter(e=>e.textContent).map(e=>{const r=document.createRange();r.selectNodeContents(e);const b=r.getBoundingClientRect();return {left:b.left,right:b.right}})");
      assert.ok(labels.length >= 2);
      assert.ok(labels.slice(1).every((label, i) => label.left > labels[i].right), "date labels must not overlap");
      await screenshot("activity-narrow-en");
      await tab(2);
      await noOverflow(".content-panel, .usage-page, .usage-summary-value");
      await screenshot("activity-skills-narrow-en");
      await tab(3);
      await noOverflow(".content-panel, .usage-page, .usage-summary-value");
    } finally { await setAnimations(js, true); await win.setContentSize(1200, 900); }
  });
  await step("workbench directory preserves all destinations and works in both themes", async () => {
    const tab = index => `.workbench-index-header nav button:nth-child(${index})`;
    const listed = (index, count) => `document.querySelector('${tab(index)}')?.getAttribute('aria-current')==='page' && document.querySelectorAll('.workbench-tool-card').length===${count}`;
    // No installed skill declares a task here, so the tasks page explains where tasks come from.
    const noTasks = `${listed(2, 0)} && Boolean(document.querySelector('.workbench-task-notice button'))`;
    const tools = { index: 3, count: 2, name: "tools" };
    const groups = [{ index: 2, count: 0, name: "tasks" }, tools];
    const toggle = layout => `.workbench-index-bar input[value=${layout}]`;
    await open("workbench");
    await waitFor("Boolean(document.querySelector('.workbench-home'))", "workbench opens on Home");
    assert.equal(await js(`document.querySelector('${tab(1)}').getAttribute('aria-current')`), "page");
    await click(tab(2));
    await waitFor(noTasks, "task directory");
    assert.equal(await js(`document.querySelector('${toggle("grid")}').checked`), true, "cards are the default");
    await click(toggle("list"));
    await open("workbench");
    await click(tab(2));
    await waitFor(noTasks, "workbench reopened with a saved layout");
    assert.equal(await js(`document.querySelector('${toggle("list")}').checked`), true, "an explicit list choice survives reload");
    for (const group of groups) {
      await click(tab(group.index));
      await waitFor(listed(group.index, group.count), group.name + " directory");
      for (const theme of ["light", "dark"]) {
        await js(`document.documentElement.dataset.theme='${theme}'`); await settle();
        await noOverflow(".content-panel, .workbench-index, .workbench-tool-card");
        await screenshot(`workbench-${group.name}-${theme}`);
      }
      for (let i = 1; i <= group.count; i++) {
        await click(`.workbench-tool-card:nth-child(${i})`);
        await waitFor("Boolean(document.querySelector('.workbench-back'))", "tool opened");
        assert.equal(await js("Boolean(document.querySelector('.workbench-index'))"), false);
        await click(".workbench-back");
        await waitFor(listed(group.index, group.count), "back returns to the tool's sub-page");
      }
    }
    await click(tab(tools.index));
    await waitFor(listed(tools.index, tools.count), "tools before card view");
    assert.equal(await js(`document.querySelector('${toggle("list")}').checked`), true);
    await click(toggle("grid"));
    await waitFor("document.querySelector('.workbench-tool-grid')?.dataset.layout==='grid'", "card view");
    await click(".tab-sessions");
    await click(".app-sidebar .tab-workbench");
    await waitFor(listed(tools.index, tools.count), "sidebar returns to Settings & tools");
    win.setContentSize(1050, 900); await settle();
    const columns = () => js("getComputedStyle(document.querySelector('.workbench-tool-grid')).gridTemplateColumns.split(' ').length");
    assert.equal(await columns(), 1, "the docked list leaves room for one column");
    await click(".sidebar-toggle-button");
    await waitFor("document.querySelector('.main-panel').clientWidth > 800", "sidebar space released");
    assert.equal(await columns(), 2, "the same window fits two columns with the list collapsed");
    await click(".sidebar-toggle-button");
    win.setContentSize(1200, 900); await settle();
    assert.deepEqual(await js("(() => { const [a, b] = [...document.querySelectorAll('.workbench-tool-card')].map(card => card.getBoundingClientRect()); return [Math.round(a.top) === Math.round(b.top), b.left > a.right]; })()"), [true, true]);
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme='${theme}'`); await settle();
      await noOverflow(".content-panel, .workbench-index, .workbench-tool-card, .workbench-index-bar");
      await screenshot(`workbench-cards-${theme}`);
    }
    await open("workbench");
    await click(tab(2));
    await waitFor("document.querySelector('.workbench-tool-grid')?.dataset.layout==='grid'", "card view is remembered");
    await click(toggle("list"));
    await waitFor("document.querySelector('.workbench-tool-grid')?.dataset.layout==='list'", "back to list view");
    await win.setContentSize(480, 900);
    await open("workbench", "en");
    await click(tab(2));
    await waitFor(noTasks, "narrow directory");
    await click(tab(tools.index));
    await waitFor(listed(tools.index, tools.count), "narrow tools");
    await noOverflow(".content-panel, .workbench-index, .workbench-tool-card, .workbench-index-header nav");
    await screenshot("workbench-narrow-en");
    await win.setContentSize(1200, 900);
  });
  await step("Miaoda stays open across Agent account changes and tab navigation", async () => {
    await open("workbench");
    await js("behavior.ui.cloud({auth_mode:'account', account_role:'member'})");
    assert.deepEqual(await js("window.lxe.desktop.teamCatalogSession()"), { mode: "web", epoch: 0 });
    await js("window.lxe.desktop.teamSkillsView = window.prepareCatalogFixture; window.lxe.desktop.teamSkillsBrowser = window.catalogBrowserFixture; void 0");
    assert.equal(await js("!!document.querySelector('.team-skills-viewport iframe')"), false, "no guest before first visit");
    await click(".tab-team-skills");
    await waitFor("document.querySelector('.tab-team-skills[aria-current=page]')", "catalog selected");
    assert.equal(await js("history.state.section"), "team-skills");
    assert.equal(await js("Boolean(document.querySelector('.workbench-back'))"), false);
    await waitFor("document.querySelector('.team-skills-viewport > iframe')?.contentDocument.querySelector('webview') && !document.querySelector('.team-skills-page [role=status]')", "catalog loaded");
    const guest = require("electron").webContents.fromId(await js("document.querySelector('.team-skills-viewport > iframe')?.contentDocument.querySelector('webview').getWebContentsId()"));
    const guestId = guest.id;
    assert.equal(guest.getURL(), "https://qcnd7w5806gy.feishuapp.com/app/app_17gftabyhpd");
    const panel = await js("document.querySelector('.app-content-frame').getBoundingClientRect().toJSON()");
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme='${theme}'`); await settle();
      // capturePage can still return the previous compositor frame after two
      // animation frames. Wait only on the outer chrome, never the toolbar under test.
      const capture = () => win.webContents.capturePage({ x: Math.round(panel.x) - 4, y: Math.round(panel.y), width: 35, height: 31 });
      const deadline = Date.now() + 2000;
      let image = await capture();
      while ((image.toBitmap()[0] > 127) !== (theme === "light") && Date.now() < deadline) {
        await settle();
        image = await capture();
      }
      const size = image.getSize();
      const bitmap = image.toBitmap();
      const pixel = (x, y) => {
        const offset = 4 * (Math.floor(y * size.height / 31) * size.width + Math.floor((x + 4) * size.width / 35));
        return Array.from(bitmap.subarray(offset, offset + 3));
      };
      // Allow antialiasing near the curve: Windows rendered one channel step darker here.
      const cutout = pixel(1, 1), outside = pixel(-4, 1);
      assert.equal(outside[0] > 127, theme === "light", `${theme}: window chrome painted`);
      assert.ok(cutout.every((channel, i) => Math.abs(channel - outside[i]) <= 2), `${theme}: chrome shows through the curved cutout: ${cutout} vs ${outside}`);
      assert.notDeepEqual(pixel(30, 0), pixel(-4, 1), `${theme}: top edge is visible`);
      assert.notDeepEqual(pixel(0, 30), pixel(-4, 1), `${theme}: left edge is visible`);
      const chrome = pixel(-4, 1);
      const toolbar = pixel(30, 4);
      assert.ok(toolbar.every((channel, i) => theme === "dark" ? channel < chrome[i] : channel > chrome[i]),
        `${theme}: expected toolbar [${toolbar}] to be ${theme === "dark" ? "darker" : "lighter"} than chrome [${chrome}]`);
      await screenshot("catalog-toolbar-" + theme);
    }
    await guest.executeJavaScript("document.querySelector('input').value = 'filter in progress'");
    for (const mode of ["device", "account"]) {
      await js(`behavior.ui.cloud({auth_mode:'${mode}'})`);
      await settle();
      assert.equal(await js("document.querySelector('.team-skills-viewport iframe').contentDocument.querySelector('webview').getWebContentsId()"), guestId);
      assert.equal(await guest.executeJavaScript("document.querySelector('input').value"), "filter in progress");
    }
    const viewport = await js("document.querySelector('.team-skills-viewport > iframe').getBoundingClientRect().toJSON()");
    const toolbar = await js("document.querySelector('.team-skills-page .browser-toolbar').getBoundingClientRect().toJSON()");
    assert.ok(Math.abs(toolbar.top - panel.top - 1) < 1 && toolbar.height > 0);
    assert.ok(Math.abs(viewport.top - toolbar.bottom) < 1, "catalog starts directly below its toolbar");
    assert.ok(Math.abs(viewport.bottom - panel.bottom + 1) < 1, "catalog fills the frame height");
    const point = { x: Math.round(viewport.x + viewport.width / 3), y: Math.round(viewport.y + viewport.height / 2) };
    const sample = async () => {
      const image = await win.webContents.capturePage({ ...point, width: 1, height: 1 });
      return Array.from(image.toBitmap().subarray(0, 3));
    };
    let before;
    for (let frame = 0; frame < 40; frame++) {
      before = await sample();
      if (before[0] > before[1] && before[1] > before[2] + 35) break;
      await settle();
    }
    assert.ok(before[0] > before[1] && before[1] > before[2] + 35, `catalog sample ${before} at ${JSON.stringify(point)} in ${JSON.stringify(viewport)}`);
    assert.equal(await js(`document.elementFromPoint(${viewport.right - 44}, ${viewport.bottom - 44})?.matches('.team-skills-viewport > iframe')`),
      true, "the catalog receives input in the bottom-right corner");
    await js("history.back()");
    await waitFor("Boolean(document.querySelector('.workbench-home'))", "back restores Home");
    assert.ok(!guest.isDestroyed(), "switching away keeps the catalog guest alive");
    assert.ok(await js("document.querySelector('.team-skills-page').hidden"));
    await click(".tab-team-skills");
    await waitFor("!document.querySelector('.team-skills-page').hidden", "catalog shown again");
    assert.equal(await js("document.querySelector('.team-skills-viewport iframe').contentDocument.querySelector('webview').getWebContentsId()"), guest.id);
    assert.equal(await guest.executeJavaScript("document.querySelector('input').value"), "filter in progress");
    await click(".tab-sessions");
    await waitFor("document.querySelector('.team-skills-page').hidden", "catalog hidden while chatting");
    await click(".tab-team-skills");
    assert.equal(await guest.executeJavaScript("document.querySelector('input').value"), "filter in progress");
    await click(".tab-sessions");
    guest.close({ waitForBeforeUnload: false });
    await click(".tab-team-skills");
    await waitFor("(() => { try { const wc = document.querySelector('.team-skills-viewport iframe').contentDocument.querySelector('webview').getWebContentsId(); return wc !== " + guestId + " && !!wc && !document.querySelector('.team-skills-loading') } catch { return false } })()", "return recreates a released guest");
  });
  await step("catalog links and login redirects cross origins, new-window links use the system browser", async () => {
    const { session, shell, webContents } = require("electron");
    const { EventEmitter, once } = require("node:events");
    const catalogSession = session.fromPartition("persist:lxe-workbench-team-skills");
    const partner = "https://partner.example/docs";
    const signIn = "https://partner.example/sign-in";
    const login = "https://identity.example/authorize";
    const callback = "https://qcnd7w5806gy.feishuapp.com/callback";
    const external = "https://other.example/guide?lang=zh#start";
    const post = "https://other.example/submit";
    const handoffs = new EventEmitter(), opened = [], requested = [];
    const openExternal = shell.openExternal;
    shell.openExternal = async url => { opened.push(url); handoffs.emit("open", url); };
    try {
      catalogSession.protocol.unhandle("https");
      catalogSession.protocol.handle("https", request => {
        requested.push(request.url);
        if (request.url === signIn) return Response.redirect(login, 302);
        if (request.url === login) return Response.redirect(callback, 302);
        const html = request.url === callback
          ? `<a id="external" target="_blank" href="${external}">Guide</a><form target="_blank" method="post" action="${post}"><input name="test" value="fixture"><button>Submit</button></form>`
          : request.url === partner ? `<a id="login" href="${signIn}">Sign in</a>` : `<a id="partner" href="${partner}">Partner</a>`;
        return new Response(html, { headers: { "Content-Type": "text/html" } });
      });
      await open("workbench");
      await js("window.lxe.desktop.teamSkillsView = window.prepareCatalogFixture; window.lxe.desktop.teamSkillsBrowser = window.catalogBrowserFixture; void 0");
      await click(".tab-team-skills");
      await waitFor("document.querySelector('.team-skills-viewport iframe') && !document.querySelector('.team-skills-loading')", "catalog home loaded");
      const guest = webContents.fromId(await js("document.querySelector('.team-skills-viewport iframe').contentDocument.querySelector('webview').getWebContentsId()"));
      const catalogHome = guest.getURL();
      const navigate = async selector => {
        const loaded = once(guest, "did-finish-load", { signal: AbortSignal.timeout(5000) });
        await guest.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).click()`, true);
        await loaded;
      };
      await navigate("#partner");
      assert.equal(guest.getURL(), partner);
      const redirects = [];
      guest.on("will-redirect", event => { if (event.isMainFrame) redirects.push(event.url); });
      await navigate("#login");
      assert.equal(guest.getURL(), callback);
      assert.deepEqual(redirects, [login, callback], "both main-frame redirects reached the navigation policy");
      const address = ".team-skills-page .browser-toolbar input";
      const navButtons = ".team-skills-page .browser-toolbar-history button";
      const currentHost = `document.querySelector('${address}').value`;
      await waitFor(`${currentHost} === '${new URL(callback).host}'`, "address reflects the login redirect");
      const editAddress = async () => {
        await focus(address);
        await waitFor(`document.activeElement === document.querySelector('${address}') && ${currentHost} === '${callback}'`,
          "editing reveals full URL");
      };
      await editAddress();
      await js(`document.querySelector('${address}').setSelectionRange(4, 4)`);
      await key("A", [process.platform === "darwin" ? "meta" : "control"]);
      await win.webContents.insertText("unsubmitted.example");
      assert.equal(await js(currentHost), "unsubmitted.example", "select-all replaces the full catalog address");
      await key("Escape");
      assert.equal(guest.getURL(), callback);
      await editAddress();
      await win.webContents.insertText("partner.example/typed#section");
      await key("Enter");
      const typed = "https://partner.example/typed#section";
      await waitFor(`${currentHost} === 'partner.example'`, "typed bare address navigated");
      assert.equal(guest.getURL(), typed);
      assert.ok(await js(`document.querySelector('${navButtons}:nth-child(2)').disabled`));
      await click(navButtons + ":first-child");
      await waitFor(`${currentHost} === '${new URL(callback).host}'`, "back restores callback");
      await click(navButtons + ":nth-child(2)");
      await waitFor(`${currentHost} === 'partner.example'`, "forward restores typed URL");
      const reloaded = once(guest, "did-finish-load", { signal: AbortSignal.timeout(5000) });
      await click(".team-skills-page [data-preview-refresh]");
      await reloaded;
      assert.equal(guest.getURL(), typed, "refresh reloads the embedded page");
      const homeButton = ".team-skills-page button[aria-label=回到技能目录]";
      assert.ok(await js(`document.querySelector('${homeButton} .navigation-icon-team-skills')?.checkVisibility()`),
        "the catalog logo is a named button");
      for (const width of [480, 1200]) {
        win.setContentSize(width, 900);
        await settle();
        const layout = await js(`(() => {
          const bar = document.querySelector('.team-skills-page .browser-toolbar');
          const logo = document.querySelector('${homeButton}').getBoundingClientRect();
          const field = document.querySelector('${address}').getBoundingClientRect();
          return { rightGap: bar.getBoundingClientRect().right - logo.right, padding: parseFloat(getComputedStyle(bar).paddingRight),
            afterAddress: field.right <= logo.left, sameRow: Math.abs(field.top - logo.top) < 1 };
        })()`);
        assert.ok(layout.afterAddress && layout.sameRow && Math.abs(layout.rightGap - layout.padding) < 1,
          `catalog logo at the toolbar's right edge at ${width}px: ${JSON.stringify(layout)}`);
      }
      await click(homeButton);
      await waitFor(`${currentHost} === '${new URL(catalogHome).host}'`, "home button returns to the catalog");
      assert.equal(guest.getURL(), catalogHome, "opens the fixed home URL in the same guest");
      await click(navButtons + ":first-child");
      await waitFor(`${currentHost} === 'partner.example'`, "back from catalog home restores the typed page");
      assert.equal(guest.getURL(), typed);
      await click(navButtons + ":first-child");
      await waitFor(`${currentHost} === '${new URL(callback).host}'`, "back after reload");
      await guest.executeJavaScript("document.querySelector('button').click()", true);
      const handoff = once(handoffs, "open", { signal: AbortSignal.timeout(5000) });
      await guest.executeJavaScript("document.querySelector('#external').click()", true);
      assert.deepEqual(await handoff, [external]);
      const scripted = "https://other.example/help";
      const nextHandoff = once(handoffs, "open", { signal: AbortSignal.timeout(5000) });
      await guest.executeJavaScript(`window.open(${JSON.stringify(scripted)}, "_blank"); void 0`, true);
      assert.deepEqual(await nextHandoff, [scripted]);
      assert.deepEqual(opened, [external, scripted], "the POST was not reopened as a GET");
      assert.ok(!requested.includes(post));
      assert.equal(guest.getURL(), callback, "the catalog stays on the current page");
    } finally {
      shell.openExternal = openExternal;
    }
  });
};
