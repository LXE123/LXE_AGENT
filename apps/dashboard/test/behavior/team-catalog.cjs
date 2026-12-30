const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, load, waitFor, click, focus, settle }) => {
  await load("?app=1&workspaces=1&contracts=1&section=sessions&language=zh&theme=dark&teamCatalog=1");
  async function screenshot(name) {
    const dir = process.env.LXE_TEAM_CATALOG_SCREENSHOTS;
    if (!dir) return;
    await settle();
    require("node:fs").mkdirSync(dir, { recursive: true });
    // An offscreen resize can leave Chromium between compositor surfaces for a frame.
    const frame = await win.webContents.capturePage().catch(async error => {
      if (error.message !== "UnknownVizError") throw error;
      await settle();
      return win.webContents.capturePage();
    });
    require("node:fs").writeFileSync(require("node:path").join(dir, name + ".png"), frame.toPNG());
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
        const items = Array.from({ length: 24 }, (_, i) => ({
          id: "skill-" + i, name: "Report " + i, version: catalog.version, displayName: [
            "FBA 库容报告", "亚马逊查询与修改送到日期", "FBA 发货记录", "西班牙 349 卖家费用发票", "FBA 运费分摊",
          ][i] || "备货清单 " + i,
          description: i % 2 ? "查询亚马逊 FBA 货件的物流进度和预计送达时间，按需扫描全部店铺，标注需要调整的批次。" :
            "按店铺汇总每个站点的 FBA 标准尺寸商品库容，生成报告并导出 Excel。",
          icon: i < 5 ? "truck" : "boxes", iconColor: i < 5 ? "green" : "gold", tags,
          updatedAt: "2026-12-16T10:00:00Z", departments: i === 1 ? [dep, other] : [dep],
          departmentGroup: { openId: i < 5 ? dep.openId : other.openId, count: i < 5 ? 5 : 19 },
          size: 1024, downloadUsers: 24-i,
        }));
        if (epoch >= 3) {
          const examples = [
            ["店雷达 · 1688 商品热销榜单", "handshake", "cyan", ["1688", "选品", "热销榜"], "查询 1688 商品周榜和月榜，按关键词、价格和销售量筛选。可切换批发榜、代发榜，查看商品价格和销售趋势。"],
            ["店雷达 · 1688 商品搜索", "handshake", "cyan", ["1688", "商品搜索"], "按关键词搜索中国 1688 的批发商品，查看起批量、阶梯报价、发货地及供应商资质。"],
            ["SIF · 文本商标检测", "list-checks", "purple", ["商标检测", "合规"], "检测商品标题或文案中的商标文字，按国家和匹配方式筛查，查看风险等级、匹配证据及权利人。"],
            ["Pango · 商品详情与畅销榜", "shopping-cart", "cyan", ["Amazon", "选品", "畅销榜"], "通过站点和 ASIN 查询亚马逊商品详情、价格走势、变体和评论摘要，按类目浏览畅销商品。"],
            ["商品场景图", "palette", "blue", ["生图", "商品摄影"], "上传商品照片，选择场景、光线和画幅，生成保留商品细节的场景图。"],
            ["FBA · 库存周报", "spreadsheet", "green", ["FBA", "Excel", "库存"], "按店铺和站点汇总库存，导出包含 SKU、可售件数和在途数量的周报。"],
            ["跨区域商品采购与库存补货建议清单及异常分析", "boxes", "gold", ["跨区域商品采购与库存补货建议", "Excel", "成本", "采购", "补货"]],
            ["备货清单", "truck", "orange", []],
          ];
          const installed = { "skill-2": "1.0.0", "skill-3": catalog.version };
          const departments = ["采购部", "运营部", "设计部", "物流部", "法务部"].map((name, i) => ({
            openId: "od-catalog-" + i, name: "LXR_" + name,
          }));
          const assignments = [[0, 1], [0], [4, 1, 3], [1], [2, 1], [3], [0, 3, 4], []];
          const members = examples.map(([displayName, icon, iconColor, tags, description], i) => ({
            ...items[i], name: i ? "example-" + i : "1688-bestsellers", departmentGroup: undefined,
            departments: assignments[i].map(index => departments[index]), downloadUsers: 0, displayName, icon, iconColor, tags,
            description: description || items[i].description, hasInputForm: i !== 1 && i !== 7,
            updatedAt: new Date(Date.now() - (7 + i) * 86400000).toISOString(),
          })).filter(item => query.section === "all" || (installed[item.id] && (query.section === "installed" || installed[item.id] !== item.version)));
          const inDepartment = item => !query.department || item.departments.some(d => d.openId === query.department);
          const matches = members.filter(item => query.tags.every(tag => item.tags.some(t => t.toLowerCase() === tag.toLowerCase()))
            && (!query.q || item.displayName.includes(query.q)));
          const cards = matches.filter(inDepartment);
          const navigation = !query.department && !query.tags.length && !query.q && query.section === "all" ? {
            departments: departments.map(d => ({ ...d, count: matches.filter(item => item.departments.includes(d)).length })),
            counts: { all: examples.length, installed: 2, updates: 1 },
          } : undefined;
          return { items: cards, installed, page: 1, total: cards.length, navigation,
            tags: [...new Set(members.filter(inDepartment).flatMap(item => item.tags.map(tag => tag.toLowerCase())))], departments: departments.map(d => ({
              ...d, count: matches.filter(item => item.departments.includes(d)).length,
            })).filter(d => d.count || d.openId === query.department) };
        }
        return { items, installed: { "skill-0": "1.0.0" }, page: 1, total: 24, tags,
          departments: [{ ...dep, count: 5 }, { ...other, count: 20 }] };
      },
      async teamCatalogDetail(epoch, id, version) {
        catalog.details.push(version);
        if (version === "1.0.1") throw Error("Team catalog HTTP 409");
        if (epoch >= 3) return { id, version, files: ["SKILL.md", "agents/lxe.yaml", "agents/lxe-attachments.yaml", "scripts/detect_replenishment_country.py", "scripts/report.py", "scripts/runtime.pack.xz"].map(file => "six-country-replenishment/" + file),
          readme: "## 使用方法\\n\\n选择榜单类型，输入商品关键词。可选填价格区间和最低销量，进一步缩小范围。\\n\\n## 查询结果\\n\\n按销量列出商品名称、链接、价格和起批量。",
          history: [{ version, publishedAt: "2026-12-16T10:00:00Z", downloads: 0 }] };
        return { id, version, files: ["SKILL.md", "scripts/report.py"], readme: "## 使用方法\\n\\n选择要查询的站点和店铺，按周查看库容利用率。",
          history: [{ version, publishedAt: "2026-12-16T10:00:00Z", downloads: 5, releaseNotes: "新增多站点统计。" }] };
      },
      async teamCatalogFile(epoch, id, version, path) {
        if (path.endsWith(".xz")) return { kind: "binary", path, size: 384 };
        const content = path.endsWith(".py") ? [
          "import json", "import sys", "from contextlib import closing", "", "from openpyxl import load_workbook", "",
          "# 从工作表标题识别站点", "SITE_TITLES = {", '    "thailand": ("泰国", "泰国备货清单", "泰国亚马逊备货清单"),',
          '    "vietnam": ("越南", "越南备货清单", "越南亚马逊备货清单"),',
          '    "indonesia": ("印尼", "印度尼西亚", "印尼备货清单", "印度尼西亚备货清单", "印尼亚马逊备货清单", "印度尼西亚亚马逊备货清单"),',
          '    "malaysia": ("马来", "马来西亚", "马来西亚备货清单"),', '    "philippines": ("菲律宾", "菲律宾备货清单"),',
          '    "brazil": ("巴西", "巴西备货清单"),', "}", "", "",
          "def detect_country(path: str) -> str | None:", "    with closing(load_workbook(path, read_only=True)) as book:",
          "        for country, titles in SITE_TITLES.items():", "            if any(title in book.sheetnames for title in titles):",
          "                return country", "    return None", "", "", 'if __name__ == "__main__":',
          '    print(json.dumps({"country": detect_country(sys.argv[1])}))',
        ].join("\\n") : "name: report\\nversion: 1\\ntags: [sales, export]";
        return { kind: "text", path, size: content.length, content };
      },
      async teamCatalogAction(epoch, action) {
        catalog.actions.push(action);
        if (action.action === "archive") throw Error("Team catalog ZIP extension required");
        return new Promise((_, reject) => { catalog.failInstall = () => reject(Error("Team catalog HTTP 502")); });
      },
    });
  })()`);
  await step("desktop directory shows two columns, department navigation and searchable tags", async () => {
    win.setSize(1440, 900);
    assert.equal(await js("!!document.querySelector('.team-native')"), false);
    await click(".tab-team-skills");
    await ready();
    await waitFor("getComputedStyle(document.querySelector('.team-results')).gridTemplateColumns.split(' ').length === 2", "two columns");
    await screenshot("grid");
    assert.equal(await js("document.querySelector('.team-destinations button[title]').textContent"), "物流部5");
    assert.equal(await js("document.querySelector('.team-footer .team-badges button').textContent"), "备货计划部");
    await click(".team-footer .team-badges button");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).query.department"), "od-plan");
    assert.equal(await js("!!document.querySelector('.team-group h2')"), false);
    await click(".team-destinations button[title]");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).query.department"), "od-sales");
    await click(".team-suggestion button");
    await ready();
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
  await step("compact navigation can switch to local results without a department filter", async () => {
    win.setSize(680, 760);
    await waitFor("document.querySelector('.team-compact-trigger').offsetWidth > 0", "compact picker");
    assert.equal(await js("document.querySelector('.team-sidebar').offsetWidth"), 0);
    assert.equal(await js("document.querySelectorAll('.team-mobile-nav a').length"), 3);
    await screenshot("compact");
    await click(".team-compact-trigger");
    await click(".team-department-menu .team-destinations button:nth-child(2)");
    await ready();
    assert.deepEqual(await js("catalog.lists.at(-1).query"), {
      section: "installed", department: null, q: "", page: 1, tags: [], sort: "smart", refresh: false,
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
    await click(".team-views button:last-child");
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
    assert.equal(await js("document.querySelector('.team-results').dataset.grid"), "false");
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
    assert.equal(await js("document.querySelector('.team-results').dataset.grid"), "true");
  });
  await step("partner cards show release metadata and filter by local status or card tags", async () => {
    win.setSize(1140, 860);
    await js("document.documentElement.dataset.theme='light'");
    const before = await js("catalog.details.length");
    await js("window.lxe.desktop.notifyCatalog({ epoch: 3, mode: 'account', partner: true })");
    await waitFor("catalog.lists.at(-1).epoch === 3", "partner directory");
    await ready();
    assert.equal(await js("!!document.querySelector('.team-native a, .team-native option[value=downloads], .team-group h2')"), false);
    assert.equal(await js("document.querySelector('.team-meta span').textContent"), "v1.0.2");
    assert.equal(await js("document.querySelector('.team-meta time').textContent"), "7 天前更新");
    assert.equal(await js("document.querySelector('.team-about .team-input-form').getAttribute('aria-label')"), "支持可视化表单");
    assert.equal(await js("!!document.querySelector('.team-results li:nth-child(2) .team-input-form')"), false);
    assert.equal(await js("document.querySelector('.team-results').textContent.includes('人下载')"), false);
    assert.equal(await js("catalog.details.length"), before);
    assert.deepEqual(await js("[...document.querySelectorAll('.team-sidebar .team-destination')].map(el => el.textContent)"),
      ["全部技能8", "已安装2", "可更新1", "采购部3", "运营部4", "设计部1", "物流部3", "法务部2"]);
    assert.equal(await js("document.querySelector('.team-sidebar .team-section-toggle').getAttribute('aria-expanded')"), "true");
    const badges = () => js("[...document.querySelectorAll('.team-results li')].map(row => [...row.querySelectorAll('.team-dept-badge')].map(b => b.textContent))");
    assert.deepEqual(await badges(), [["采购部", "运营部"], ["采购部"], ["多部门"], ["运营部"], ["设计部", "运营部"], ["物流部"], ["多部门"], []]);
    await screenshot("partner-grid");
    await click(".team-card-tags .team-tag");
    await ready();
    assert.deepEqual(await js("catalog.lists.at(-1).query.tags"), ["1688"]);
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 2);
    assert.equal(await js("document.querySelector('.team-suggestion button').getAttribute('aria-pressed')"), "true");
    await click(".team-card-tags .team-tag");
    await ready();
    assert.deepEqual(await js("catalog.lists.at(-1).query.tags"), []);
    await click(".team-sidebar .team-destinations button:nth-child(2)");
    await ready();
    assert.equal(await js("document.querySelector('.team-topbar h1').textContent"), "技能库");
    assert.equal(await js("document.querySelector('.team-sidebar [aria-pressed=true]').textContent"), "已安装2");
    assert.deepEqual(await js("catalog.lists.at(-1).query.tags"), []);
    await click(".team-sidebar .team-destinations button:nth-child(3)");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).query.section"), "updates");
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 1);
    win.setSize(446, 760);
    await waitFor("document.querySelector('.team-compact-trigger').offsetWidth > 0", "compact partner navigation");
    assert.equal(await js("document.querySelector('.team-compact-trigger small').textContent"), "可更新");
    await click(".team-compact-trigger");
    await waitFor("document.querySelector('.team-department-menu:popover-open')", "compact navigation open");
    await screenshot("partner-compact-menu");
    await click(".team-department-menu .team-destinations button[title=LXR_设计部]");
    await ready();
    assert.equal(await js("document.querySelector('.team-about').textContent"), "商品场景图");
    assert.equal(await js("catalog.lists.at(-1).query.section"), "all");
    assert.equal(await js("document.querySelector('.team-compact-trigger small').textContent"), "设计部");
    assert.equal(await js("document.querySelector('.team-scroll').scrollWidth <= document.querySelector('.team-scroll').clientWidth"), true);
    await screenshot("partner-compact");
    await click(".team-compact-trigger");
    await click(".team-department-menu .team-destinations button:first-child");
    await ready();
    win.setSize(1440, 900);
    await js("document.documentElement.dataset.theme='dark'");
    await waitFor("document.querySelector('.team-sidebar').offsetWidth > 0", "desktop navigation");
    await click(".team-views button:last-child");
    assert.equal(await js("document.querySelector('.team-results').dataset.grid"), "false");
    await screenshot("partner-list");
    await click(".team-views button:first-child");
    assert.equal(await js("catalog.details.length"), before);
    await screenshot("partner-dark");
  });
  await step("partner navigation keeps only destination tags, ignoring case and retaining the search", async () => {
    const choose = async selector => { await click(selector); await ready(); };
    const tags = () => js("catalog.lists.at(-1).query.tags");
    const all = ".team-sidebar .team-destinations button:first-child";
    const installed = ".team-sidebar .team-destinations button:nth-child(2)";
    const updates = ".team-sidebar .team-destinations button:nth-child(3)";
    const cardTag = label => ".team-card-tags .team-tag[title='" + label + "']";
    await choose(cardTag("1688"));
    await choose(cardTag("选品"));
    await choose(".team-sidebar button[title=LXR_采购部]");
    assert.deepEqual(await tags(), ["1688", "选品"]);
    await choose(installed);
    assert.deepEqual(await tags(), ["选品"]);
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 1);
    await choose(updates);
    assert.deepEqual(await tags(), []);
    await choose(all);
    await choose(cardTag("1688"));
    await choose(".team-sidebar button[title=LXR_设计部]");
    assert.deepEqual(await tags(), []);
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 1);
    await choose(all);
    await choose(cardTag("Amazon"));
    await choose(".team-sidebar button[title=LXR_运营部]");
    assert.deepEqual(await tags(), ["Amazon"]);
    assert.equal(await js("document.querySelector('.team-suggestion[data-selected=true] button[title=amazon]').getAttribute('aria-pressed')"), "true");
    await focus(input);
    await win.webContents.insertText("Pango");
    await waitFor("catalog.lists.at(-1).query.q === 'Pango'", "search applied");
    await choose(installed);
    assert.deepEqual(await tags(), ["Amazon"]);
    assert.equal(await js("catalog.lists.at(-1).query.q"), "Pango");
    await choose(cardTag("Amazon"));
    await focus(input);
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await waitFor("!catalog.lists.at(-1).query.q", "search cleared");
    await choose(all);
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 8);
  });
  await step("partner navigation shares the collapsible library tree and switches between departments and local sections", async () => {
    await click(".team-results li:nth-child(7) .team-dept-badge");
    await waitFor("document.querySelector('.team-department-menu:popover-open')", "all applicable departments");
    await click(".team-department-menu button:nth-child(1)");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).query.department"), "od-catalog-0");
    await click(".team-card-tags .team-dept-badge[title=LXR_运营部]");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).query.department"), "od-catalog-1");
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 4);
    assert.deepEqual(await js("[...document.querySelectorAll('.team-results li')].map(row => [...row.querySelectorAll('.team-dept-badge')].map(b => b.textContent))"),
      [["采购部"], ["多部门"], [], ["设计部"]]);
    await screenshot("partner-filtered");
    await click(".team-section-toggle");
    assert.equal(await js("document.querySelector('.team-section-toggle small').textContent"), "运营部");
    assert.equal(await js("document.querySelector('.team-sidebar .team-destinations').offsetHeight"), 0);
    await screenshot("partner-collapsed");
    await click(".team-section-toggle");
    await click(".team-card-tags .team-tag");
    await ready();
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 1);
    assert.equal(await js("document.querySelector('.team-sidebar .team-destination[aria-pressed=true]').textContent"), "运营部4");
    await click(".team-sidebar .team-destinations button:nth-child(2)");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).query.department"), null);
    assert.equal(await js("document.querySelector('.team-sidebar .team-destination[aria-pressed=true]').textContent"), "已安装2");
    await click(".team-sidebar .team-destinations button:first-child");
    await ready();
    await click(".team-results li:nth-child(2) .team-dept-badge");
    await ready();
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 3);
    await click(".team-about");
    await waitFor("document.querySelector('.team-properties button[title=LXR_运营部]')", "detail shows departments");
    await click(".team-properties button[title=LXR_运营部]");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).query.department"), "od-catalog-1");
    await click(".team-sidebar .team-destinations button:first-child");
    await ready();
    assert.equal(await js("document.querySelectorAll('.team-about').length"), 8);
  });
  await step("partner catalog offers preview and install without web management, download counts or archives", async () => {
    await click(".team-about .team-input-form");
    await waitFor("document.querySelector('.team-package .team-tree')", "partner file list");
    assert.equal(await js("document.querySelector('.team-detail-actions button:enabled').textContent"), "安装");
    assert.equal(await js("!!document.querySelector('.team-detail h1 .team-input-form')"), true);
    assert.equal(await js("document.querySelector('.team-properties .team-badges').textContent"), "1688选品热销榜");
    assert.equal(await js("document.querySelector('.team-sidebar .team-destinations')"), null);
    await screenshot("partner-detail");
    assert.equal(await js("!!document.querySelector('.team-download, .team-version-download, .team-detail .team-share')"), false);
    assert.equal(await js("/版本记录|下载人数|分享/.test(document.querySelector('.team-detail').textContent)"), false);
    await click(".team-package .team-tree button[title$='SKILL.md']");
    await waitFor("document.querySelector('dialog[open] .team-readme')", "partner readme preview");
  });
  await step("skill files share code colours, line numbers, wrapping and plain-text fallbacks", async () => {
    await js("document.documentElement.dataset.theme='light'");
    await click("dialog .team-tree button[title$='.py']");
    await waitFor("document.querySelector('.team-code .language-python .hljs-keyword')", "Python highlighting");
    assert.equal(await js("document.querySelector('.team-code .code-line').dataset.line"), "1");
    assert.equal(await js("document.querySelector('.team-code .code-line').textContent"), "import json");
    assert.equal(await js("getComputedStyle(document.querySelector('.team-code .hljs-keyword')).color !== getComputedStyle(document.querySelector('.team-code pre')).color"), true);
    assert.equal(await js("(() => { const v = document.querySelector('.team-code'); return v.clientHeight > v.parentElement.clientHeight * 0.85 && getComputedStyle(v.querySelector('pre')).maxHeight === 'none'; })()"), true);
    assert.equal(await js("getComputedStyle(document.querySelector('.team-code .hljs-title')).color !== getComputedStyle(document.querySelector('.team-code .hljs-keyword')).color"), true);
    await screenshot("partner-python");
    await click(".team-files .team-file-tools [aria-pressed]");
    await waitFor("document.querySelector('.team-code').dataset.wrap === 'true'", "wrapping on");
    assert.equal(await js("document.querySelector('.team-code').scrollWidth <= document.querySelector('.team-code').clientWidth"), true);
    await screenshot("partner-python-wrap");
    await js("document.documentElement.dataset.theme='dark'");
    await screenshot("partner-code-dark");
    win.setSize(536, 760);
    await waitFor("window.innerWidth < 640 && document.querySelector('.team-file-pane').clientWidth > 380", "narrow file viewer");
    assert.equal(await js("['.team-files', '.team-files .team-tree', '.team-code'].every(s => { const el = document.querySelector(s); return el.scrollWidth <= el.clientWidth; })"), true);
    assert.equal(await js("(() => { const p = document.querySelector('.team-file-pane .mono'); return p.title === p.textContent && p.title.endsWith('.py') && p.clientHeight < 28; })()"), true);
    await screenshot("partner-code-compact");
    win.setSize(1440, 900);
    await waitFor("window.innerWidth > 1200", "wide file viewer");
    await click("dialog .team-tree button[title$='agents/lxe.yaml']");
    await waitFor("document.querySelector('.team-code .language-yaml .hljs-attr')", "YAML highlighting");
    await click("dialog .team-tree button[title$='.xz']");
    await waitFor("!document.querySelector('.team-code') && document.querySelector('.team-file-pane p')", "binary placeholder");
    await click("dialog .team-tree button[title$='SKILL.md']");
    await waitFor("document.querySelector('dialog[open] .team-readme')", "rendered markdown");
    await click(".team-files .team-file-tools button");
    await waitFor("document.querySelector('.team-code .language-markdown .hljs-section')", "Markdown source");
  });
  await step("expired or unresolved sessions never fall back to the web guest", async () => {
    await js("window.lxe.desktop.notifyCatalog({ epoch: 4, mode: 'expired' })");
    await waitFor("!document.querySelector('.team-native, dialog[open]')", "previous content removed");
    await js("window.lxe.desktop.notifyCatalog({ epoch: 5, mode: 'unavailable' })");
    await waitFor("document.body.innerText.includes('暂时无法确认所属组织')", "unresolved route shows a retry prompt");
    assert.equal(await js("!!document.querySelector('.team-native, .team-skills-page, webview')"), false);
    await js("window.lxe.desktop.teamCatalogSession = async () => ({ epoch: 6, mode: 'account', partner: true }); void 0");
    await js("[...document.querySelectorAll('button')].find(b => b.textContent === '重试').click()");
    await ready();
    assert.equal(await js("catalog.lists.at(-1).epoch"), 6);
  });
};
