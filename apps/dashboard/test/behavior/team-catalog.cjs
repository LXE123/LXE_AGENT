const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, load, waitFor, click, focus, settle }) => {
  await load("?app=1&workspaces=1&contracts=1&section=sessions&language=zh&theme=dark&teamCatalog=1");
  async function screenshot(name) {
    const dir = process.env.LXE_TEAM_CATALOG_SCREENSHOTS;
    if (!dir) return;
    await settle();
    await js("Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))).then(() => true)");
    require("node:fs").mkdirSync(dir, { recursive: true });
    require("node:fs").writeFileSync(require("node:path").join(dir, name + ".png"), (await win.webContents.capturePage()).toPNG());
  }
  const input = ".team-search input";
  const ready = () => waitFor("document.querySelector('.team-native:not([hidden]) .team-about:enabled')", "catalog loaded");
  await js(`(() => {
    window.catalog = { lists: [], details: [], actions: [], version: "1.0.1" };
    Object.assign(window.lxe.desktop, {
      async teamCatalogList(epoch, query) {
        catalog.lists.push({ epoch, query });
        const dep = { openId: "od-sales", name: "LXR_物流部" };
        const other = { openId: "od-plan", name: "LXR_备货计划部" };
        const tags = ["Amazon", "FBA", "Excel", "对账", "报表", "库存", "亚马逊", "装箱"];
        const root = { id: "root", name: "LinkFox", rootId: "root", parentId: null, count: 24, note: "", position: 0 };
        const platform = { ...root, id: "amazon", name: "亚马逊", parentId: "root", note: "查询店铺数据前，请先授权店铺。" };
        const group = { ...root, id: "fba", name: "仓储与物流", parentId: "amazon" };
        const zones = [root, platform, group];
        const items = Array.from({ length: 24 }, (_, i) => ({
          id: "skill-" + i, name: "Report " + i, version: catalog.version, displayName: [
            "FBA 库容报告", "亚马逊查询与修改送到日期", "FBA 发货记录", "西班牙 349 卖家费用发票", "FBA 运费分摊",
          ][i] || "备货清单 " + i,
          description: i % 2 ? "查询亚马逊 FBA 货件的物流进度和预计送达时间，按需扫描全部店铺，标注需要调整的批次。" :
            "按店铺汇总每个站点的 FBA 标准尺寸商品库容，生成报告并导出 Excel。",
          icon: i < 5 ? "truck" : "boxes", iconColor: i < 5 ? "green" : "gold", tags,
          updatedAt: "2026-12-16T10:00:00Z", departments: i === 1 ? Array.from({ length: 23 }, (_, j) => ({ openId: String(j), name: "运营部" + j })) : [dep],
          departmentGroup: { openId: i < 5 ? dep.openId : other.openId, count: i < 5 ? 5 : 19 },
          zones: [{ path: zones, usage: i === 1 ? "示例数据源 · 费用按站点和单次查询数量计算，具体以实际扣费为准" : "示例数据源 · 0 算力/次", sourceVersion: "2.0" }],
          size: 1024, downloadUsers: 24-i,
        }));
        return { items, zones, installed: { "skill-0": "1.0.0" }, page: 1, total: 24, tags,
          departments: [{ ...dep, count: 5 }, { ...other, count: 20 }] };
      },
      async teamCatalogDetail(epoch, id, version) {
        catalog.details.push(version);
        if (version === "1.0.1") throw Error("Team catalog HTTP 409");
        return { id, version, files: ["SKILL.md", "scripts/report.py"], readme: "## 使用方法\\n\\n选择要查询的站点和店铺，按周查看库容利用率。",
          history: [{ version, publishedAt: "2026-12-16T10:00:00Z", downloads: 5, releaseNotes: "新增多站点统计。" }] };
      },
      async teamCatalogAction(epoch, action) {
        catalog.actions.push(action);
        if (action.action === "archive") throw Error("Team catalog ZIP extension required");
        return new Promise((_, reject) => { catalog.failInstall = () => reject(Error("Team catalog HTTP 502")); });
      },
    });
  })()`);
  await step("desktop directory combines collections, business group, department and searchable tags", async () => {
    win.setSize(1440, 900);
    assert.equal(await js("!!document.querySelector('.team-native')"), false);
    await click(".tab-team-skills");
    await ready();
    await click(".team-destination[title=LinkFox]");
    await ready();
    await click(".team-destination[title=亚马逊]");
    await ready();
    assert.equal(await js("getComputedStyle(document.querySelector('.team-results')).gridTemplateColumns.split(' ').length"), 2);
    const tile = await js(`(() => {
      const style = getComputedStyle(document.querySelector(".team-results li"));
      return [style.borderTopWidth, style.borderLeftWidth, style.borderRightWidth, style.borderBottomWidth, style.backgroundColor];
    })()`);
    assert.deepEqual(tile, ["0px", "0px", "0px", "1px", "rgba(0, 0, 0, 0)"]);
    await screenshot("directory");
    assert.ok(await js(`[...document.querySelectorAll('.team-results .team-controls button')].every(button =>
      button.getBoundingClientRect().right < document.querySelector('.runtime-status-trigger').getBoundingClientRect().left)`));

    assert.equal(await js("document.querySelector('.team-results li').offsetHeight === document.querySelector('.team-results li:nth-child(2)').offsetHeight"), true);
    await click(".team-results li:nth-child(2) .team-about");
    await waitFor("document.querySelector('.team-detail .team-department-details')", "direct detail");
    assert.equal(await js("document.querySelector('.team-department-details').open"), false);
    assert.equal(await js("document.querySelector('.team-detail').textContent.includes('以实际扣费为准')"), true);
    assert.equal(await js("!!document.querySelector('dialog[open]')"), false);
    await click(".team-back");
    await ready();
    assert.equal(await js("document.querySelector('.team-destination[title=亚马逊]').getAttribute('aria-pressed')"), "true");
    await js("catalog.details.length = 0");
    async function select(scope, value) {
      await js(`(() => { const el = document.querySelector(".team-" + ${JSON.stringify(scope)} + "-select select");
        el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      await ready();
    }
    await select("group", "fba");
    await select("department", "od-plan");
    assert.equal(await js("catalog.lists.at(-1).query.zone"), "fba");
    assert.equal(await js("catalog.lists.at(-1).query.department"), "od-plan");
    assert.equal(await js("!!document.querySelector('.team-group h2')"), false);
    await select("department", "od-sales");
    await click(".team-more button");
    await waitFor("document.querySelector('.team-tag-menu:popover-open')", "tags visible");
    await click(".team-tag-menu button");
    await ready();
    await js("document.querySelector('.team-tag-menu').hidePopover()");
    await settle();
    await click(".team-more button");
    await waitFor("document.querySelector('.team-tag-menu:popover-open')", "tag menu visible");
    await waitFor("document.activeElement.matches('.team-tag-menu input')", "search focused");
    await win.webContents.insertText("装箱");
    await settle();
    assert.equal(await js("document.querySelectorAll('.team-tag-menu button').length"), 1);
    await click(".team-tag-menu button");
    await ready();
    assert.deepEqual(await js("catalog.lists.at(-1).query.tags"), ["Amazon", "装箱"]);
    await js("document.querySelector('.team-tag-menu').hidePopover()");
    await settle();
    await click(".team-section-toggle");
    assert.equal(await js("document.querySelector('.team-section-toggle').getAttribute('aria-expanded')"), "false");
    await click(".team-section-toggle");
  });
  await step("compact navigation can switch to local results and preserve the department", async () => {
    win.setSize(680, 760);
    await waitFor("document.querySelector('.team-compact-trigger').offsetWidth > 0", "compact picker");
    assert.equal(await js("document.querySelector('.team-sidebar').offsetWidth"), 0);
    assert.equal(await js("document.querySelectorAll('.team-mobile-nav a').length"), 3);
    assert.equal(await js("getComputedStyle(document.querySelector('.team-results')).gridTemplateColumns.split(' ').length"), 1);
    await screenshot("compact");
    await click(".team-compact-trigger");
    await click(".team-department-menu .team-destinations button:nth-child(2)");
    await ready();
    assert.deepEqual(await js("catalog.lists.at(-1).query"), {
      section: "installed", zone: undefined, department: "od-sales", q: "", page: 1, tags: ["Amazon", "装箱"], sort: "smart", refresh: false,
    });
    assert.equal(await js("!!document.querySelector('.team-group h2')"), false);
    assert.equal(await js("document.querySelector('.team-scroll').scrollWidth === document.querySelector('.team-scroll').clientWidth"), true);
    win.setSize(1300, 800);
    await settle();
  });
  await step("original library navigation keeps its own scroll and opens the web tools separately", async () => {
    const links = await js(`[...document.querySelectorAll('.team-sidebar a, .team-upload')].map(a =>
      [a.href, a.target, a.rel])`);
    const root = "https://qcnd7w5806gy.feishuapp.com/app/app_17gftabyhpd";
    assert.deepEqual(links, [
      root + "/contributions/mine", root + "/upload-guide",
      "https://qcnd7w5806gy.feishu.cn/wiki/RenVwermEijBFrkQJljcoLyIn0g", root + "/contributions/new",
    ].map(url => [url, "_blank", "noopener noreferrer"]));
    const headerTop = () => js("document.querySelector('.team-topbar').getBoundingClientRect().top");
    const top = await headerTop();
    assert.equal(await js("document.querySelector('.team-brand').offsetHeight === document.querySelector('.team-header').offsetHeight"), true);
    await js("document.querySelector('.team-scroll').scrollTop = 320");
    await settle();
    assert.equal(await headerTop(), top);
    await click(".team-brand .ui-button");
    await waitFor("document.querySelector('.team-scroll').scrollTop === 0", "brand scrolls back to top");
  });
  await step("team catalog keeps filters, view and scroll between visits", async () => {
    await focus(input);
    await win.webContents.insertText("Report");
    await waitFor("catalog.lists.at(-1).query.q === 'Report'", "search applied");
    await ready();
    await js("document.querySelector('.team-scroll').scrollTop = 150");
    const before = await js("[catalog.lists.length, document.querySelector('.team-scroll').scrollTop]");
    assert.ok(before[1] > 0);
    await click(".tab-sessions");
    await click(".tab-team-skills");
    await ready();
    assert.deepEqual(await js("[catalog.lists.length, document.querySelector('.team-scroll').scrollTop]"), before);
    assert.equal(await js("document.querySelector('.team-filters input').value"), "Report");
    assert.equal(await js("document.querySelector('.team-department-select select').value"), "od-sales");
  });
  await step("version conflict refreshes list before fetching and confirming the new release", async () => {
    await click(".team-controls button:last-child");
    await waitFor("document.querySelector('dialog[open]')?.textContent.includes('重试')", "retry offered");
    await js("catalog.version = '1.0.2'; [...document.querySelectorAll('dialog button')].find(b => b.textContent === '重试').click()");
    await waitFor("document.querySelector('dialog footer button:last-child:enabled')", "new release ready");
    assert.deepEqual(await js("catalog.details"), ["1.0.1", "1.0.2"]);
    assert.equal(await js("catalog.lists.at(-1).query.refresh"), true);
    assert.equal(await js("catalog.actions.length"), 0);
    await click("dialog footer button:last-child");
    assert.equal(await js("catalog.actions[0].version"), "1.0.2");
    await click(".tab-sessions");
    await js("catalog.failInstall()");
    await settle();
    await click(".tab-team-skills");
    await waitFor("document.querySelector('.team-native').textContent.includes('暂时无法响应')", "background error retained");
  });
  await step("inline detail opens file previews and returns to the same list position", async () => {
    await js("document.querySelector('.team-scroll').scrollTop = 150");
    const y = await js("document.querySelector('.team-scroll').scrollTop");
    await js("document.querySelector('.team-about').click()");
    await settle();
    await waitFor("document.querySelector('.team-package .team-tree button')", "file tree ready");
    assert.equal(await js("document.querySelector('.team-sidebar .team-destinations')"), null);
    assert.equal(await js("document.querySelector('.team-header .team-back').textContent"), "返回技能库");
    assert.equal(await js("document.querySelector('.team-package-summary').textContent"), "2 个文件 · 1 KB");
    assert.equal(await js("document.querySelector('.team-release-info span').textContent"), "下载 5 次");
    await screenshot("detail");
    assert.equal(await js("document.querySelector('.team-properties button[data-variant=danger-soft]').textContent"), "从本机卸载");
    await click(".team-package > .team-tree > li > button");
    await waitFor("document.querySelector('dialog[open] .team-readme')", "readme in file preview");
    await click("dialog[open] .ui-dialog-actions button");
    await waitFor("!document.querySelector('dialog[open]')", "file preview dismissed");
    win.setSize(610, 760);
    await waitFor("document.querySelector('.team-package-toggle').offsetHeight > 0", "narrow detail");
    assert.equal(await js("document.querySelector('.team-package .team-tree').offsetHeight"), 0);
    await click(".team-package-toggle .ui-button");
    await waitFor("document.querySelector('.team-package .team-tree').offsetHeight > 0", "package is expanded");
    await js("document.querySelector('.team-scroll:not([hidden])').scrollTop = 10000");
    await settle();
    assert.equal(await js(`(() => {
      const actions = [...document.querySelectorAll('.team-detail-actions button')];
      return actions.length === 4 && actions.every(action => {
        const rect = action.getBoundingClientRect();
        const atCenter = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.bottom <= innerHeight && rect.top > innerHeight - 160 && action.contains(atCenter);
      });
    })()`), true);
    await screenshot("compact-detail");
    win.setSize(1300, 800);
    await waitFor("document.querySelector('.team-package-toggle').offsetHeight === 0", "wide detail");
    await click(".team-back");
    await ready();
    assert.equal(await js("document.querySelector('.team-scroll').scrollTop"), y);
    assert.equal(await js("document.activeElement.matches('.team-about')"), true);
  });
  await step("invalid ZIP destination is explained on the detail page", async () => {
    await click(".team-about");
    await waitFor("document.querySelector('.team-download:enabled')", "archive available");
    await click(".team-download");
    assert.equal(await js("catalog.actions.at(-1).action"), "archive");
    await waitFor("document.querySelector('.team-detail').parentElement.textContent.includes('.zip')", "localized extension error");
    await click(".team-back");
  });
  await step("account change removes hidden content and defers the new session until visible", async () => {
    await click(".tab-sessions");
    const count = await js("catalog.lists.length");
    await js("window.lxe.desktop.notifyCatalog({ epoch: 2, mode: 'account' })");
    await settle();
    assert.equal(await js("!!document.querySelector('.team-native')"), false);
    assert.equal(await js("catalog.lists.length"), count);
    await click(".tab-team-skills");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).epoch"), 2);
    assert.equal(await js("document.querySelector('.team-filters input').value"), "");
    assert.equal(await js("document.querySelector('.team-department-select select').value"), "");
  });
};
