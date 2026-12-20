// Opt-in Electron acceptance with real preload IPC, gateway scheduler, Agent JSON-RPC and SQLite transcript.
import { app, BrowserWindow, ipcMain } from "electron";
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { parseDashboardRpcCall } from "@lxe/desktop-protocol";
import { IPC_CHANNELS } from "../../src/ipc-channels";
const base = `http://127.0.0.1:${process.env.LXE_QUESTION_FIXTURE_PORT ?? 5201}`;
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function request(operation: string, input = {}) {
  const response = await fetch(`${base}/__questions`, { method: "POST", body: JSON.stringify({ operation, input }) });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
app.whenReady().then(async () => {
  let window: BrowserWindow | undefined;
  try {
    let submits = 0;
    ipcMain.handle(IPC_CHANNELS.dashboardCall, async (_event, raw) => {
      const call = parseDashboardRpcCall(raw);
      if (call.operation === "sessions.answer") submits++;
      return request(call.operation, call.input);
    });
    window = new BrowserWindow({ show: false, width: 1050, height: 850,
      webPreferences: { preload: resolve(process.argv[2]!), contextIsolation: true, sandbox: true } });
    window.webContents.on("console-message", event => { if (event.level === "error") console.error(event.message); });
    const js = (source: string) => window!.webContents.executeJavaScript(source);
    const until = async (source: string) => {
      for (let i = 0; i < 120; i++) { if (await js(source)) return; await delay(100); }
      throw new Error(`Timed out: ${source}\n${await js("document.body.innerText")}`);
    };
    const refresh = () => js("questionFixture.refetch().then(()=>true)");
    const setText = async (selector: string, text: string) => {
      await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    };
    const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const page = async (value: string) => until(`document.querySelector('.user-question-progress')?.textContent === ${JSON.stringify(value)}`);
    const next = '.user-question-pagination button:last-child';
    const previous = '.user-question-pagination button:first-child';
    const primary = '.user-question-continue';
    const skip = '.user-question-skip';
    const textarea = '.user-question-card textarea';
    const activeDot = '.session-index-item.active .session-index-icon';
    const screenshot = async (name: string) => {
      await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
      // Theme changes also transition option backgrounds; capture the settled appearance.
      await delay(200);
      writeFileSync(`/tmp/lxe-user-questions-${name}.png`, (await window!.webContents.capturePage()).toPNG());
    };
    const historySelector = (callId: string) => `[data-tool-call-id=${JSON.stringify(callId)}]`;
    const assertCollapsedHistory = async (callId: string) => {
      const selector = historySelector(callId);
      await until(`!!document.querySelector(${JSON.stringify(`${selector} .tool-op-summary`)})`);
      assert.equal(await js(`document.querySelector(${JSON.stringify(`${selector} .tool-op-summary`)}).getAttribute('aria-expanded')`), "false");
      assert.equal(await js(`!!document.querySelector(${JSON.stringify(`${selector} .tool-op-body`)})`), false);
      assert.equal(await js(`document.querySelector(${JSON.stringify(`${selector} .tool-op-summary`)}).textContent`), "调用工具ask_user_question");
    };
    const expandHistory = async (callId: string, resultText?: string) => {
      const selector = historySelector(callId);
      await assertCollapsedHistory(callId);
      await click(`${selector} .tool-op-summary`);
      await until(`!!document.querySelector(${JSON.stringify(`${selector} .tool-op-body`)})`);
      assert.equal(await js(`document.querySelectorAll(${JSON.stringify(`${selector} input, ${selector} textarea, ${selector} form`)}).length`), 0);
      if (resultText) await until(`document.querySelector(${JSON.stringify(`${selector} .tool-result-full`)})?.textContent.includes(${JSON.stringify(resultText)})`);
      return selector;
    };
    const answeredHistory = async (callId: string, answers: string[]) => {
      const selector = historySelector(callId);
      await until(`!!document.querySelector(${JSON.stringify(`${selector} .user-question-summary`)})`);
      assert.deepEqual(await js(`[...document.querySelectorAll(${JSON.stringify(`${selector} dd`)})].map(e=>e.textContent.trim())`), answers);
      assert.equal(await js(`document.querySelectorAll(${JSON.stringify(`${selector} button, ${selector} input, ${selector} textarea, ${selector} form`)}).length`), 0);
      assert.equal(await js(`!!document.querySelector(${JSON.stringify(`${selector} .tool-op-summary`)})`), false);
      await js(`document.querySelector(${JSON.stringify(`${selector} .user-question-summary`)}).scrollIntoView({block:'nearest'})`);
      return selector;
    };
    const assertCompactLayout = async () => {
      const layout = await js(`(() => {
        const card = document.querySelector('.user-question-card').getBoundingClientRect();
        const fields = document.querySelector('.user-question-fields');
        const footer = document.querySelector('.user-question-actions').getBoundingClientRect();
        const header = document.querySelector('.user-question-header').getBoundingClientRect();
        const error = document.querySelector('.user-question-error');
        const errorRect = error?.getBoundingClientRect();
        const fieldsRect = fields.getBoundingClientRect();
        return {
          scrolls: fields.scrollHeight > fields.clientHeight,
          choicesVisible: fields.clientHeight >= 44,
          footerVisible: footer.bottom <= Math.min(card.bottom, innerHeight),
          headerVisible: header.top >= card.top && header.top >= 0,
          cardFits: card.height <= Math.min(innerHeight * .6, 560) + 1,
          noHorizontalOverflow: document.documentElement.scrollWidth <= innerWidth,
          oneQuestion: document.querySelectorAll('.user-question-card fieldset').length === 1,
          // Fractional line heights round to device pixels in Electron.
          errorReadable: !error || (errorRect.top >= fieldsRect.top &&
            Math.min(errorRect.bottom, fieldsRect.bottom) - errorRect.top >= parseFloat(getComputedStyle(error).lineHeight) - 1),
        };
      })()`);
      assert.deepEqual(layout, { scrolls: true, choicesVisible: true, footerVisible: true, headerVisible: true, cardFits: true, noHorizontalOverflow: true, oneQuestion: true, errorReadable: true });
    };
    await request("fixture.restart");
    await window.loadURL(`${base}/test/features/sessions/user-questions-fixture.html`);
    await until("!!document.querySelector('.conversation-compose-box .reference-editor')");
    await js("document.querySelector('.reference-editor').focus()");
    await window.webContents.insertText("保留原来的聊天草稿");
    await until("sessionStorage.getItem('lxe.composer-draft.a')==='保留原来的聊天草稿'");
    await request("fixture.start", { session_id: "a" });
    await request("fixture.start", { session_id: "b" });
    // No event subscription here: production polling must recover both questions.
    await until("questionFixture.pending()?.length===2 && !!document.querySelector('.user-question-card')");
    const waiting = await js("questionFixture.pending().find(q=>q.session_id==='a')");
    const waitingHistory = await expandHistory(waiting.tool_call_id);
    assert.equal(await js(`!!document.querySelector(${JSON.stringify(`${waitingHistory} .tool-result-full`)})`), false);
    assert.equal(await js(`JSON.parse(document.querySelector(${JSON.stringify(`${waitingHistory} .language-json code`)}).textContent).questions.length`), 3);
    await click(`${waitingHistory} .tool-op-summary`);
    await page("1 / 3");
    assert.equal(await js("document.querySelectorAll('.user-question-card fieldset').length"), 1);
    assert.equal(await js("!!document.querySelector('.reference-editor')"), false);
    assert.equal(await js("!!document.querySelector('.permission-picker')"), false, "The question replaces the composer toolbar");
    assert.equal(await js(`document.querySelector(${JSON.stringify(primary)}).disabled`), true);
    assert.equal(await js(`document.querySelector(${JSON.stringify(previous)}).disabled`), true);
    assert.equal(await js("document.querySelectorAll('.user-question-card textarea').length"), 1);
    assert.equal(await js(`document.querySelector(${JSON.stringify('.user-question-card textarea')}).value`), "");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 0);
    assert.equal(await js("document.querySelector('.session-index-item.active .session-index-waiting').textContent"), "等你回答");
    const dotCenter = await js(`(() => { const r = document.querySelector(${JSON.stringify(activeDot)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    window.webContents.sendInputEvent({ type: "mouseMove", ...dotCenter });
    await until("document.querySelector('.ui-tooltip:popover-open')?.textContent === '等你回答'");
    window.webContents.sendInputEvent({ type: "mouseMove", x: 1, y: 1 });
    const dot = await js(`(()=>{const e=document.querySelector(${JSON.stringify(activeDot)}); const s=getComputedStyle(e);return {state:e.dataset.sessionState,label:e.getAttribute('aria-label'),width:s.width,height:s.height,background:s.backgroundColor,border:s.borderColor,opacity:s.opacity,animation:s.animationName};})()`);
    const accent = await js("getComputedStyle(document.querySelector('.session-index-waiting')).color");
    assert.deepEqual(dot, { state: "waiting_input", label: "等你回答", width: "6px", height: "6px", background: accent, border: accent, opacity: "1", animation: "none" });
    const rowHeights = await js("[...document.querySelectorAll('.session-index-open')].map(e=>e.getBoundingClientRect().height)");
    assert.equal(new Set(rowHeights).size, 1, "Long titles must not add a status line");
    await js("questionFixture.setStatus('stopping')");
    await until(`document.querySelector(${JSON.stringify(activeDot)})?.dataset.sessionState==='stopping'`);
    await js("questionFixture.setUnavailable(true)");
    await until(`document.querySelector(${JSON.stringify(activeDot)})?.dataset.sessionState==='unavailable'`);
    await js("questionFixture.setStatus('running');questionFixture.setUnavailable(false)");
    await until(`document.querySelector(${JSON.stringify(activeDot)})?.dataset.sessionState==='waiting_input'`);
    await screenshot("light");
    await js("document.documentElement.dataset.theme='dark'");
    await screenshot("dark");
    await js("document.documentElement.dataset.theme='light'");
    // Pager can preview questions, but edited multi/text drafts still require confirmation.
    await click(next); await page("2 / 3");
    await click(next); await page("3 / 3");
    assert.equal(await js(`document.querySelector(${JSON.stringify(next)}).disabled`), true);
    await setText(textarea, "已经回答最后一题");
    assert.equal(await js(`document.querySelector(${JSON.stringify(primary)}).disabled`), false);
    assert.equal(submits, 0);
    await click(previous); await page("2 / 3");
    await click(previous); await page("1 / 3");
    await click('.user-question-card input[type=radio]'); await page("2 / 3");
    assert.equal(await js("document.activeElement===document.querySelector('.user-question-header h3')"), true, "Page change moves focus to the new question");
    await js("document.querySelectorAll('.user-question-card input[type=checkbox]').forEach(e=>e.click())");
    await page("2 / 3");
    await setText(textarea, "附上来源链接");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 2);
    await click(primary); await page("3 / 3");
    await setText(textarea, "   ");
    assert.equal(await js(`document.querySelector(${JSON.stringify(primary)}).disabled`), true);
    await setText(textarea, "不要修改已经发布的内容");
    const saved = await js("questionFixture.pending().find(q=>q.session_id==='a')");
    await js("questionFixture.select('b')");
    await until("document.querySelector('.user-question-card')?.dataset.requestId!==" + JSON.stringify(saved.request_id));
    await page("1 / 3");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 0);
    await js("questionFixture.select('a')"); await page("3 / 3");
    window.reload(); await until("!!document.querySelector('.user-question-card')"); await page("3 / 3");
    assert.equal(await js(`document.querySelector(${JSON.stringify(textarea)}).value`), "不要修改已经发布的内容");
    await click(previous); await page("2 / 3");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 2);
    assert.equal(await js(`document.querySelector(${JSON.stringify(textarea)}).value`), "附上来源链接");
    await click(previous); await page("1 / 3");
    assert.equal(await js("document.querySelector('.user-question-card input[type=radio]').checked"), true);
    await click('.user-question-card input[type=radio]'); await page("3 / 3");
    await click(previous); await page("2 / 3");
    await click(previous); await page("1 / 3");
    // Returning to a selected radio still allows changing the choice and auto-advances.
    await click('.user-question-option:nth-of-type(2) input'); await page("3 / 3");
    assert.equal(submits, 0, "A valid text draft must not be sent without its confirmation");
    await request("fixture.fail-answer");
    await click(primary);
    await until("document.querySelector('.user-question-error')?.textContent.includes('Fixture transport disconnected before submit')");
    assert.equal(await js(`document.querySelector(${JSON.stringify(primary)}).textContent`), "重试提交");
    assert.equal(await js(`document.querySelector(${JSON.stringify(textarea)}).value`), "不要修改已经发布的内容");
    await request("fixture.delay-answer");
    const before = submits;
    await js("document.querySelector('.user-question-card').requestSubmit();document.querySelector('.user-question-card').requestSubmit()");
    await delay(150); await refresh();
    assert.equal(await js("!!document.querySelector('.user-question-card')"), true, "Card stays until answer acknowledgement");
    assert.equal(await js("document.querySelector('.user-question-card fieldset').disabled"), true);
    assert.equal(await js(`document.querySelector(${JSON.stringify(previous)}).disabled`), true);
    assert.equal(await js(`document.querySelector(${JSON.stringify(skip)}).disabled`), true);
    await until("!!document.querySelector('.conversation-compose-box .reference-editor')");
    assert.equal(submits - before, 1, "Double submission must send one RPC");
    assert.equal(await js("document.querySelector('.conversation-compose-box .reference-editor').textContent"), "保留原来的聊天草稿");
    assert.equal(await js(`sessionStorage.getItem('lxe.question-draft.'+${JSON.stringify(saved.request_id)})`), null);
    assert.equal(await js(`sessionStorage.getItem('lxe.question-page.'+${JSON.stringify(saved.request_id)})`), null);
    const acceptedAnswers = ["店铺 B", "表格摘要附上来源链接", "不要修改已经发布的内容"];
    const acceptedHistory = await answeredHistory(saved.tool_call_id, acceptedAnswers);
    assert.deepEqual(await js(`[...document.querySelectorAll(${JSON.stringify(`${acceptedHistory} dt`)})].map(e=>e.textContent)`),
      ["先处理哪个店铺？", "需要哪些输出？", "还有什么需要注意？"]);
    await screenshot("history-answered-light");
    await js("document.documentElement.dataset.theme='dark'");
    await screenshot("history-answered-dark");
    await js("document.documentElement.dataset.theme='light'");
    window.setSize(760, 600);
    await screenshot("history-answered-narrow");
    assert.equal(await js(`document.querySelector(${JSON.stringify(`${acceptedHistory} .user-question-summary`)}).getBoundingClientRect().right <= innerWidth`), true);
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    window.setSize(1050, 850);
    window.reload();
    await answeredHistory(saved.tool_call_id, acceptedAnswers);
    await until(`document.querySelector(${JSON.stringify(activeDot)})?.dataset.sessionState==='running'`);
    await click('.conversation-send-button');
    await until("document.querySelector('.conversation-compose-box .reference-editor').textContent===''");
    console.log("PASS: single/multi/text pagination, edit/back, page persistence, missed events, IPC retry/ack, draft restoration, read-only history, blue sidebar dot and priority");

    await js("questionFixture.select('b')"); await page("1 / 3");
    const oldB = await js("questionFixture.pending().find(q=>q.session_id==='b')");
    const legacy = [{ id: "one", selected: ["店铺 B"] }, { id: "many", selected: ["表格"] }, { id: "text", selected: [], custom: "旧格式草稿" }];
    await js(`sessionStorage.setItem('lxe.question-draft.'+${JSON.stringify(oldB.request_id)},${JSON.stringify(JSON.stringify(legacy))});sessionStorage.removeItem('lxe.question-page.'+${JSON.stringify(oldB.request_id)});questionFixture.select('a')`);
    await until("!document.querySelector('.user-question-card')");
    await js("questionFixture.select('b')"); await page("1 / 3");
    assert.equal(await js("document.querySelector('.user-question-option:nth-of-type(2) input').checked"), true, "Old array drafts are preserved");
    // Page indices from storage cannot render an invalid question.
    for (const [stored, expected] of [["99", "3 / 3"], ["-1", "1 / 3"], ["invalid", "1 / 3"]]) {
      await js(`sessionStorage.setItem('lxe.question-page.'+${JSON.stringify(oldB.request_id)},${JSON.stringify(stored)});questionFixture.select('a')`);
      await until("!document.querySelector('.user-question-card')");
      await js("questionFixture.select('b')"); await page(expected!);
    }
    await setText(textarea, "先处理新店铺");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 0, "Single custom text clears the radio selection");
    await click('.user-question-card input[type=radio]'); await page("2 / 3");
    await click(previous); await page("1 / 3");
    assert.equal(await js(`document.querySelector(${JSON.stringify(textarea)}).value`), "", "Selecting a radio clears custom text");
    // Native keyboard selection remains operable even though inputs are visually replaced.
    await js("document.querySelector('.user-question-option:nth-of-type(2) input').focus()");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
    await page("2 / 3");
    await click(skip); await page("3 / 3");
    await click(previous); await page("2 / 3");
    assert.equal(await js("document.querySelector('.user-question-card fieldset [role=status]')?.textContent"), "已跳过");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 0);
    await click('.user-question-card input[type=checkbox]');
    assert.equal(await js("!!document.querySelector('.user-question-card fieldset [role=status]')"), false);
    await click('.user-question-stop');
    await refresh(); await until("!document.querySelector('.user-question-card')");
    const cancelledHistory = await expandHistory(oldB.tool_call_id, "User question cancelled before an answer was accepted");
    assert.equal(await js(`document.querySelector(${JSON.stringify(`${cancelledHistory} .tool-op-summary`)}).dataset.toolStatus`), "error");
    await screenshot("history-cancelled");
    await click(`${cancelledHistory} .tool-op-summary`);
    const assertHiddenStop = async () => {
      await until(`questionFixture.turns()?.some(t=>t.turn_id===${JSON.stringify(oldB.turn_id)} && t.status==="cancelled")`);
      assert.equal(await js(`questionFixture.items().filter(i=>i.turn_id===${JSON.stringify(oldB.turn_id)} && i.kind==="user").length`), 1);
      assert.equal(await js("document.body.innerText.includes('The user interrupted the previous turn') || document.body.innerText.includes('<turn_aborted>')"), false);
      assert.equal(await js("document.querySelectorAll('[data-row-kind=message]').length"), 1, "Only the original user bubble is shown");
      assert.equal(await js("document.body.innerText.includes('已停止')"), true);
    };
    await assertHiddenStop();
    // A second stop cannot append context for an already settled turn.
    await request("sessions.stop", { session_id: "b", turn_id: oldB.turn_id });
    await refresh(); await assertHiddenStop();
    await screenshot("stop-hidden-light");
    await js("questionFixture.select('a')");
    await until("document.body.innerText.includes('当前会话：A')");
    await js("questionFixture.select('b')"); await assertHiddenStop();
    await window.loadURL(`${base}/test/features/sessions/user-questions-fixture.html`);
    await until("!!window.questionFixture");
    await js("questionFixture.select('b')"); await assertHiddenStop();
    await js("document.documentElement.dataset.theme='dark'");
    await screenshot("stop-hidden-dark");
    await js("document.documentElement.dataset.theme='light'");
    const answer = { session_id: "b", request_id: oldB.request_id, answers: legacy };
    await assert.rejects(request("sessions.answer", answer), /no longer pending/);
    await request("fixture.start", { session_id: "b" });
    await refresh(); await page("1 / 3");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 0);
    const beforeRestart = await js("questionFixture.pending().find(q=>q.session_id==='b')");
    await request("fixture.restart");
    await assert.rejects(request("sessions.answer", { ...answer, request_id: beforeRestart.request_id }), /no longer pending/);
    await refresh(); await until("!document.querySelector('.user-question-card')");
    await until(`questionFixture.turns()?.some(t=>t.turn_id===${JSON.stringify(beforeRestart.turn_id)})`);
    assert.equal(await js("questionFixture.items().some(i=>i.kind==='user' && i.text.includes('<turn_aborted>'))"), false);
    console.log("PASS: legacy drafts, page bounds, exclusive single/custom answers, keyboard selection, cancellation and restart invalidation");

    // A failed automatic single-choice submission retains its choice for retry and visual inspection.
    await js("questionFixture.select('c')");
    await request("fixture.start", { session_id: "c", variant: "single" });
    await refresh(); await page("1 / 1");
    const single = await js("questionFixture.pending().find(q=>q.session_id==='c')");
    assert.equal(await js(`document.querySelector(${JSON.stringify(previous)}).disabled && document.querySelector(${JSON.stringify(next)}).disabled`), true);
    const beforeSingle = submits;
    await request("fixture.fail-answer");
    await click('.user-question-card input[type=radio]');
    await until("document.querySelector('.user-question-error')?.textContent.includes('Fixture transport disconnected before submit')");
    await page("1 / 1");
    assert.equal(submits, beforeSingle + 1, "A single choice submits immediately without confirmation");
    window.setSize(1280, 1000);
    await screenshot("overflow-desktop");
    await assertCompactLayout();
    window.setSize(760, 600);
    await screenshot("narrow-light");
    await assertCompactLayout();
    await js("document.documentElement.dataset.theme='dark'");
    await screenshot("narrow-dark");
    const darkContrast = await js(`(() => {
      const row = document.querySelector('.user-question-option[data-selected=true]');
      const ctx = document.createElement('canvas').getContext('2d');
      function paint(color) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
      }
      function luminance() {
        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).map(byte => {
          const v = byte / 255;
          return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
        });
        return r * .2126 + g * .7152 + b * .0722;
      }
      // The selected fill is translucent. Measure it over the same surfaces as Chromium.
      const ancestors = [];
      for (let node = row; node; node = node.parentElement) ancestors.unshift(node);
      paint("white");
      for (const node of ancestors) paint(getComputedStyle(node).backgroundColor);
      const bg = luminance();
      paint(getComputedStyle(row.querySelector('small')).color);
      const fg = luminance();
      return (Math.max(bg, fg) + .05) / (Math.min(bg, fg) + .05);
    })()`);
    assert.ok(darkContrast >= 4.5, `Selected option description must remain readable in dark mode: ${darkContrast}`);
    await assertCompactLayout();
    assert.equal(await js(`(() => {
      const fields = document.querySelector('.user-question-fields');
      fields.scrollTop = fields.scrollHeight;
      const last = [...fields.querySelectorAll('.user-question-option')].at(-1).getBoundingClientRect();
      return last.bottom <= fields.getBoundingClientRect().bottom + 1;
    })()`), true, "All four choices remain reachable inside the compact card");
    // Native textarea Enter must add a line, not submit the task.
    const longAnswer = "自己的计划\n" + ("保留全部细节，逐项检查并说明每个选择。".repeat(12) + "\n").repeat(8) + "ANSWER_END";
    await setText(textarea, longAnswer);
    await js("document.querySelector('.user-question-card textarea').focus()");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    window.webContents.sendInputEvent({ type: "char", keyCode: "\r" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    await delay(100);
    assert.equal(submits, beforeSingle + 1);
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 0);
    await click(primary);
    await until("!document.querySelector('.user-question-card')");
    const longHistory = await answeredHistory(single.tool_call_id, [longAnswer]);
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    await screenshot("history-long-dark");
    await js("document.documentElement.dataset.theme='light'");
    await screenshot("history-long-light");
    await js(`document.querySelector(${JSON.stringify(`${longHistory} dd`)}).scrollIntoView({block:'end'})`);
    await screenshot("history-long-result");
    console.log("PASS: automatic single-choice submit, failure retention, free text confirmation, textarea Enter, long content scrolling, narrow light/dark layout");
    await request("fixture.start", { session_id: "c", variant: "single" });
    await refresh(); await page("1 / 1");
    const raced = await js("questionFixture.pending().find(q=>q.session_id==='c')");
    await request("fixture.delay-answer");
    const beforeRace = submits;
    await js("document.querySelector('.user-question-card input[type=radio]').click();document.querySelector('.user-question-stop').click()");
    await refresh(); await until("!document.querySelector('.user-question-card')");
    assert.equal(submits - beforeRace, 1);
    await until(`questionFixture.items()?.some(i=>i.kind==="tool" && i.call_id===${JSON.stringify(raced.tool_call_id)} && !!(i.tool.result_block || i.tool.error_block))`);
    assert.equal(await js(`questionFixture.items().filter(i=>i.kind==="tool" && i.call_id===${JSON.stringify(raced.tool_call_id)}).length`), 1);
    assert.equal(await js(`questionFixture.pending().some(q=>q.request_id===${JSON.stringify(raced.request_id)})`), false);
    // Three single choices submit on the last click, including the latest changed selection.
    window.setSize(1050, 850);
    await js("questionFixture.select('a')");
    await request("fixture.start", { session_id: "a", variant: "all-single" });
    await refresh(); await page("1 / 3");
    const singles = await js("questionFixture.pending().find(q=>q.session_id==='a')");
    const beforeSingles = submits;
    await click('.user-question-option:nth-of-type(2) input'); await page("2 / 3");
    await click(previous); await page("1 / 3");
    await click('.user-question-option:first-of-type input'); await page("2 / 3");
    await click('.user-question-option:nth-of-type(2) input'); await page("3 / 3");
    assert.equal(submits, beforeSingles);
    await request("fixture.delay-answer");
    await js("const option=document.querySelector('.user-question-option:nth-of-type(2) input');option.click();option.click()");
    await delay(150); await refresh();
    assert.equal(await js("!!document.querySelector('.user-question-card')"), true);
    assert.equal(submits, beforeSingles + 1);
    await until("!document.querySelector('.user-question-card')");
    await answeredHistory(singles.tool_call_id, ["店铺 A", "店铺 B", "店铺 B"]);
    console.log("PASS: single choices confirm immediately, returning to edit preserves the newest choice, final double click submits once and waits for acknowledgement");

    // Explicit skips survive session changes and reload; the question and options stay editable.
    await js("questionFixture.select('b')");
    await request("fixture.start", { session_id: "b" });
    await refresh(); await page("1 / 3");
    const skipped = await js("questionFixture.pending().find(q=>q.session_id==='b')");
    const beforeSkips = submits;
    await click(skip); await page("2 / 3");
    await js("document.querySelectorAll('.user-question-card input[type=checkbox]').forEach(e=>e.click())");
    await setText(textarea, "这份草稿会被跳过清除");
    await click(skip); await page("3 / 3");
    assert.equal(submits, beforeSkips);
    await js("questionFixture.select('a')"); await until("!document.querySelector('.user-question-card')");
    await js("questionFixture.select('b')"); await page("3 / 3");
    window.reload(); await until("!!document.querySelector('.conversation-compose-box .reference-editor')");
    await js("questionFixture.select('b')"); await page("3 / 3");
    await click(previous); await page("2 / 3");
    assert.equal(await js("document.querySelector('.user-question-card fieldset [role=status]')?.textContent"), "已跳过");
    assert.equal(await js("document.querySelectorAll('.user-question-card input:checked').length"), 0);
    assert.equal(await js("document.querySelectorAll('.user-question-card textarea').length"), 1);
    assert.equal(await js(`document.querySelector(${JSON.stringify('.user-question-card textarea')}).value`), "");
    assert.equal(await js("document.querySelectorAll('.user-question-card input[type=checkbox]').length"), 2);
    await screenshot("skipped-light");
    await js("document.documentElement.dataset.theme='dark'"); await screenshot("skipped-dark");
    await js("document.documentElement.dataset.theme='light'");
    await click('.user-question-card input[type=checkbox]');
    assert.equal(await js("!!document.querySelector('.user-question-card fieldset [role=status]')"), false);
    await click(skip); await page("3 / 3");
    await setText(textarea, "未确认的文字不能被单选自动提交");
    await click(previous); await page("2 / 3");
    await click(previous); await page("1 / 3");
    assert.equal(await js("document.querySelectorAll('.user-question-card input[type=radio]').length"), 2);
    await click('.user-question-option:nth-of-type(2) input'); await page("3 / 3");
    assert.equal(submits, beforeSkips);
    await click(skip);
    await until("!document.querySelector('.user-question-card')");
    await answeredHistory(skipped.tool_call_id, ["店铺 B", "已跳过", "已跳过"]);
    assert.equal(submits, beforeSkips + 1);

    // Skipping the last page first wraps to the missed first question; all-skipped is a normal result.
    await request("fixture.start", { session_id: "b" }); await refresh(); await page("1 / 3");
    const allSkipped = await js("questionFixture.pending().find(q=>q.session_id==='b')");
    const beforeAllSkipped = submits;
    await click(next); await page("2 / 3");
    await click(next); await page("3 / 3");
    await click(skip); await page("1 / 3");
    await click(skip); await page("2 / 3");
    await request("fixture.fail-answer");
    await click(skip);
    await until("document.querySelector('.user-question-error')?.textContent.includes('Fixture transport disconnected before submit')");
    assert.equal(await js(`document.querySelector(${JSON.stringify(primary)}).textContent`), "重试提交");
    assert.equal(await js(`document.querySelector(${JSON.stringify(primary)}).disabled`), false);
    assert.equal(submits, beforeAllSkipped + 1);
    await click(primary); await until("!document.querySelector('.user-question-card')");
    await answeredHistory(allSkipped.tool_call_id, ["已跳过", "已跳过", "已跳过"]);
    assert.equal(submits, beforeAllSkipped + 2);
    console.log("PASS: skip single/multi/text, clear only drafted answers, restore skips across session switch/reload, revise skipped choices, wrap missed questions, all-skipped result and failed-submit retry");
    console.log("PASS: simultaneous submit/stop settles the owned call and leaves one completed history operation");

    // Reference layout: four choices plus one inline custom field, with no ordinary composer.
    window.setSize(1050, 850);
    await js("questionFixture.select('c')");
    await request("fixture.start", { session_id: "c", variant: "four" });
    await refresh(); await page("1 / 1");
    assert.equal(await js("document.querySelectorAll('.user-question-option').length"), 4);
    assert.equal(await js("document.querySelectorAll('.user-question-card textarea').length"), 1);
    assert.equal(await js("!!document.querySelector('.conversation-compose-box .reference-editor')"), false);
    assert.equal(await js("!!document.querySelector('.user-question-custom-toggle')"), false);
    assert.equal(await js("document.querySelector('.user-question-custom-heading').textContent"), "其他回答5");
    await screenshot("four-options-light");
    await js("document.documentElement.dataset.theme='dark'");
    await screenshot("four-options-dark");
    await js("document.documentElement.dataset.theme='light'");
    const initialHeight = await js(`document.querySelector(${JSON.stringify(textarea)}).getBoundingClientRect().height`);
    assert.ok(initialHeight < 60, "Custom answer starts at one line");
    const beforeTyping = submits;
    await setText(textarea, "第一行");
    await js(`document.querySelector(${JSON.stringify(textarea)}).focus()`);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    window.webContents.sendInputEvent({ type: "char", keyCode: "\r" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    await until(`document.querySelector(${JSON.stringify(textarea)}).value.includes(${JSON.stringify("\n")})`);
    assert.equal(submits, beforeTyping, "Enter inserts a newline without submitting");
    await setText(textarea, "长回答\n".repeat(20));
    await until(`document.querySelector(${JSON.stringify(textarea)}).scrollHeight > 120`);
    assert.equal(await js(`document.querySelector(${JSON.stringify(textarea)}).getBoundingClientRect().height`), 120);
    await setText(textarea, "");
    await until(`document.querySelector(${JSON.stringify(textarea)}).getBoundingClientRect().height === ${initialHeight}`);
    window.setSize(760, 600);
    await screenshot("four-options-narrow");
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.equal(await js("document.querySelector('.user-question-actions').getBoundingClientRect().bottom <= innerHeight"), true);
    await click('.user-question-stop'); await refresh(); await until("!document.querySelector('.user-question-card')");
    console.log("PASS: four-option light/dark/narrow layout, always-visible custom field, hidden composer, Enter newline and textarea autosizing");
    window.destroy(); app.exit(0);
  } catch (error) { console.error(error); window?.destroy(); app.exit(1); }
});
