const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, load, waitFor, click, state }) => {
  const scope = ".fba-logistics";
  const access = `${scope} input[role=switch]`;
  const permission = "dialog:modal.permission-confirm-dialog";
  const dialog = "dialog:modal.fba-logistics-date-dialog";
  const sent = async () => (await state()).calls.filter(call => call.operation === "sessions.send").map(call => call.input);
  const permissionBeforeSend = async ({ session_id, text }) => {
    const calls = (await state()).calls;
    const index = calls.findIndex(call => call.operation === "sessions.send" && call.input.text === text);
    return calls.slice(0, index).findLast(call =>
      call.operation === "sessions.permission.set" && call.input.session_id === session_id)?.input.permission_mode;
  };
  const press = async (label, selector = scope) => {
    const target = `[...document.querySelectorAll(${JSON.stringify(selector + " button")})].find(button => button.textContent.trim() === ${JSON.stringify(label)})`;
    await waitFor(`Boolean(${target} && !${target}.disabled)`, label);
    await js(`${target}.click()`);
  };
  const pickStore = `(() => {
    const select = document.querySelector('#fba-logistics-store');
    select.value = 'us-shop';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`;

  await step("the FBA task uses the responsive workbench layout and confirms Full access only once", async () => {
    await load("?app=1&workspaces=1&contracts=1&fba-logistics-fixture=1&section=workbench&platform=darwin&language=zh");
    const taskName = "[...document.querySelectorAll('.workbench-tool-name')].find(name => name.textContent === 'FBA 物流与改期')";
    await waitFor(`Boolean(${taskName})`, "FBA task in the workbench directory");
    await js(`${taskName}.closest('button').click()`);
    await waitFor(`Boolean(document.querySelector('${access}'))`, "FBA task opened");
    assert.equal(await js(`document.querySelector('${access}').checked`), true);
    const setup = "document.querySelector('.fba-logistics-setup').getBoundingClientRect()";
    const results = "document.querySelector('.fba-logistics-results').getBoundingClientRect()";
    assert.ok(await js(`${setup}.right < ${results}.left`), "settings and results form two columns");
    win.setSize(710, 820);
    await waitFor(`${setup}.bottom <= ${results}.top`, "narrow window stacks the columns");
    win.setSize(1200, 900);
    await press("读取紫鸟店铺");
    await waitFor(`Boolean(document.querySelector('${permission}'))`, "first Full access confirmation");
    assert.equal((await sent()).length, 0);
    await press("取消", permission);
    assert.equal((await sent()).length, 0);
    await press("读取紫鸟店铺");
    await press("确认并开始", permission);
    await waitFor("document.querySelectorAll('#fba-logistics-store option').length === 2", "only the US store is offered");
    await js(pickStore);
    await press("开始巡检");
    await waitFor("document.querySelector('.fba-logistics-progress')?.textContent.includes('货代匹配中')", "scan results begin to appear");
    assert.equal(await js(`Boolean(document.querySelector('${permission}'))`), false);
    const [lookup, scan] = await sent();
    assert.notEqual(lookup.session_id, scan.session_id);
    assert.equal(await permissionBeforeSend(lookup), "danger-full-access");
    assert.equal(await permissionBeforeSend(scan), "danger-full-access");
  });

  await step("resumes at reduced permission, then submits exactly the chosen shipment and delivery date", async () => {
    await press("停止");
    await click(access);
    await press("继续巡检");
    const shipment = 'input[aria-label="选择货件 FBA123456789"]';
    await waitFor(`document.querySelector(${JSON.stringify(shipment)})?.disabled === false`, "completed review enables the eligible shipment");
    const resumed = (await sent()).at(-1);
    assert.equal(await permissionBeforeSend(resumed), "workspace-write");
    assert.equal(await js("document.querySelector('input[aria-label=\"选择货件 FBA123456792\"]').disabled"), true);
    await click(access);
    await click(shipment);
    await press("修改日期");
    const before = (await sent()).length;
    await click(`${dialog} button[aria-label="下个月"]`);
    const enabledWeek = `[...document.querySelectorAll('${dialog} tbody tr')].find(row => row.querySelectorAll('input:not([disabled])').length === 7)`;
    const date = await js(`${enabledWeek}.querySelectorAll('input')[2].value`);
    await click(`${dialog} [data-date="${date}"] input`);
    assert.equal(await js(`document.querySelectorAll('${dialog} [data-in-week=true]').length`), 7);
    assert.equal((await sent()).length, before);
    await press("开始修改", dialog);
    await waitFor(`!document.querySelector('${dialog}')`, "the date action was queued");
    const requests = await sent();
    assert.equal(requests.length, before + 1);
    const submitted = requests.at(-1);
    assert.equal(submitted.session_id, resumed.session_id);
    assert.equal(await permissionBeforeSend(submitted), "danger-full-access");
    assert.match(submitted.text, /"shipment_ids":\["FBA123456789"\]/);
    assert.ok(submitted.text.includes(`"target_date":"${date}"`));
    assert.match(submitted.text, /已点击「开始修改」，授权在 Amazon 实际修改指定货件/);
  });
};
