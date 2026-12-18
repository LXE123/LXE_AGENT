import type { BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser } from "../../src/main/manual-tools/browsers";

export async function checkBrowserOverlays(win: BrowserWindow, tab: Browser, click: () => Promise<unknown>) {
  const wc = tab.contents!, view = tab.view!;
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const wait = async (condition: () => unknown, name: string) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (await condition()) return;
      await delay(15);
    }
    throw new Error("Timed out waiting for " + name + ", mode=" + tab.display);
  };
  const press = () => {
    for (const type of ["mouseDown", "mouseUp"] as const) {
      wc.sendInputEvent({ type, x: 25, y: 25, button: "left", clickCount: 1 });
    }
  };
  win.showInactive();
  await js(`document.querySelector("main").style.marginLeft="225px"; void 0`);
  win.setSize(820, 660);
  await wait(() => view.getVisible() && view.getBounds().x > 200, "visible sidebar");
  await wc.executeJavaScript(`window.clicks=0;
    const button=document.createElement("button");
    button.style.cssText="position:fixed;inset:0 auto auto 0;width:50px;height:50px";
    button.textContent="Probe"; button.onclick=()=>window.clicks++; document.body.append(button);
    new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
  assert(await wc.executeJavaScript("document.elementFromPoint(25,25) === button"));
  const capture = wc.capturePage.bind(wc);
  let captures = 0;
  wc.capturePage = (...args) => { captures++; return capture(...args); };
  const frame = "document.querySelector('main').style.backgroundImage";
  const restore = () => wait(async () => view.getVisible() && !await js(frame), "restored live view");
  const open = `window.menu = document.createElement("div");
    menu.popover = "auto";
    menu.style.cssText = "position:fixed;inset:20px auto auto 0;margin:0;padding:0;border:0;height:100px";
    menu.style.width = document.querySelector("main").getBoundingClientRect().left + "px";
    document.body.append(menu); menu.showPopover(); void 0`;
  await js(open);
  await wait(() => tab.display === "menu", "menu touching the edge");
  assert.equal(captures, 0);
  assert(view.getVisible());
  press();
  await wait(() => js("!menu.matches(':popover-open')"), "outside click from guest");
  await wait(() => wc.executeJavaScript("clicks === 1"), "original click in guest");
  assert.equal(captures, 0);

  await js("menu.showPopover(); void 0");
  await wait(() => tab.display === "menu", "reopened menu");
  await js("menu.style.width = (menu.offsetWidth+1)+'px'; void 0");
  await wait(() => !view.getVisible(), "one pixel overlap");
  assert.match(await js(frame), /^url\("data:image\/jpeg/);
  await js(`window.layer = document.createElement("div"); layer.popover="manual";
    layer.style.cssText="position:fixed;inset:20px auto auto 300px;width:100px;height:80px";
    document.body.append(layer); layer.showPopover(); void 0`);
  await js("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
  await js("menu.hidePopover(); document.querySelector('main').style.width='425px'; void 0");
  await delay(90);
  assert(!view.getVisible());
  assert.equal(captures, 1);
  await js("layer.remove(); menu.remove()");
  await restore();
  assert.equal(view.getBounds().width, 425);

  // Freeze capture mid-flight to exercise blocked input and a late JPEG.
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  wc.capturePage = async (...args) => { const image = await capture(...args); await gate; return image; };
  const modal = `window.modal = document.createElement('dialog');
    modal.style.cssText='margin:0;width:60px;height:60px';
    document.body.append(modal); modal.showModal();`;
  await js(modal);
  await wait(() => tab.display === "capture", "modal backdrop");
  assert(view.getVisible());
  press();
  await js("modal.close()");
  await wait(() => tab.display === "live", "quick close");
  resume();
  await delay(100);
  assert.equal(await wc.executeJavaScript("clicks"), 1);
  assert(view.getVisible());
  assert.equal(await js(frame), "");

  wc.capturePage = async () => { throw new Error("test capture failure"); };
  await js("modal.showModal()");
  await wait(() => !view.getVisible(), "hide after capture failure");
  wc.capturePage = capture;
  await click();
  assert.equal(await wc.executeJavaScript("clicks"), 2);
  await wc.executeJavaScript("button.remove()");
  assert.equal(await js(frame), "");
  await js("modal.remove()");
  await restore();

  let finish!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  wc.capturePage = async (...args) => { const image = await capture(...args); await slow; return image; };
  await js(modal);
  await wait(() => !view.getVisible(), "timeout fallback for stalled capture");
  finish();
  assert.equal(await js(frame), "");
  await js("modal.remove()");
  await restore();
  wc.capturePage = capture;
  assert.equal(tab.contents, wc);
  console.log("BROWSER_OVERLAYS_OK");
}
