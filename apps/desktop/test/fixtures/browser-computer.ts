import { BaseWindow, type BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser } from "../../src/main/manual-tools/browsers";

type Computer = (args: Record<string, unknown>, signal?: AbortSignal) => Promise<any>;

export async function checkComputer(win: BrowserWindow, tab: Browser, find: (label: string) => Promise<string>,
  run: Computer, local: Computer, localField: string) {
  const wc = tab.contents!, js = (script: string) => wc.executeJavaScript(script);
  const host = (script: string) => win.webContents.executeJavaScript(script);
  const wait = async (script: string) => {
    for (let i = 0; i < 100; i++) {
      if (await js(script)) return;
      await delay(20);
    }
    throw new Error("Expected " + script);
  };
  await js(`document.body.innerHTML = '<button id="go" style="position:absolute;left:50px;top:50px;width:100px;height:50px;background:lime">Target</button>'+
    '<input id="edit" placeholder="Draft" value="abc" style="position:absolute;left:20px;top:120px">'+
    '<input id="range" type="range" value="0" style="position:absolute;left:0;top:190px;width:240px;height:20px;margin:0">'+
    '<div id="box" style="overflow:auto;position:absolute;left:25px;top:250px;width:250px;height:150px"><div style="width:1500px;height:1500px">Nested</div></div>'+
    '<input type="password" placeholder="Password" style="position:absolute;left:300px;top:100px;width:140px;height:35px">'+
    '<button style="position:absolute;top:2300px">Bottom</button>';
    window.events = [];
    for(const event of ["click","dblclick","contextmenu","keydown"]) document.addEventListener(event,e=>{
      if (e.isTrusted) events.push([event,e.target.id,e.detail,e.shiftKey,e.key,e.ctrlKey]);
      if(event==="contextmenu")e.preventDefault()
    });
    scrollTo(0,0)`);
  // Only run the active-window scenario on a dedicated interactive desktop.
  const activeTest = process.env.LXE_BROWSER_FOCUS_TEST === "1";
  if (activeTest) {
    win.show();
    win.webContents.focus();
  }
  // Keep the chat mock out of layout so it doesn't shift the browser view.
  await host(`window.draft = document.createElement('input'); draft.style.position="fixed"; document.body.prepend(draft);
    draft.value="abcdef"; draft.focus(); draft.setSelectionRange(2,5); window.blurs=0; draft.onblur=()=>window.blurs++; void 0`);
  let deactivations = 0;
  const onBlur = () => deactivations++;
  win.on("blur", onBlur);
  const selection = "[draft.value,draft.selectionStart,draft.selectionEnd,document.activeElement===draft,blurs]";
  const focused = await host("document.hasFocus()");
  if (activeTest) assert(focused, "Foreground focus test needs an active Dashboard window");
  const checkFocus = async () => {
    const [value, start, end, active, blurs] = await host(selection);
    assert(value === "abcdef", "Draft text changed");
    assert.deepEqual([start, end, active], [2, 5, true]);
    assert(blurs <= deactivations, `Draft blurred ${blurs} time(s), window deactivated ${deactivations} time(s)`);
    if (activeTest) assert.equal(deactivations, 0, "Test window lost foreground focus");
    if (focused && !deactivations) assert(await host("document.hasFocus()"));
  };
  const ref = await find("Target");
  await run({ action: "hover", ref });
  await wait("go.matches(':hover')");
  await run({ action: "right_click", ref });
  await run({ action: "double_click", ref });
  await run({ action: "triple_click", ref });
  await wait("events.filter(e=>e[0]==='click').length===5");
  assert.deepEqual(await js("events.filter(e=>e[0]==='click').map(e=>e[2])"), [1,2,1,2,3]);
  assert.equal(await js("events.filter(e=>e[0]==='dblclick').length"), 2);
  assert.equal(await js("events.filter(e=>e[0]==='contextmenu').length"), 1);

  const edit = await find("Draft");
  await run({ action: "key", ref: edit, text: process.platform === "darwin" ? "cmd+a" : "ctrl+a" });
  await run({ action: "type", text: "上海Hi" });
  assert.equal(await js("edit.value"), "上海Hi");
  await run({ action: "key", text: "Shift+ArrowLeft", repeat: 2 });
  assert.deepEqual(await js("[edit.selectionStart,edit.selectionEnd]"), [2,4]);
  await run({ action: "key", text: "Backspace Ctrl+Enter" });
  await wait("events.some(e=>e[4]==='Enter' && e[5])");
  assert.equal(await js("edit.value"), "上海");
  await assert.rejects(run({ action: "key", text: "Backspace Ctrl+V" }), /shortcuts/);
  assert.equal(await js("edit.value"), "上海");
  await assert.rejects(run({ action: "type", ref: await find("Password"), text: "bad" }), /Unsupported/);
  await js(`window.special = []; document.addEventListener("keydown", e=>{
    if (e.isTrusted) special.push([e.key,e.location,e.ctrlKey,e.metaKey]);
    if (e.key.startsWith("F") || e.key==="Enter" || e.ctrlKey || e.metaKey) e.preventDefault();
  });edit.value="";void 0`);
  const primary = process.platform === "darwin" ? "cmd" : "ctrl";
  await run({ action: "key", ref: edit, text: `F1 F12 KP_Enter ${primary}+b Shift+1 + ? ;` });
  assert.deepEqual(await js("special.map(e=>e[0])"), ["F1", "F12", "Enter", "b", "!", "+", "?", ";"]);
  assert.equal(await js("special[2][1]"), 3);
  assert(await js("special[3][2] || special[3][3]"));
  assert.equal(await js("edit.value"), "!+?;");

  await js("document.body.append(Object.assign(document.createElement('div'),{id:'cover'}));cover.style='position:absolute;inset:0;background:white'");
  await assert.rejects(run({ action: "left_click", ref }), /covered/);
  const blocked = new AbortController();
  const pending = run({ action: "left_click", ref }, blocked.signal);
  setTimeout(() => blocked.abort(), 130);
  await assert.rejects(pending, /abort/i);
  await js(`events.length = 0; setTimeout(()=>{go.style.left="230px";cover.remove()}, 250);void 0`);
  await run({ action: "left_click", ref });
  await wait("events.some(e=>e[0]==='click')");
  assert.deepEqual(await js("events.filter(e=>e[0]==='click').map(e=>e[1])"), ["go"]);
  await js('go.style.left="50px";void 0');
  const shot = await run({ action: "screenshot", scale: 0.5 });
  assert.equal(shot.meta.imageWidth, Math.round(shot.meta.frameWidth / 2));
  const point = (x: number, y: number) => [x * shot.meta.frameWidth / 1024, y * shot.meta.frameHeight / 768];
  const crop = await run({ action: "zoom", region: [...point(65, 60), ...point(75, 68)] });
  const bg = crop.toBitmap();
  assert(bg[1] > 200 && bg[1] > bg[2] + 100 && bg[1] > bg[0] + 100, bg.subarray(0, 3).toString("hex"));
  await assert.rejects(run({ action: "left_click", coordinate: point(325, 112) }), /Unsupported/);
  await run({ action: "left_click", coordinate: point(90, 70), modifiers: "shift" });
  await wait("events.some(e=>e[0]==='click' && e[1]==='go' && e[3])");
  await run({ action: "left_click_drag", start_coordinate: point(8, 200), coordinate: point(214, 200) });
  await wait("Number(range.value)>80");
  // Cancel after native mouseDown and a drag move. MouseUp must be sent
  // exactly once before returning the parked view to the original window.
  const drag = new AbortController(), send = wc.sendInputEvent.bind(wc);
  let mouseUps = 0;
  wc.sendInputEvent = event => {
    send(event);
    if (event.type === "mouseMove" && event.button === "left") drag.abort();
    if (event.type === "mouseUp") mouseUps++;
  };
  try {
    await assert.rejects(run({ action: "left_click_drag", start_coordinate: point(214, 200), coordinate: point(8, 200) }, drag.signal), /abort/i);
  } finally { wc.sendInputEvent = send; }
  assert.equal(mouseUps, 1);
  assert.equal(tab.view?.getVisible(), false);
  assert.equal(wc.getBackgroundThrottling(), false);
  assert.equal(BaseWindow.getAllWindows().length, 1);
  await run({ action: "scroll", coordinate: point(75, 300), scroll_direction: "right", scroll_amount: 2 });
  await wait("box.scrollLeft>0 && scrollY===0");
  await run({ action: "left_click", coordinate: point(90, 70) });
  await run({ action: "scroll_to", ref: await find("Bottom") });
  await wait("scrollY>1000");
  await run({ action: "hover", coordinate: point(150, 90) });
  await run({ action: "wait", duration: 0.02 });
  const abort = new AbortController();
  const waiting = run({ action: "wait", duration: 10 }, abort.signal);
  setTimeout(() => abort.abort(), 30);
  await assert.rejects(waiting, /abort/i);
  await js("scrollTo(0,0)");
  await run({ action: "screenshot" });
  const bounds = tab.view!.getBounds();
  tab.view!.setBounds({ ...bounds, width: bounds.width - 2 });
  await run({ action: "left_click", coordinate: point(90, 70) });
  tab.view!.setBounds({ ...bounds, width: bounds.width - 50 });
  await assert.rejects(run({ action: "left_click", coordinate: point(90, 70) }), /new screenshot/);
  tab.view!.setBounds(bounds);
  await run({ action: "screenshot" });
  wc.setZoomFactor(1.25);
  await assert.rejects(run({ action: "left_click", coordinate: [100, 100] }), /new screenshot/);
  const direct = await run({ action: "zoom", region: [15, 15, 45, 45] });
  assert.equal(direct.meta.imageWidth > 0, true);
  await assert.rejects(run({ action: "left_click", coordinate: [100, 100] }), /new screenshot/);
  const zoomed = await run({ action: "screenshot" });
  await js("events.length=0");
  await run({ action: "left_click", coordinate: [165 * zoomed.meta.frameWidth / 1024, 94 * zoomed.meta.frameHeight / 768] });
  await wait("events.some(e=>e[0]==='click' && e[1]==='go')");
  wc.setZoomFactor(1);
  assert.equal(tab.view?.getVisible(), false);
  assert.equal(BaseWindow.getAllWindows().length, 1);
  await checkFocus();
  const visible = await local({ action: "screenshot" });
  await local({ action: "left_click", coordinate: [visible.meta.frameWidth / 2, visible.meta.frameHeight / 2] });
  await local({ action: "left_click", ref: localField });
  assert.equal((await local({ action: "type", text: "Paris" })).typingNotice, undefined);
  assert.match((await local({ action: "type", text: "!" })).typingNotice.message, /Paris!.*form_input/);
  await local({ action: "key", text: "Backspace", repeat: 2 });
  await checkFocus();
  win.off("blur", onBlur);
  console.log("BROWSER_COMPUTER_OK", { focused, after: await host("document.hasFocus()"), deactivations, blurs: await host("blurs") });
  await host("draft.remove()");
}
