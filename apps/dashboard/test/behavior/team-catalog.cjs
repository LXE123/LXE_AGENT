const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, load, waitFor, click, focus, settle }) => {
  await load("?app=1&workspaces=1&contracts=1&section=sessions&language=zh&teamCatalog=1");
  const input = ".team-filters input";
  const ready = () => waitFor("document.querySelector('.team-native:not([hidden]) .team-about:enabled')", "catalog loaded");
  await js(`(() => {
    window.catalog = { lists: [], details: [], actions: [], version: "1.0.1" };
    Object.assign(window.lxe.desktop, {
      async teamCatalogList(epoch, query) {
        catalog.lists.push({ epoch, query });
        const items = Array.from({ length: 24 }, (_, i) => ({
          id: "skill-" + i, name: "Report " + i, version: catalog.version, description: "Reports",
          icon: "layers", iconColor: "neutral", tags: [], departments: [], size: 100, downloadUsers: 0,
        }));
        return { items, installed: { "skill-0": "1.0.0" }, page: 1, total: 24, tags: [],
          departments: [{ openId: "od-sales", name: "Sales", count: 42 }] };
      },
      async teamCatalogDetail(epoch, id, version) {
        catalog.details.push(version);
        if (version === "1.0.1") throw Error("Team catalog HTTP 409");
        return { id, version, files: [], readme: "", history: [] };
      },
      async teamCatalogAction(epoch, action) {
        catalog.actions.push(action);
        if (action.action === "archive") throw Error("Team catalog ZIP extension required");
        return new Promise((_, reject) => { catalog.failInstall = () => reject(Error("Team catalog HTTP 502")); });
      },
    });
  })()`);
  await step("team catalog is lazy and keeps filters, view and scroll between visits", async () => {
    assert.equal(await js("!!document.querySelector('.team-native')"), false);
    await click(".tab-team-skills");
    await ready();
    assert.equal(await js("document.querySelector('.team-filters option[value=od-sales]').textContent"), "Sales (42)");
    await click(".team-directory [role=tab]:nth-child(2)");
    await ready();
    assert.equal(await js("document.querySelector('.team-filters option[value=od-sales]').textContent"), "Sales");
    await click(".team-views button:last-child");
    await focus(input);
    await win.webContents.insertText("Report");
    await waitFor("catalog.lists.at(-1).query.q === 'Report'", "search applied");
    await ready();
    await js("document.querySelector('.team-native').scrollTop = 150");
    const before = await js("[catalog.lists.length, document.querySelector('.team-native').scrollTop]");
    assert.ok(before[1] > 0);
    await click(".tab-sessions");
    await click(".tab-team-skills");
    await ready();
    assert.deepEqual(await js("[catalog.lists.length, document.querySelector('.team-native').scrollTop]"), before);
    assert.equal(await js("document.querySelector('.team-filters input').value"), "Report");
    assert.equal(await js("document.querySelector('.team-results').dataset.grid"), "true");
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
  await step("invalid ZIP destination is explained in the detail dialog", async () => {
    await click(".team-about");
    await waitFor("document.querySelector('dialog[open] .ui-dialog-footer-start button:enabled')", "archive available");
    await click("dialog[open] .ui-dialog-footer-start button");
    assert.equal(await js("catalog.actions.at(-1).action"), "archive");
    await waitFor("document.querySelector('dialog[open]').textContent.includes('.zip')", "localized extension error");
    await click("dialog[open] .ui-dialog-actions button:last-child");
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
    assert.equal(await js("document.querySelector('.team-results').dataset.grid"), "false");
  });
};
