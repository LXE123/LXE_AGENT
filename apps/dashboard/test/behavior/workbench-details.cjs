const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ win, js, step, load, waitFor, click, key, settle, state }) => {
  const storageKey = (what) => `lxe.workbench.skill-task.amazon-fba-capacity-report/capacity-report.${what}.v1`;
  // Open the requested directory through the workbench Home navigation.
  const open = async (index, language = "zh", group = "tools", beforeOpen) => {
    const clock = group === "tasks" ? "&clock=task" : "";
    await load(`?app=1&workspaces=1&contracts=1&workbench-fixture=1&section=workbench&platform=darwin&language=${language}${clock}`);
    await waitFor("Boolean(document.querySelector('.workbench-home'))", "workbench home");
    await click(`.workbench-index-header nav button:nth-child(${group === "tools" ? 3 : 2})`);
    await waitFor(`document.querySelectorAll('.workbench-tool-card').length === ${group === "tools" ? 2 : 1}`, "directory ready");
    await beforeOpen?.();
    await click(`.workbench-tool-card:nth-child(${index})`);
    await waitFor("Boolean(document.querySelector('.workbench-detail h1'))", "detail ready");
  };
  const noOverflow = async () => {
    const sizes = await js("Array.from(document.querySelectorAll('.content-panel,.workbench-detail,.asset-slot,.workbench-home,.home-pick,.home-shortcuts')).map(e=>({width:e.clientWidth,scroll:e.scrollWidth}))");
    assert.ok(sizes.length >= 2);
    assert.ok(sizes.every(s => s.width > 0 && s.scroll <= s.width + 1), JSON.stringify(sizes));
    assert.equal(await js("getComputedStyle(document.querySelector('.content-panel')).overflowY"), "auto", "long pages must scroll within the themed surface");
  };
  const capture = async (name, end = false) => {
    await noOverflow();
    if (!process.env.LXE_WORKBENCH_SCREENSHOTS) return;
    // Narrow layouts may scroll the main panel rather than the content panel.
    await js(`document.activeElement?.blur(); (() => { let element = document.querySelector('.workbench-detail, .workbench-home'); while (element) { element.scrollTop = ${end ? "element.scrollHeight" : "0"}; element = element.parentElement; } })(); document.fonts.ready`);
    await settle();
    await waitFor("document.getAnimations().every(a => a.effect?.getComputedTiming().endTime === Infinity || a.playState !== 'running')", "animation settled");
    mkdirSync(process.env.LXE_WORKBENCH_SCREENSHOTS, { recursive: true });
    writeFileSync(join(process.env.LXE_WORKBENCH_SCREENSHOTS, name + ".png"), (await win.webContents.capturePage()).toPNG());
    if (name === "workbench-home-light") {
      const panel = await js(`(() => {
        const {x, y, width, height} = document.querySelector('.content-panel.workbench-theme').getBoundingClientRect();
        return {x: Math.round(x), y: Math.round(y), width: Math.floor(width), height: Math.floor(height)};
      })()`);
      writeFileSync(join(process.env.LXE_WORKBENCH_SCREENSHOTS, "workbench-home-panel.png"),
        (await win.webContents.capturePage(panel)).toPNG());
    }
  };
  const themes = async (name, end = false) => {
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme='${theme}'`); await settle();
      await capture(name + "-" + theme, end);
    }
  };
  await step("assets show current, previous, empty and error states and preserve refresh and reveal", async () => {
    await open(2);
    await waitFor("document.querySelectorAll('.asset-slot').length===5", "assets ready");
    assert.equal(await js("document.querySelector('#input-assets-title').textContent"), "FBA模版与数据源");
    assert.equal(await js("document.querySelector('.input-assets-view').textContent.includes('越南备货设置')"), false);
    assert.equal(await js("document.querySelector('.workbench-detail-meta').textContent"), "3 / 5 已就绪");
    assert.equal(await js("document.querySelectorAll('.asset-slot-previous').length"), 1);
    assert.equal(await js("document.querySelectorAll('.asset-slot-empty').length"), 1);
    await themes("assets");
    await capture("assets-states-dark", true);
    await click('.asset-slot-header button');
    assert.ok((await state()).calls.some(c => c.operation === "assets.reveal" && c.input === "export_tax_master"));
    await js("behavior.assets.revealError(true)"); await click('.asset-slot-header button');
    assert.ok(await js("document.querySelector('.input-assets-view > [role=alert]').textContent.includes('ENOENT: fixture asset folder missing')"));
    await js("behavior.assets.revealError(false)"); await click('.asset-slot-header button');
    await js("behavior.assets.mode('hold')"); await click('.workbench-refresh');
    assert.equal(await js("document.querySelector('.workbench-refresh').disabled"), true);
    assert.equal(await js("document.querySelector('.asset-slot-list').getAttribute('aria-busy')"), "true");
    await js("behavior.assets.release()");
    await waitFor("!document.querySelector('.workbench-refresh').disabled", "refresh released");
    await js("behavior.assets.mode('error')"); await click('.workbench-refresh');
    assert.ok(await js("document.querySelector('.input-assets-view > [role=alert]').textContent.includes('PermissionError: fixture asset directory denied')"));
    assert.equal(await js("document.querySelectorAll('.asset-slot').length"), 5, "last data survives a refresh error");
    await js("behavior.assets.mode('empty')"); await click('.workbench-refresh');
    assert.equal(await js("document.querySelectorAll('.asset-slot').length"), 0);
    assert.ok(await js("Boolean(document.querySelector('.input-assets-view > .ui-empty-state[role=status]'))"));
    await capture("assets-empty-dark");
    await click('.workbench-back');
    await waitFor("document.querySelectorAll('.workbench-tool-card').length===2", "back returns to settings and tools");
    assert.equal(await js("document.querySelector('.workbench-tool-card:nth-child(2) .workbench-tool-name').textContent"), "FBA模版与数据源");
    await win.setContentSize(480, 900); await open(2, "en");
    await waitFor("document.querySelectorAll('.asset-slot').length===5", "narrow assets ready");
    await capture("assets-narrow-en");
    await win.setContentSize(1200, 900);
  });
  await step("Home filters by membership, keeps local tasks usable and opens only the selected team skill", async () => {
    await load("?app=1&workspaces=1&contracts=1&workbench-fixture=1&section=workbench&platform=darwin&language=zh");
    await waitFor("!!document.querySelector('.home-shortcuts .home-favorite')", "local tasks ready");
    await js(`behavior.state().sessions.slice(0, 4).forEach((s, i) => Object.assign(s, {
      message_count: 4, last_active_at: Math.floor(Date.now()/1000) - [500, 7800, 86400, 120000][i],
      title: ["分析美国站 Watch Bands 近 12 周的搜索趋势", "核对发货单 SP261211002 的采购明细", "更新韩国站本周备货清单", "整理上周店铺销量"][i]
    })); behavior.refreshWorkspaces()`);
    await waitFor("document.querySelectorAll('.home-resume').length === 3", "recent conversations");
    await click(".workbench-index-header nav button:nth-child(2)");
    const shortcuts = [
      ["purchase", "正常采购", "生成采购汇总、备货单和合同。", "boxes"],
      ["packing", "获取装箱数据", "按 SP 单号拆分装箱数据。", "package"],
      ["store-msku", "店铺 MSKU 数据", "导出店铺的 MSKU 列表。", "store"],
    ].map(([id, title, summary, icon]) => ({
      name: id, type: "amazon_fba", description: title, location: "/fixture/" + id, references: [], source: "user",
      tasks: [{ id, title, summary, icon, fields: [] }],
    }));
    await js("behavior.setHealth({gateway:'starting'})"); await settle();
    await js(`behavior.skillTask.extraSkills(${JSON.stringify(shortcuts)}); behavior.setHealth({gateway:'ready'})`);
    await waitFor("document.querySelectorAll('.workbench-tool-card').length === 4", "four local tasks");
    const picks = [
      ["亚马逊部", "竞品调研", "Pango 商品详情与畅销榜", "快速查看畅销品，筛出适合分析的竞品。"],
      ["Shopee部", "订单履约", "Shopee 店铺订单", "核对待处理订单和包裹，提前发现发货积压。"],
      ["亚马逊部", "关键词研究", "亚马逊 ABA 搜索词分析", "跟踪关键词排名，判断需求是增长还是波动。"],
    ].map(([department, scene, title, reason], i) => ({
      id: "46970b8d-5689-4781-897c-faf06baccf3" + i, department, scene, title, reason,
    }));
    picks[0].spotlight = "pin";
    picks[1].spotlight = "featured";
    const fixture = { status: "ready", picks, nextBatch: 1, departments: ["亚马逊部", "Shopee部", "速卖通部", "Coupang部"].map(name =>
      ({ name, picks: picks.filter(item => item.department === name) })) };
    await js(`window.homeData = ${JSON.stringify(fixture)};
      window.lxe.desktop.onTeamCatalogSession = callback => {
        window.changeCatalog = callback;
        return () => { delete window.changeCatalog; };
      };
      window.lxe.desktop.teamRecommendations = async (batch, index) => batch === 1 && index === -1
        ? { ...window.homeData, picks: [window.homeData.picks[0], {...window.homeData.picks[2], id:"46970b8d-5689-4781-897c-faf06baccf39", scene:"库存盘点", title:"仓库盘点"}], nextBatch: 0 }
        : window.homeData; void 0`);
    await click(".workbench-index-header nav button:first-child");
    const count = n => "document.querySelectorAll('.home-pick').length === " + n;
    const artwork = () => js(`[...document.querySelectorAll('.home-pick .pick-art')].map(el =>
      [el.dataset.letter, el.dataset.prop, !!el.querySelector('.pick-prop > *')])`);
    await waitFor(count(3), "combined picks");
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.home-pick .ui-badge'), b => b.textContent)"), ["置顶", "精选"]);
    assert.deepEqual(await artwork(), [["l", "lens", true], ["x", "parcel", true], ["e", "chart", true]]);
    await win.setContentSize(1180, 860); await settle();
    await themes("workbench-home");
    assert.equal(await js(`[...document.querySelectorAll(".home-pick-action, .home-favorite")].every(item =>
      item.matches(".ui-card-link") && !!item.closest(".ui-card"))`), true, "shared cards for favorites and recommendations");
    assert.equal(await js(`(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      return rect(".workbench-index-header h1").right < rect(".workbench-index-header nav").left
        && Math.abs(rect(".home-greeting").left - rect(".home-shortcuts").left) < 1
        && document.querySelector(".home-greeting").nextElementSibling.matches("section[aria-labelledby=quick-tasks-title]")
        && !document.querySelector(".home-greeting button, .home-scenes")
        && rect(".home-shortcuts > :last-child").top === rect(".home-shortcuts > :first-child").top
        && !document.querySelector(".workbench-home :is(textarea, [contenteditable=true])");
    })()`), true, "inline navigation and four shortcuts directly below the greeting");
    await click(".home-refresh");
    await waitFor(count(2), "next batch");
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.home-pick strong'), n => n.textContent)"), [picks[0].title, "仓库盘点"]);
    await click(".home-refresh");
    await waitFor(count(3), "wrap to first batch");
    await win.setContentSize(560, 1060); await settle();
    await capture("workbench-home-narrow");
    assert.equal(await js(`[...document.querySelectorAll('.home-pick')].every(pick => {
      const [mark, title, reason] = [...pick.children].map(node => node.getBoundingClientRect());
      return mark.right <= title.left && mark.right <= reason.left;
    })`), true, "narrow picks keep their text clear of the brand marks");
    await win.setContentSize(1180, 860); await settle();
    await click(".home-departments input[value='0']");
    await waitFor(count(2), "two recommendations");
    assert.deepEqual(await artwork(), [["l", "lens", true], ["e", "chart", true]]);
    assert.equal(await js("document.querySelector('.home-refresh').textContent"), "刷新");
    assert.equal(await js(`(() => {
      const [a, b] = [...document.querySelectorAll('.home-pick')].map(node => node.getBoundingClientRect());
      return a.right < b.left && a.top === b.top;
    })()`), true, "two picks share one row in a wide window");
    await capture("workbench-home-pair");
    await js("document.documentElement.dataset.theme='light'");
    await click(".home-departments input[value='2']");
    await waitFor(count(0), "empty department");
    assert.equal(await js("!!document.querySelector('.home-no-picks [role=status]')"), true);
    assert.ok(await js("document.querySelector('.home-shortcuts')?.textContent.includes('FBA')"));
    await capture("workbench-home-empty");
    await click(".home-departments input[value='1']");
    await waitFor(count(1), "single department");
    assert.equal(await js("document.querySelector('.home-pick strong').textContent"), picks[1].title);
    await capture("workbench-home-single");
    await win.setContentSize(480, 820); await settle();
    for (const [index, length] of [[0, 2], [2, 0], [1, 1]]) {
      await click(`.home-departments input[value='${index}']`);
      await waitFor(count(length), "narrow department " + index);
      await noOverflow();
    }
    await win.setContentSize(1180, 860); await settle();
    const office = [
      ["财务部", "费用核算", "费用报销审核", "核对票据金额和报销明细，列出需要复核的差异。"],
      ["人力资源部", "员工入职", "入职材料清单", "按岗位整理入职材料，标出还需要补交的文件。"],
      ["设计部", "视觉创意", "活动海报设计", "根据活动主题和商品配色，生成几版海报草稿。"],
      ["人力资源部", "内部沟通", "面试邀请邮件", "根据候选人信息和面试安排起草邀请邮件。"],
      ["设计部", "部门工具", "灵感助手", "整理本周收藏的参考资料，按主题归档。"],
    ].map(([department, scene, title, reason], i) => ({
      id: "46970b8d-5689-4781-897c-faf06baccf4" + i, department, scene, title, reason,
    }));
    const otherTeams = { status: "ready", picks: office.slice(0, 3), departments: ["财务部", "人力资源部", "设计部"].map(name =>
      ({ name, picks: office.filter(item => item.department === name) })) };
    await js(`window.savedData = window.homeData; window.homeData = ${JSON.stringify(otherTeams)}; void 0`);
    await click(".home-refresh");
    await waitFor(count(3), "office recommendations");
    assert.deepEqual(await artwork(), [["l", "calculator", true], ["x", "document", true], ["e", "palette", true]]);
    await capture("workbench-home-office");
    await click(".home-departments input[value='0']");
    await waitFor(count(1), "finance focus");
    assert.deepEqual(await artwork(), [["x", "calculator", true]], "the same skill keeps its prop when it changes position");
    assert.equal(await js(`(() => {
      const [mark, title] = [...document.querySelector('.home-pick').children].map(node => node.getBoundingClientRect());
      return mark.right < title.left;
    })()`), true);
    await capture("workbench-home-finance");
    await click(".home-departments input[value='1']");
    await waitFor(count(2), "HR recommendations");
    assert.deepEqual(await artwork(), [["l", "document", true], ["e", "plane", true]]);
    await capture("workbench-home-hr");
    assert.equal(await js("document.querySelectorAll('.home-pick-action').length"), 2);
    await click(".home-departments input[value='2']");
    await waitFor("Boolean(document.querySelector('.pick-art[data-prop=spark]'))", "generic design tool");
    assert.deepEqual(await artwork(), [["l", "palette", true], ["e", "spark", true]]);
    await capture("workbench-home-design");
    await js("window.homeData = {status:'login'}; behavior.ui.cloud({permission_version: 1200})");
    await waitFor("document.querySelector('.home-recommendations')?.innerText.includes('去登录')", "grant change drops stale results");
    assert.equal(await js(count(0)), true);
    for (const [status, message] of [["denied", "没有访问推荐的权限"], ["csrf", "推荐请求校验失败"]]) {
      await js(`window.homeData = {status:'${status}'}; void 0`);
      await click(".home-refresh");
      await waitFor(`document.querySelector('.home-recommendations')?.innerText.includes('${message}')`, status);
      assert.equal(await js(count(0)), true);
    }
    // A slow paint must not let the pin expire before the fixture can serve the next batch.
    // Freeze only the page clock. Home still has to schedule and run its own refresh timer.
    await js(`(() => {
      const now = Date.now, start = now();
      Date.now = () => start;
      window.resumeClock = () => { Date.now = now; };
      window.homeData = { status: "ready", departments: [], picks: [
        { ...window.savedData.picks[0], title: "即将到期", expiresAt: start + 100 },
      ] };
    })()`);
    try {
      await click(".home-refresh");
      await waitFor(count(1), "pin after request verification failure");
      assert.equal(await js("document.querySelector('.home-pick strong').textContent"), "即将到期");
      await js("window.homeData = window.savedData; void 0");
    } finally {
      await js("window.resumeClock(); delete window.resumeClock");
    }
    await waitFor(count(3), "expired pin triggers a fresh first batch without another click");
    await js("window.homeData = { status: 'unavailable' }; window.changeCatalog({ mode: 'account', partner: true, epoch: 3 })");
    await waitFor("!document.querySelector('.home-recommendations')", "partner does not inherit web recommendations");
    await js("window.homeData = window.savedData; window.changeCatalog({ mode: 'web', epoch: 4 })");
    await waitFor(count(3), "web session reloads the recommendations");
    await click(".home-picks .home-pick-action");
    await waitFor("history.state.section === 'team-skills'", "team details route");
    assert.equal(await js("history.state.view"), "skill:" + picks[0].id);
    await win.setContentSize(1200, 900);
  });
  await step("Home resumes sessions and opens favorites as editable drafts without sending", async () => {
    await require("./home-actions.cjs")({ load, js, state, click, waitFor, capture, settle });
  });
  await step("Skill tasks group by skill type, filter by a remembered type and search titles and summaries", async () => {
    const task = (id, title, summary) => ({ id, title, summary, icon: "file", fields: [] });
    const skill = (name, type, tasks) => ({ name, type, description: name, location: `/fixture/skills/${name}/SKILL.md`, references: [], source: "user", tasks });
    const more = [
      skill("fba-purchase old", "amazon_fba", [task("purchase", "旧版采购", "不可通过斜杠调用")]),
      skill("fba-purchase", "amazon_fba", [task("purchase", "正常采购", "生成采购单和采购合同。"), task("packing", "获取装箱数据", "按 SP 单号拆分装箱数据。")]),
      skill("mabang-store-msku-export", "replenishment", [task("store-msku", "店铺 MSKU 数据", "导出店铺的 MSKU 列表。")]),
    ];
    const cards = "[...document.querySelectorAll('.workbench-tool-card .workbench-tool-name')].map(e => e.textContent)";
    const headings = "[...document.querySelectorAll('.workbench-task-group h2')].map(e => e.textContent)";
    const search = ".workbench-task-filters input[type=search]";
    const loadTasks = async () => {
      await load("?app=1&workspaces=1&contracts=1&workbench-fixture=1&section=workbench&platform=darwin&language=zh");
      await waitFor("Boolean(document.querySelector('.home-shortcuts .home-favorite'))", "home task ready");
      await click(".home-shortcuts .home-favorite");
      await waitFor("Boolean(document.querySelector('.skill-task-form'))", "shortcut opens a task form");
      await click(".workbench-back");
      await waitFor("Boolean(document.querySelector('.home-shortcuts .home-favorite'))", "shortcut returns home");
      await click(".workbench-index-header nav button:nth-child(2)");
      await waitFor("document.querySelectorAll('.workbench-tool-card').length === 1", "directory ready");
      // Even a single type shows the filter, so the type is visible at a glance.
      assert.equal(await js("document.querySelectorAll('.workbench-task-filters input[type=radio]').length"), 2, "one type still has a filter");
      assert.equal(await js("document.querySelector('.workbench-task-filters .ui-segment')?.textContent"), "全部 1");
      const catalog = [
        { id: "amazon_fba", name_zh: "仓储", name_en: "Warehousing", description: "", sort_order: 1 },
        { id: "default", name_zh: "办公", name_en: "Office", description: "", sort_order: 2 },
      ];
      await js(`behavior.ui.cloud({skill_type_catalog: ${JSON.stringify(catalog)}})`);
      // The legacy skill must not add a card or affect the counts of launchable tasks.
      await js("behavior.setHealth({gateway: 'starting'})"); await settle();
      await js(`behavior.skillTask.extraSkills(${JSON.stringify(more)}); behavior.setHealth({gateway: 'ready'})`);
      await waitFor("document.querySelectorAll('.workbench-task-filters input[type=radio]').length === 4", "type filter ready");
    };
    await js("localStorage.removeItem('lxe.workbench.task-type.v2')");
    await loadTasks();
    assert.deepEqual(await js(headings), ["仓储2", "办公1", "replenishment · 未登记1"], "server order followed by unregistered types");
    assert.deepEqual(await js(cards), ["正常采购", "获取装箱数据", "FBA 库容报告", "店铺 MSKU 数据"]);
    assert.deepEqual(await js("[...document.querySelectorAll('.workbench-task-filters .ui-segment')].map(e => e.textContent)"), ["全部 4", "仓储 2", "办公 1", "replenishment · 未登记 1"]);

    await click(".workbench-task-filters input[value=replenishment]");
    await waitFor(`JSON.stringify(${cards}) === '["店铺 MSKU 数据"]'`, "one type shown");
    assert.deepEqual(await js(headings), [], "a single type needs no heading");
    await loadTasks();
    await waitFor(`JSON.stringify(${cards}) === '["店铺 MSKU 数据"]'`, "the chosen type is remembered");
    assert.equal(await js("document.querySelector('.workbench-task-filters input[value=replenishment]').checked"), true);

    await click(search); await win.webContents.insertText("采购");
    await waitFor("document.querySelector('.workbench-directory > .ui-notice')?.textContent.includes('没有匹配的任务')", "no match in this type");
    assert.deepEqual(await js(cards), []);
    await click(".workbench-directory > .ui-notice button");
    await waitFor(`${cards}.length === 4`, "filters cleared");
    assert.equal(await js(`document.querySelector('${search}').value`), "");
    assert.equal(await js("localStorage.getItem('lxe.workbench.task-type.v2')"), "");

    win.setContentSize(1100, 480); await settle();
    const offset = await js("(() => { const panel = document.querySelector('.workbench-theme'); panel.scrollTop = 120; return panel.scrollTop; })()");
    assert.ok(offset > 0, "the directory overflows the short window");
    await click(".tab-sessions"); await click(".app-sidebar .tab-workbench");
    await waitFor(`document.querySelector('.workbench-theme')?.scrollTop === ${offset}`, "directory scroll restored");
    win.setContentSize(1200, 900); await settle();
    await click(search); await win.webContents.insertText("sp 拆分");
    await waitFor(`JSON.stringify(${cards}) === '["获取装箱数据"]'`, "search matches the summary, every word, any case");
    assert.deepEqual(await js(headings), ["仓储1"], "groups without a match are hidden");
    await js(`(() => { const input = document.querySelector('${search}'); input.focus(); input.select(); })()`);
    await win.webContents.insertText("库容");
    await waitFor(`JSON.stringify(${cards}) === '["FBA 库容报告"]'`, "search spans every type");

    await click(".workbench-tool-card");
    await waitFor("Boolean(document.querySelector('.skill-task-form'))", "skill task opened");
    assert.equal(await js("document.querySelector('.app-sidebar .tab-workbench').getAttribute('aria-current')"), "page");
    await click(".workbench-back");
    await waitFor(`document.querySelector('${search}')?.value === '库容'`, "search restored after task details");
    await click(".session-new-button");
    await waitFor("Boolean(document.querySelector('.conversation-start'))", "new conversation from Workbench");
    await click(".app-sidebar .tab-workbench");
    await waitFor(`document.querySelector('${search}')?.value === '库容'`, "search restored after a new conversation");
    await click(".tab-automations");
    assert.equal(await js("document.querySelectorAll('.tab-workbench').length"), 0);
    await js("history.back()");
    await waitFor(`document.querySelector('${search}')?.value === '库容'`, "Back from Automations restores the Workbench search");

    await win.setContentSize(560, 900); await settle();
    const sizes = await js("[...document.querySelectorAll('.content-panel, .workbench-task-filters, .workbench-task-group')].map(e => ({ width: e.clientWidth, scroll: e.scrollWidth }))");
    assert.ok(sizes.length >= 3 && sizes.every(size => size.width > 0 && size.scroll <= size.width + 1), JSON.stringify(sizes));
    await win.setContentSize(1200, 900);
    if (process.env.LXE_WORKBENCH_SCREENSHOTS) {
      await loadTasks(); await js("document.querySelector('.workbench-index-bar input[value=grid]')?.click()"); await settle();
      mkdirSync(process.env.LXE_WORKBENCH_SCREENSHOTS, { recursive: true });
      for (const theme of ["light", "dark"]) {
        await js(`document.documentElement.dataset.theme='${theme}'`); await settle();
        writeFileSync(join(process.env.LXE_WORKBENCH_SCREENSHOTS, `task-directory-${theme}.png`), (await win.webContents.capturePage()).toPNG());
      }
      await js("document.querySelector('.workbench-index-bar input[value=list]')?.click()");
    }
    await js("localStorage.removeItem('lxe.workbench.task-type.v2')");
  });
  await step("Start using opens a task form or focuses a slash reference without starting a run", async () => {
    await load("?app=1&workspaces=1&contracts=1&workbench-fixture=1&section=team-skills&platform=darwin&language=zh");
    await waitFor("document.querySelector('.tab-team-skills[aria-current=page]')", "team catalog ready");
    const before = (await state()).calls.length;
    await js(`behavior.useTeamSkill({requestId:"fba",name:"amazon-fba-capacity-report",taskId:"capacity-report"})`);
    await waitFor("document.querySelector('.skill-task-start button')", "FBA form ready");
    assert.deepEqual(await js("behavior.teamUseResult()"), ["fba", null]);
    assert.equal(await js("document.querySelector('.workbench-detail h1').textContent"), "FBA 库容报告");
    const form = await js("document.querySelector('.skill-task-form').textContent");
    assert.match(form, /店铺/);
    assert.match(form, /站点/);
    assert.match(await js("document.querySelector('.skill-task-start button').textContent"), /开始/);
    const writes = (await state()).calls.slice(before).filter(call =>
      ["sessions.create", "sessions.permission.set", "sessions.send"].includes(call.operation));
    assert.deepEqual(writes, []);
    await js(`behavior.useTeamSkill({ requestId:"draft", name:"amazon-fba-capacity-report" })`);
    await waitFor("document.querySelector('.reference-editor [data-skill-reference]')?.textContent === '/amazon-fba-capacity-report'", "team skill reference in the composer");
    assert.deepEqual(await js("behavior.teamUseResult()"), ["draft", null]);
    assert.equal(await js("document.activeElement.matches('.reference-editor')"), true);
    await win.webContents.insertText("检查库存");
    await settle();
    assert.ok((await js("document.querySelector('.reference-editor').textContent")).endsWith("/amazon-fba-capacity-report 检查库存"));
    assert.equal((await state()).calls.slice(before).some(call => call.operation === "sessions.send"), false);
  });
  await step("A refreshed skill definition reconciles the open form, its submission and its saved edits", async () => {
    const options = (...values) => values.map(value => ({ value, label: value }));
    const format = { id: "format", label: "格式", type: "choice", required: true, options: options("legacy", "compact"), default: "legacy" };
    await open(1, "zh", "tasks", () => js(`behavior.skillTask.extraFields(${JSON.stringify([format])})`));
    await waitFor("document.querySelector('.skill-task-form select')?.value === 'legacy'", "original choice ready");
    const store = ".skill-task-form fieldset:first-of-type .ui-chip:first-child input";
    await click(store);

    const fields = [
      { ...format, options: options("compact", "summary"), default: "summary" },
      { id: "sections", label: "报告内容", type: "multi-choice", required: true, options: options("limits", "usage"), default: ["usage"] },
    ];
    await js("behavior.setHealth({gateway: 'starting'})");
    await waitFor("document.querySelector('.skill-task-start button').disabled", "runtime paused");
    await js(`behavior.skillTask.extraFields(${JSON.stringify(fields)}); behavior.setHealth({gateway: 'ready'})`);
    await waitFor("document.querySelectorAll('.skill-task-form fieldset').length === 3", "refreshed form rendered");
    assert.equal(await js(`document.querySelector('${store}').checked`), true, "the selected store survives");
    assert.equal(await js("document.querySelector('.skill-task-form select').value"), "summary");
    assert.deepEqual(await js("[...document.querySelectorAll('.skill-task-form fieldset:last-of-type input')].map(input => input.checked)"), [false, true]);

    await click(".skill-task-start button");
    await click(".permission-confirm-dialog button[data-variant=contrast]");
    await waitFor("Boolean(document.querySelector('.skill-task-scope'))", "submitted refreshed defaults");
    const send = (await state()).calls.find(call => call.operation === "sessions.send");
    assert.ok(send.input.text.includes("  format: summary\n  sections:\n    - usage"));
    await click(".skill-task-form fieldset:first-of-type .ui-chip:nth-child(2) input");
    const saved = await js(`JSON.parse(localStorage.getItem('${storageKey("form")}'))`);
    assert.deepEqual(saved.stores, ["Amazon-XIUTAI-US", "Amazon-YYH-US"]);
    assert.equal(saved.format, "summary");
    assert.deepEqual(saved.sections, ["usage"]);
  });
  await step("Late poll and refresh responses from a previous run leave the selected outcome intact", async () => {
    const runs = ["A", "B"].map((id, index) => ({
      id, turn_id: id, session_id: `task-${id}`, scope: [{ label: "运行", value: id }], created_at: Date.now() - index,
    }));
    await open(1, "zh", "tasks", () => js(`
      localStorage.setItem('${storageKey("runs")}', ${JSON.stringify(JSON.stringify(runs))});
      behavior.skillTask.phase('completed');
      behavior.skillTask.holdOutcomes('A');
    `));
    const requests = "behavior.state().calls.filter(call => call.operation === 'sessions.detail' && call.input.message_turn_id === 'A').length";
    await waitFor(`${requests} === 1`, "poll waiting for A");
    await js("[...document.querySelectorAll('.skill-task-actions button')].find(button => button.textContent === '刷新').click()");
    await waitFor(`${requests} === 2`, "refresh waiting for A");
    await js("behavior.skillTask.phase('cancelled')");
    await click(".skill-task-history li:nth-child(2) button");
    const emptyOutcome = "document.querySelector('.skill-task-run')?.textContent.includes('这次运行没有交付文件')";
    await waitFor(emptyOutcome, "B loaded with no deliveries");
    assert.equal(await js("document.querySelector('.skill-task-scope dd').textContent"), "B");

    await js("behavior.skillTask.releaseOutcome(); behavior.skillTask.releaseOutcome('Failed to refresh A')");
    await settle();
    assert.equal(await js("document.querySelector('.skill-task-run .skill-task-reply, .skill-task-run .skill-task-files')"), null);
    assert.equal(await js("document.querySelector('.skill-task > [role=alert]')"), null);
    assert.ok(await js(emptyOutcome), "B keeps its loaded result after A returns");
  });
  await step("A skill task form starts a background run, follows its status and lists what it delivered", async () => {
    const historyComplete = "document.querySelectorAll('.skill-task-history li').length === 2 && document.querySelectorAll('.skill-task-history .skill-task-dot[data-state=completed]').length === 2";
    const poll = async (expected = 1) => {
      await waitFor(`behavior.clock.pending === ${expected}`, `${expected} task polls scheduled`);
      const lookups = "behavior.state().calls.filter(call => call.operation === 'sessions.turn.lookup').length";
      const before = await js(lookups);
      assert.equal(await js(`behavior.clock.advance(3999); ${lookups}`), before, "no early task refresh");
      assert.equal(await js(`behavior.clock.advance(1); ${lookups}`), before + expected, "one lookup per unfinished task");
    };
    await open(1, "zh", "tasks");
    await js(`["runs", "form", "full-access"].forEach(what => localStorage.removeItem('lxe.workbench.skill-task.amazon-fba-capacity-report/capacity-report.' + what + '.v1')); behavior.skillTask.phase('running')`);
    await open(1, "zh", "tasks");
    assert.equal(await js("document.querySelector('.workbench-detail h1').textContent"), "FBA 库容报告", "the page takes its title from agents/lxe.yaml");
    await waitFor("document.querySelectorAll('.skill-task-chips input[type=checkbox]').length===15", "choices ready");
    await waitFor("!document.querySelector('.skill-task-start button').disabled", "skill checked");
    assert.ok(await js("document.querySelector('.skill-task-main > .ui-empty-state')?.textContent.includes('还没有运行')"));
    assert.equal(await js("document.querySelectorAll('.skill-task-chips input:checked').length"), 8, "the declared default selects all eight sites");
    await themes("task-start");
    await click(".skill-task-start button");
    assert.ok(await js("document.querySelector('.skill-task > [role=alert]').textContent.includes('有参数需要修改')"));
    assert.ok(await js("document.querySelector('.skill-task-choices .skill-task-error').textContent.includes('至少选择一项')"), "the empty required field says why");
    await click(".skill-task-form textarea");
    await win.webContents.insertText("XP1");
    await click(".skill-task-form fieldset:nth-of-type(1) .ui-chip:nth-child(2) input");
    await click(".skill-task-form fieldset:nth-of-type(1) .ui-chip:nth-child(1) input");
    await click(".skill-task-form fieldset:nth-of-type(2) .ui-chip:last-child input");
    await click(".skill-task-start button");
    await waitFor("document.querySelector('.skill-task-form .ui-field-error')?.textContent.includes('格式不对：XP1')", "pattern checked before sending");
    assert.equal((await state()).calls.filter(call => call.operation === "sessions.send").length, 0, "nothing is sent while a field is wrong");
    await js("document.querySelector('.skill-task-form textarea').select()");
    await win.webContents.insertText("SP2600123456");
    const toggle = ".skill-task-access .skill-task-switch input";
    assert.equal(await js(`document.querySelector('${toggle}').checked`), true, "Full access starts on");
    const runOperations = ["workspaces.register", "sessions.create", "sessions.permission.set", "sessions.send"];
    const firstStart = (await state()).calls.length;
    await click(".skill-task-start button");
    await waitFor("Boolean(document.querySelector('.permission-confirm-dialog'))", "first Full access start asks");
    await capture("task-full-access-confirm-dark");
    await click(".permission-confirm-dialog footer button:first-child");
    await waitFor("!document.querySelector('.permission-confirm-dialog')", "cancel returns to the form");
    assert.deepEqual((await state()).calls.slice(firstStart).filter(call => runOperations.includes(call.operation)), []);
    assert.equal(await js(`document.querySelector('${toggle}').checked`), true, "cancel keeps the preference");
    await click(toggle);
    await click(".skill-task-start button");
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state==='running'", "run running");
    const send = (await state()).calls.find(call => call.operation === "sessions.send");
    assert.deepEqual(Object.keys(send.input), ["text"], "the run opens a new session in the default workspace");
    assert.ok(send.input.text.startsWith("/amazon-fba-capacity-report\n\n工作台任务：FBA 库容报告（capacity-report）\n"));
    assert.ok(send.input.text.includes("```yaml\ntask: capacity-report\nparams:\n  stores:\n    - Amazon-XIUTAI-US\n    - Amazon-YYH-US\n"), "options keep their declared order");
    assert.ok(send.input.text.includes("  sites:\n    - US\n    - CA\n    - SA\n    - AE\n    - UK\n    - DE\n    - AU\n  delivery_no:\n    - SP2600123456\n```"));
    assert.equal(await js("document.querySelector('.skill-task-start button').disabled"), true, "one run at a time");
    // At 1200px the docked sidebar leaves the form in its stacked layout.
    assert.equal(await js("getComputedStyle(document.querySelector('.skill-task-layout')).gridTemplateColumns.split(' ').length"), 1);
    await click(".sidebar-toggle-button");
    await waitFor("document.querySelector('.skill-task-layout').clientWidth > 860", "room for side-by-side results");
    // The host's Reduce Motion setting must not decide this assertion.
    win.webContents.debugger.attach("1.3");
    try {
      await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
      assert.equal(await js("getComputedStyle(document.querySelector('.skill-task-state .ui-spinner')).animationName"), "ui-spinner-turn", "the running badge spins");
    } finally { win.webContents.debugger.detach(); }
    assert.equal(await js("(() => { const form = document.querySelector('.skill-task-form').getBoundingClientRect(); const run = document.querySelector('.skill-task-run').getBoundingClientRect(); return run.left > form.right && Math.abs(run.top - form.top) < 4; })()"), true, "start on the left, results on the right");
    assert.equal(await js("(() => { const side = document.querySelector('.skill-task-side'), layout = document.querySelector('.skill-task-layout').getBoundingClientRect(), box = side.getBoundingClientRect(), run = document.querySelector('.skill-task-run').getBoundingClientRect(); return getComputedStyle(side).backgroundSize === '1px calc(100% - 20px)' && Math.abs(box.bottom - layout.bottom) < 1 && Math.abs(box.right - (document.querySelector('.skill-task-form').getBoundingClientRect().right + run.left) / 2) < 2; })()"), true, "a rule starting below the header sits midway between the columns");
    const unselectedBorder = await js("getComputedStyle(document.querySelector('.ui-chip:nth-child(3) .ui-chip-body')).borderColor");
    const chip = await js("(() => { const box = document.querySelector('.ui-chip:nth-child(3) span').getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; })()");
    win.webContents.sendInputEvent({ type: "mouseMove", ...chip });
    await waitFor(`getComputedStyle(document.querySelector('.ui-chip:nth-child(3) .ui-chip-body')).borderColor !== ${JSON.stringify(unselectedBorder)}`, "hover highlights an unchosen chip border");
    await capture("task-chip-hover-dark");
    win.webContents.sendInputEvent({ type: "mouseMove", x: 2, y: 2 });
    assert.match(await js("document.querySelector('.skill-task-elapsed').textContent"), /^已运行 \d+ 秒$/, "elapsed time shows while running");
    assert.deepEqual(await js("[...document.querySelectorAll('.skill-task-scope dd')].map(item => item.textContent)"),
      ["Amazon-XIUTAI-US、Amazon-YYH-US", "美国、加拿大、沙特阿拉伯、阿联酋、英国、德国、澳大利亚", "SP2600123456"], "the run lists its inputs in words");
    assert.notEqual(await js("getComputedStyle(document.querySelector('.skill-task-state')).backgroundColor"), await js("getComputedStyle(document.querySelector('.skill-task-state[data-state]')).color"), "badge pairs a tint with its text colour");
    await capture("task-running-dark");
    await js("behavior.skillTask.phase('completed')");
    await poll();
    await waitFor("document.querySelector('.skill-task-state').dataset.state==='completed'", "run completed");
    await waitFor("document.querySelectorAll('.skill-task-files li').length===2", "delivered files listed");
    const detail = (await state()).calls.filter(call => call.operation === "sessions.detail" && call.input.message_turn_id).at(-1);
    assert.deepEqual(detail.input, { session_id: "task-session", message_turn_id: "task-turn-1", message_limit: 200 }, "results come from the run's own turn");
    assert.ok(await js("document.querySelector('.skill-task-reply strong')?.textContent === '没有'"), "the final reply renders as Markdown");
    assert.equal(await js("document.querySelector('.skill-task-progress')"), null, "a finished run drops the progress block");
    assert.equal(await js("document.querySelector('.skill-task-start button').disabled"), false);
    await themes("task-complete", true);

    await click(toggle);
    await js("behavior.skillTask.phase('running')");
    const before = (await state()).calls.length;
    await click(".skill-task-start button");
    await waitFor("Boolean(document.querySelector('.permission-confirm-dialog'))", "cancelled consent is asked for again");
    await click(".permission-confirm-dialog button[data-variant=contrast]");
    await waitFor("document.querySelector('.skill-task-meta')?.textContent.includes('Full access')", "run marked Full access");
    const sequence = (await state()).calls.slice(before)
      .filter(call => runOperations.includes(call.operation));
    assert.deepEqual(sequence.map(call => call.operation), ["workspaces.register", "sessions.create", "sessions.permission.set", "sessions.send"]);
    assert.equal(sequence[0].input.directory, "/fixture/default", "the session opens in the default workspace");
    assert.deepEqual(sequence[2].input, { session_id: "task-full-session-1", permission_mode: "danger-full-access" });
    assert.equal(sequence[3].input.session_id, sequence[2].input.session_id, "the task goes to the raised session");
    await capture("task-full-access-dark");
    // Looking at an older run while the newest one is going does not free the start button.
    await click(".skill-task-history li:nth-child(2) button");
    await waitFor("document.querySelector('.skill-task-run > .ui-notice[data-tone=neutral]') && document.querySelector('.skill-task-history li:first-child .skill-task-dot').dataset.state==='running'", "older run shown while the newest runs");
    assert.equal(await js("document.querySelector('.skill-task-start button').disabled"), true, "one run at a time, whichever run is shown");
    assert.ok(await js("document.querySelector('.skill-task-start').textContent.includes('上一次运行还没结束')"));
    await click(".skill-task-run > .ui-notice[data-tone=neutral] button");
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state==='running' && !document.querySelector('.skill-task-run > .ui-notice[data-tone=neutral]')", "back on the running run");
    await js("behavior.skillTask.phase('completed')");
    await poll();
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state==='completed'", "Full access run completed");
    // History rows carry how each run ended; an older run says so and offers the way back.
    await waitFor(historyComplete, "history states known");
    assert.equal(await js("document.querySelector('.skill-task-history li:first-child button').getAttribute('aria-current')"), "true");
    await click(".skill-task-history li:nth-child(2) button");
    await waitFor("Boolean(document.querySelector('.skill-task-run > .ui-notice[data-tone=neutral]'))", "viewing an older run");
    assert.equal(await js("getComputedStyle(document.querySelector('.skill-task-history li:nth-child(2) button')).backgroundColor === getComputedStyle(document.querySelector('.skill-task-history li:first-child button')).backgroundColor"), false, "the selected row is filled");
    await capture("task-history-dark");
    await click(".skill-task-run > .ui-notice[data-tone=neutral] button");
    await waitFor("!document.querySelector('.skill-task-run > .ui-notice[data-tone=neutral]') && document.querySelector('.skill-task-history li:first-child button').getAttribute('aria-current')==='true'", "back to the latest run");
    // A queued run stops by session; the Gateway takes a turn id only for the turn that is executing.
    await js("behavior.skillTask.phase('queued')");
    await waitFor("!document.querySelector('.skill-task-start button').disabled", "ready for another run");
    await click(".skill-task-start button");
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state==='queued'", "run queued");
    const beforeStop = (await state()).calls.length;
    await click(".skill-task-actions button:nth-of-type(2)");
    await poll();
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state==='cancelled'", "queued run stopped");
    const stop = (await state()).calls.slice(beforeStop).find(call => call.operation === "sessions.stop");
    assert.deepEqual(stop.input, { session_id: "task-full-session-2" }, "a queued run is stopped without its turn id");
    assert.equal(await js("document.querySelector('.skill-task > [role=alert]')"), null, "stopping a queued run shows no error");
    // A run whose conversation was deleted says so instead of failing to read its files, and can be removed from the list.
    assert.equal(await js("document.querySelectorAll('.skill-task-history li').length"), 3);
    await js("behavior.skillTask.deleteSession('task-session')");
    await click(".skill-task-history li:last-child button");
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state==='deleted'", "deleted conversation noticed");
    assert.ok(await js("document.querySelector('.skill-task-history li:last-child .skill-task-history-state').textContent === '对话已删除'"));
    assert.deepEqual(await js("[...document.querySelectorAll('.skill-task-actions button')].map(button => button.textContent)"), ["从记录中移除"], "only removal is left");
    assert.equal(await js("document.querySelector('.skill-task [role=alert]')"), null, "no raw error for a deleted conversation");
    assert.equal(await js("document.querySelector('.skill-task-files')"), null);
    await capture("task-deleted-dark");
    await click(".skill-task-forget[data-variant=danger-soft]");
    await waitFor("document.querySelectorAll('.skill-task-history li').length===2", "run removed from the list");
    assert.equal(await js("document.querySelector('.skill-task-history li:first-child button').getAttribute('aria-current')"), "true", "the newest run is shown after removal");
    assert.equal(await js(`JSON.parse(localStorage.getItem('${storageKey("runs")}')).length`), 2);
    assert.equal((await state()).calls.filter(call => call.operation === "sessions.delete").length, 0, "removal never deletes the conversation");
    assert.ok(await js("[...document.querySelectorAll('.skill-task-actions button')].some(button => button.textContent === '从记录中移除')"), "a finished run can be removed too");
    await win.setContentSize(480, 900); await open(1, "en", "tasks");
    // A reload recreates the in-memory fixture; the run itself comes back from local history.
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state === 'running' && behavior.clock.pending === 2",
      "restored current and older runs start polling before completion");
    await js("behavior.skillTask.phase('completed')");
    await poll(2);
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state==='completed'", "history restored");
    await waitFor(historyComplete, "older rows refresh until they settle");
    assert.equal(await js("behavior.clock.pending"), 0, "settled history stops polling");
    await waitFor("document.querySelectorAll('.skill-task-chips input:checked').length===9", "last values are remembered");
    assert.equal(await js("document.querySelector('.skill-task-form textarea').value"), "SP2600123456");
    assert.equal(await js(`document.querySelector('${toggle}').checked`), true, "Full access choice is remembered");
    await capture("task-narrow-en", true);
    await win.setContentSize(1200, 900);
  });
  const invoiceField = { id: "source", label: "发货单", type: "file", multiple: false, required: true, extensions: ["xlsx"] };
  await step("Date pickers clear, enforce bounds and submit an inclusive period", async () => {
    await open(1, "en", "tasks", () => js(`
      localStorage.removeItem('${storageKey("runs")}');
      localStorage.removeItem('${storageKey("form")}');
      localStorage.setItem('${storageKey("full-access")}', 'false');
      behavior.skillTask.dateFields();
      behavior.skillTask.phase('completed');
    `));
    const trigger = name => `button[name="${name}"]`;
    const day = date => `:popover-open [role="gridcell"][aria-label="${date}"]`;
    await waitFor("Boolean(document.querySelector('button[name=ship_date]'))", "date fields ready");
    await click(".skill-task-chips input");
    await click(trigger("ship_date"));
    assert.equal(await js(`document.querySelector('${day("2026-11-30")}').disabled`), true);
    await click(':popover-open .ui-button');
    assert.match(await js("document.querySelector('button[name=ship_date]').textContent"), /Choose/);
    // An empty picker opens at the nearest allowed month when today falls outside its bounds.
    await click(trigger("ship_date"));
    await click(day("2026-12-09"));
    await click(trigger("period.start"));
    await click(day("2026-12-08"));
    await click(trigger("period.end"));
    assert.equal(await js(`document.querySelector('${day("2026-12-07")}').disabled`), true);
    await click(day("2026-12-11"));
    await click(".skill-task-start button");
    assert.match(await js("document.querySelector('fieldset [role=alert]').textContent"), /at most 3 days/);
    assert.equal((await state()).calls.some(call => call.operation === "sessions.send"), false);
    await click(trigger("period.end"));
    await click(day("2026-12-10"));
    await click(".skill-task-start button");
    await waitFor("Boolean(document.querySelector('.skill-task-scope'))", "date task sent");
    const send = (await state()).calls.find(call => call.operation === "sessions.send");
    assert.ok(send.input.text.includes('  ship_date: "2026-12-09"\n  period: { start: "2026-12-08", end: "2026-12-10" }'));
  });
  const openFileTask = (fields, fullAccess) => open(1, "zh", "tasks", () => js(`
    localStorage.removeItem('${storageKey("runs")}');
    localStorage.removeItem('${storageKey("form")}');
    localStorage.setItem('${storageKey("full-access")}', '{"confirmed":true,"enabled":${fullAccess}}');
    behavior.skillTask.extraFields(${JSON.stringify(fields)});
    behavior.skillTask.phase('completed');
  `));
  await step("File fields receive local drops and send selected attachments with either permission mode", async () => {
    await openFileTask([invoiceField, { id: "extras", label: "明细", type: "file", multiple: true, required: false, extensions: ["csv"] }], false);
    const zone = ".skill-task-dropzone";
    await waitFor(`document.querySelectorAll('${zone}').length === 2`, "file fields ready");
    await click(".skill-task-chips input");
    await click(zone + " button");
    assert.deepEqual((await state()).calls.filter(call => call.operation === "selectFiles").at(-1).input,
      { extensions: ["xlsx"], multiple: false });
    const list = ".skill-task-input-files li";
    assert.match(await js(`document.querySelector('${list}').textContent`), /invoice\.xlsx.*1 KB/);
    await click(list + " button");
    assert.equal(await js(`document.querySelector('${list}')`), null);
    assert.ok((await state()).calls.some(call => call.operation === "discardFiles" && call.input.includes("selected-invoice")));
    await click(".skill-task-start button");
    assert.equal((await state()).calls.some(call => call.operation === "sessions.send"), false);
    assert.match(await js("document.querySelector('.skill-task-input-files [role=alert]').textContent"), /请选择|选择一个文件/);
    await click(".skill-task-input-files:last-of-type .skill-task-dropzone button");
    assert.deepEqual((await state()).calls.filter(call => call.operation === "selectFiles").at(-1).input,
      { extensions: ["csv"], multiple: true });
    assert.match(await js("document.querySelector('.skill-task-input-files:last-of-type [role=alert]').textContent"), /invoice\.xlsx/);

    const drop = (target, names) => js(`(() => {
      const dataTransfer = new DataTransfer();
      for (const name of ${JSON.stringify(names)}) dataTransfer.items.add(new File(["1"], name));
      const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer });
      ${target}.dispatchEvent(event);
      return event.defaultPrevented;
    })()`);
    assert.ok(await drop("document.body", ["outside.csv"]));
    assert.equal((await state()).calls.some(call => call.operation === "dropFiles"), false);
    assert.ok(await drop(`document.querySelectorAll('${zone}')[1]`, ["detail.csv", "bad.txt"]));
    await waitFor("document.querySelector('.skill-task-input-files:last-of-type [role=alert]')?.textContent.includes('bad.txt')", "filtered drop");
    await click(zone + " button");
    await js("behavior.skillTask.sendError('fixture send error')");
    await click(".skill-task-start button");
    assert.match(await js("document.querySelector('.skill-task > [role=alert]').textContent"), /fixture send error/);
    assert.equal(await js(`document.querySelectorAll('${list}').length`), 2);
    await js("behavior.skillTask.sendError('')");
    await click(".skill-task-start button");
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state === 'completed'", "files sent");
    const send = (await state()).calls.filter(call => call.operation === "sessions.send").at(-1);
    assert.deepEqual(send.input.attachment_ids, ["selected-invoice", "drop-detail.csv"]);
    assert.equal(send.input.session_id, undefined);
    assert.equal(await js(`document.querySelectorAll('${list}').length`), 0);
    await click(zone + " button");
    await click(".skill-task-access .skill-task-switch input");
    await click(".skill-task-start button");
    const full = (await state()).calls.filter(call => call.operation === "sessions.send").at(-1);
    assert.equal(full.input.session_id, "task-full-session-1");
    assert.deepEqual(full.input.attachment_ids, ["selected-invoice"]);
  });
  await step("Task files preview only images, page within a field and preserve the submitted attachment order", async () => {
    await openFileTask([
      { id: "product", label: "商品原图", type: "file", multiple: false, required: true, extensions: ["png"] },
      { id: "refs", label: "参考文件", type: "file", multiple: true, required: false },
    ], false);
    const fields = ".skill-task-input-files", zone = ".skill-task-dropzone";
    const refs = fields + ":last-of-type", dialog = ".sent-image-dialog[open]";
    await waitFor(`document.querySelectorAll('${zone}').length === 2`, "image fields ready");
    await click(".skill-task-chips input");
    await click(zone + " button");
    await waitFor("document.querySelector('.skill-task-thumbnail img')?.naturalWidth === 160", "selected image thumbnail");
    await click(".skill-task-image [aria-haspopup=dialog]");
    await waitFor("document.querySelector('.image-preview-stage img')?.naturalWidth === 800", "expanded image on demand");
    assert.equal(await js("document.querySelector('.image-pager')"), null);
    await key("Escape");
    await waitFor("!document.querySelector('.sent-image-dialog')", "single preview dismissed");
    await js(`(() => {
      const dataTransfer = new DataTransfer();
      for (const name of ["front.png", "side.png", "notes.pdf", "back.png", "broken.png"]) {
        dataTransfer.items.add(new File(["1"], name, { type: name.endsWith(".png") ? "image/png" : "application/pdf" }));
      }
      document.querySelector('${refs} ${zone}').dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    })()`);
    await waitFor(`document.querySelectorAll('${refs} .skill-task-thumbnail img').length === 3 &&
      document.querySelector('${refs} li:last-child').textContent.includes("文件预览失败")`, "mixed thumbnails with failure");
    const previews = (await state()).calls.filter(c => c.operation === "previewDraft").map(c => c.input);
    assert.equal(previews.some(p => p.id.endsWith("pdf")), false);
    assert.deepEqual(previews.filter(p => p.variant === "expanded").map(p => p.id), ["selected-photo"]);
    const positions = await js(`Array.from(document.querySelectorAll('${refs} li'), e => [e.offsetLeft, e.offsetTop])`);
    assert.ok(positions[0][0] < positions[1][0] && positions[0][1] === positions[1][1]);
    assert.ok(positions[2][1] > positions[1][1] && positions[3][1] > positions[2][1]);
    await click(refs + " li:last-child .skill-task-image-caption button");
    assert.equal(await js(`document.querySelector('${dialog}')`), null);
    assert.ok((await state()).calls.some(c => c.operation === "discardFiles" && c.input.includes("drop-broken.png")));
    await click(refs + " li:nth-child(2) [aria-haspopup=dialog]");
    await waitFor("document.querySelector('.image-pager')?.textContent.includes('2 / 3')", "only images in this field");
    await key("Right");
    await waitFor("document.querySelector('.image-preview-stage img')?.alt === 'back.png'", "navigate past document");
    await click(".image-pager button:first-child");
    await waitFor("document.querySelector('.image-preview-stage img')?.alt === 'side.png'", "navigate back");
    await key("Escape");
    await waitFor(`!document.querySelector('${dialog}')`, "gallery dismissed");
    win.setContentSize(480, 900); await settle(); await noOverflow();
    win.setContentSize(1200, 900); await settle();
    await click(".skill-task-start button");
    await waitFor("document.querySelector('.skill-task-state')?.dataset.state === 'completed'", "mixed files sent");
    assert.deepEqual((await state()).calls.find(call => call.operation === "sessions.send").input.attachment_ids,
      ["selected-photo", "drop-front.png", "drop-side.png", "drop-notes.pdf", "drop-back.png"]);
    assert.equal(await js("document.querySelector('.skill-task-attachments')"), null);
  });
  await step("A failed Full access attachment send restores the reused blank session or reports both errors", async () => {
    await openFileTask([invoiceField], true);
    await click(".skill-task-chips input");
    await click(".skill-task-dropzone button");
    // New conversation uses sessions.create for the selected workspace.
    const rpc = (operation, input) => js(`window.lxe.dashboard.call(${JSON.stringify({ operation, input })})`);
    const workspace = await rpc("workspaces.register", { directory: "/fixture/default" });
    const newConversation = () => rpc("sessions.create", { workspace_id: workspace.workspace_id });
    const { session_id } = await newConversation();
    await rpc("sessions.permission.set", { session_id, permission_mode: "read-only" });
    const sendError = "ENOENT: no such file or directory, stat '/fixture/invoice.xlsx'";
    await js(`behavior.skillTask.sendError(${JSON.stringify(sendError)})`);
    const submit = async () => {
      const before = (await state()).calls.length;
      await click(".skill-task-start button");
      return (await state()).calls.slice(before).filter(call =>
        ["sessions.create", "sessions.permission.set", "sessions.send", "sessions.delete"].includes(call.operation));
    };
    const alert = () => js("document.querySelector('.skill-task > [role=alert]').textContent");
    const failed = await submit();
    assert.deepEqual(failed.map(call => call.operation), ["sessions.create", "sessions.permission.set", "sessions.send", "sessions.permission.set"]);
    assert.deepEqual(failed[1].input, { session_id, permission_mode: "danger-full-access" });
    assert.equal(failed[2].input.session_id, session_id);
    assert.deepEqual(failed[2].input.attachment_ids, ["selected-invoice"]);
    assert.deepEqual(failed[3].input, { session_id, permission_mode: "read-only" });
    assert.equal(await alert(), sendError);
    const reused = await newConversation();
    assert.equal(reused.session_id, session_id);
    assert.equal(reused.permission_mode, "read-only");
    assert.equal(reused.blank, true);

    await js("behavior.skillTask.permissionError('danger-full-access', 'fixture elevation error')");
    const elevation = await submit();
    assert.deepEqual(elevation.map(call => call.operation), ["sessions.create", "sessions.permission.set", "sessions.permission.set"]);
    assert.deepEqual(elevation[2].input, { session_id, permission_mode: "read-only" });
    assert.equal(await alert(), "fixture elevation error");
    await js("behavior.skillTask.permissionError('danger-full-access', '')");

    const restoreError = "SQLITE_READONLY: fixture permission update denied";
    await js(`behavior.skillTask.permissionError('read-only', ${JSON.stringify(restoreError)})`);
    await submit();
    const message = await alert();
    assert.ok(message.startsWith(sendError), message);
    assert.ok(message.includes(restoreError), message);
    assert.equal((await newConversation()).permission_mode, "danger-full-access");

    const alreadyFull = await submit();
    assert.deepEqual(alreadyFull.map(call => call.operation), ["sessions.create", "sessions.send"]);
    assert.equal(await alert(), sendError);
  });
  await step("Task inputs search, segment, deduplicate and reveal invalid advanced settings", async () => {
    const fields = [
      { id: "country", label: "国家", type: "choice", required: true, default: "US",
        options: ["US", "CA", "AU", "DE", "UK", "MX", "BR", "ES", "IT", "JP"].map(value => ({ value, label: value === "JP" ? "日本" : value })) },
      { id: "order", label: "排序", type: "choice", required: false,
        options: [{ value: "new", label: "最新" }, { value: "top", label: "热门" }] },
      { id: "ids", label: "编号", type: "text", required: true, multiple: true, split: "tokens", min_items: 2, pattern: "^[AB]$" },
      { id: "description", label: "文案", type: "text", required: false, multiple: false, multiline: true, max_length: 5, advanced: true },
    ];
    await open(1, "zh", "tasks", () => js(`["runs","form","full-access"].forEach(what => localStorage.removeItem((${storageKey})(what)));
      behavior.skillTask.extraFields(${JSON.stringify(fields)})`));
    const form = ".skill-task-form";
    await waitFor("document.querySelector('.skill-task-form .ui-select-button')", "picker ready");
    await click(form + " .ui-select-button");
    await waitFor("document.activeElement.role === 'combobox'", "search focused");
    await win.webContents.insertText("jp");
    await waitFor("document.querySelectorAll('.skill-task-search [role=option]').length === 1", "filter by code");
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    await waitFor("document.activeElement.textContent === '日本'", "commit label and return focus");
    await click(form + " input[value=top]");
    assert.equal(await js("document.querySelector('.skill-task-form input[value=top]').checked"), true);
    await click(form + " .ui-segment:first-child input");
    assert.equal(await js("document.querySelector('.skill-task-form input[type=radio]:checked').value"), "");
    await js("document.querySelectorAll('.skill-task-form textarea')[1].focus()");
    await win.webContents.insertText("B，A B");
    await waitFor("document.querySelector('.skill-task-text-meta button')", "duplicate count");
    await click(".skill-task-text-meta button");
    assert.equal(await js("document.querySelectorAll('.skill-task-form textarea')[1].value"), "B\nA");
    const advanced = ".skill-task-advanced";
    assert.equal(await js("document.querySelector('.skill-task-advanced').open"), false);
    await click(advanced + " summary");
    await click(advanced + " textarea");
    await win.webContents.insertText("ABC\nDE");
    await click(advanced + " summary");
    await click(".skill-task-start button");
    await waitFor("document.querySelector('.skill-task-advanced[open] .ui-field-error')", "invalid hidden input revealed on submit");
    assert.equal(await js("document.querySelector('.skill-task-advanced textarea').value"), "ABC\nDE");
    assert.equal((await state()).calls.filter(call => call.operation === "sessions.send").length, 0);
    await noOverflow();
  });
  await step("Task validation stays on the field and does not interrupt edits or reopen settings until submit", async () => {
    const fields = [
      { id: "site", label: "站点", type: "choice", required: true, help: "选择站点",
        options: Array.from({ length: 10 }, (_, index) => ({ value: String(index), label: String(index) })) },
      { id: "ids", label: "编号", type: "text", required: true, multiple: true, split: "tokens", min_items: 2, max_items: 2, pattern: "^A[0-9]$" },
      { id: "page", label: "页码", type: "number", required: true, integer: true, min: 1, advanced: true },
    ];
    await open(1, "zh", "tasks", () => js(`["runs","form","full-access"].forEach(what => localStorage.removeItem((${storageKey})(what)));
      behavior.skillTask.extraFields(${JSON.stringify(fields)})`));
    const submit = () => click(".skill-task-start button");
    const expanded = () => js("document.querySelector('.skill-task-advanced').open");
    const batch = "document.querySelectorAll('.skill-task-form textarea')[1]";
    const invalid = () => js(batch + ".getAttribute('aria-invalid')");
    const fill = async text => {
      await js(batch + ".select()");
      await win.webContents.insertText(text);
      await waitFor(batch + ".value === " + JSON.stringify(text), "batch updated");
    };
    await waitFor("document.querySelector('.skill-task-advanced[open]')", "required advanced input is visible");
    await submit();
    await click(".skill-task-form .ui-select-button");
    await waitFor("document.activeElement.role === 'combobox'", "search focused after validation");
    assert.deepEqual(await js(`(() => {
      const trigger = document.querySelector('.skill-task-form .ui-select-button');
      const search = document.activeElement;
      return [trigger.getAttribute("aria-invalid"), trigger.getAttribute("aria-describedby").includes("-error"),
        search.getAttribute("aria-invalid"), search.getAttribute("aria-describedby")];
    })()`), ["true", true, null, null]);
    await click(".skill-task-search [role=option]:last-child");
    await click(".skill-task-advanced summary");
    await fill("A");
    assert.equal(await expanded(), false, "clearing a regular field error must respect manual collapse");
    assert.equal(await invalid(), null, "an unfinished value is not a submit error");
    assert.match(await js(batch + ".parentElement.textContent"), /格式有误 1 项/);
    await submit();
    assert.equal(await expanded(), true, "another submit reveals the unresolved advanced error");
    assert.equal(await invalid(), "true");
    assert.match(await js(batch + ".parentElement.textContent"), /格式不对/);
    await fill("A1");
    assert.equal(await invalid(), null, "give the user time to enter the next value");
    await submit();
    assert.match(await js(batch + ".parentElement.textContent"), /去重后至少需要 2 项/);
    await fill("A1 A2 A3");
    assert.equal(await invalid(), "true");
    assert.match(await js(batch + ".parentElement.textContent"), /去重后最多允许 2 项/);
    await fill("A1 A2");
    assert.equal(await invalid(), null);
    assert.equal((await state()).calls.filter(call => call.operation === "sessions.send").length, 0);
  });
};
