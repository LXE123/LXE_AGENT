const assert = require("node:assert/strict");

module.exports = async ({ load, js, state, click, waitFor, capture, settle }) => {
  const home = async () => {
    await load("?app=1&workspaces=1&contracts=1&workbench-fixture=1&section=workbench&platform=darwin&language=zh");
    await waitFor("!!document.querySelector('.home-shortcuts .home-favorite')", "home ready");
    assert.equal(await js("!!document.querySelector('.workbench-home :is(.reference-editor, textarea, [contenteditable=true])')"), false);
  };
  const primary = "dialog footer button[data-variant=primary]";
  const noSend = async () => assert.equal((await state()).calls.some(c => c.operation === "sessions.send"), false);
  await home();
  const id = await js(`(() => {
    const session = behavior.state().sessions.find(s => !s.blank);
    Object.assign(session, { message_count: 2, last_active_at: Math.floor(Date.now()/1000) });
    behavior.refreshWorkspaces();
    return session.session_id;
  })()`);
  await waitFor("!!document.querySelector('.home-resume')", "resume recent work");
  await click(".home-recent .home-section-header button");
  await waitFor("!!document.querySelector('.app-sidebar .search-box input')", "all history opens the searchable session list");
  await click(".session-search-close");
  await click(".home-resume");
  await waitFor("document.querySelector('.reference-editor')?.dataset.session === " + JSON.stringify(id), "original session");

  await home();
  await click(".home-add");
  await waitFor("!!document.querySelector('dialog input[type=search]')", "add picker");
  assert.equal(await js("document.querySelector('dialog input[type=checkbox]').disabled"), true, "existing favorites stay pinned in Add");
  await click("dialog input[value=skill]");
  await click("dialog input[type=checkbox]");
  await capture("workbench-home-add");
  await click(primary);
  await waitFor("document.querySelectorAll('.home-favorite').length === 2", "add a new favorite");
  await click(".home-manage");
  await click("dialog .home-edit-row:nth-child(2) button:first-of-type");
  await click("dialog input[value=template]");
  await js(`for (const [tag, value] of [["input:not([type=radio])", "周报草稿"], ["textarea", "请根据本周的发货记录整理周报。"]]) {
    const element = document.querySelector("dialog " + tag);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(element, value);
    element.dispatchEvent(new Event("input", {bubbles:true}));
  }`);
  await settle();
  await capture("workbench-home-edit");
  await click("dialog input[value=task]");
  assert.equal(await js("document.querySelectorAll('dialog .home-edit-row').length"), 3, "switching tabs keeps the template");
  await click(primary);
  await home();
  await waitFor("document.querySelector('.home-shortcuts > :nth-child(3) .home-favorite')?.innerText.includes('周报草稿')", "persisted template");
  await click(".home-shortcuts > :first-child .home-favorite");
  await waitFor("document.querySelector('.reference-editor')?.textContent.includes('amazon-fba-capacity-report')", "reordered skill draft");
  await noSend();
  await home();
  await click(".home-shortcuts > :nth-child(3) .home-favorite");
  await waitFor("document.querySelector('.reference-editor')?.textContent.includes('本周的发货记录')", "template draft");
  await noSend();

  await home();
  await click(".home-manage");
  await click("dialog footer button");
  await waitFor("document.querySelectorAll('.home-favorite').length === 1", "automatic task defaults");
  await click(".workbench-index-header nav button:nth-child(2)");
  await js("behavior.setHealth({gateway:'starting'})"); await settle();
  await js(`behavior.skillTask.extraSkills([{name:'stock-plan', description:'备货清单', source:'user', references:[],
    location:'/fixture/stock-plan', tasks:[]}]); behavior.setHealth({gateway:'ready'})`);
  const picks = [
    ["amazon-fba-capacity-report", "FBA 库容报告", "查看仓库剩余容量。"],
    ["stock-plan", "备货清单", "结合可用库容核算本周备货量。"],
    ["stock-order", "采购单", "将确认后的备货计划整理成采购单。"],
  ].map(([name, title, reason], i) => ({ name, title, reason, id: "46970b8d-5689-4781-897c-faf06baccf3" + i,
    department: "亚马逊部", scene: "仓储备货" }));
  await js(`window.lxe.desktop.teamRecommendations = async () => ({status:"ready", departments:[], picks:${JSON.stringify(picks)}}); void 0`);
  await click(".workbench-index-header nav button:first-child");
  await waitFor("document.querySelectorAll('.home-scenes button').length === 1", "grouped scene");
  await click(".home-scenes button");
  assert.equal(await js("document.querySelectorAll('dialog input:checked').length"), 2);
  await capture("workbench-home-scene");
  await click(primary);
  await waitFor("document.querySelector('.reference-editor')?.textContent.includes('仓储备货')", "scene draft");
  const draft = await js("document.querySelector('.reference-editor').textContent");
  assert.ok(draft.includes("amazon-fba-capacity-report") && draft.includes("stock-plan") && !draft.includes("stock-order"), draft);
  await noSend();
};
