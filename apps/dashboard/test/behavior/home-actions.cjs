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
  await waitFor("document.querySelector('.reference-editor [data-skill-reference]')?.textContent === '/amazon-fba-capacity-report'", "reordered skill reference");
  assert.equal(await js("document.activeElement.matches('.reference-editor')"), true, "the draft is ready to type");
  assert.equal(await js("document.querySelector('.reference-editor').textContent"), "/amazon-fba-capacity-report ");
  assert.equal(await js("document.querySelector('.composer-candidates')"), null);
  await noSend();
  await home();
  await click(".home-shortcuts > :nth-child(3) .home-favorite");
  await waitFor("document.querySelector('.reference-editor')?.textContent.includes('本周的发货记录')", "template draft");
  await noSend();

  await home();
  await click(".home-manage");
  await click("dialog footer button");
  await waitFor("document.querySelectorAll('.home-favorite').length === 1", "automatic task defaults");
  await noSend();
};
