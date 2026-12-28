import type { BrowserWindow, WebContents } from "electron";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { ManualToolsService } from "../../src/main/manual-tools/service";

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>;

// Input dispatch waits for mousedown. The page receives click after the asynchronous mouseup.
async function assertClicks(guest: WebContents, expected: number) {
  const deadline = performance.now() + 2000;
  let hits = await guest.executeJavaScript("hits");
  while (hits < expected && performance.now() < deadline) {
    await delay(15);
    hits = await guest.executeJavaScript("hits");
  }
  assert.equal(hits, expected);
}

export async function checkResize(win: BrowserWindow, service: ManualToolsService, local: Call, remote: Call, tabId: string, url: string) {
  const { browsers } = service;
  const tab = browsers.tabs("local")[0]!, view = tab.view!, wc = view.webContents;
  const initial = view.getBounds();
  const js = (code: string) => wc.executeJavaScript(code);
  const baseline = await js("[navigator.maxTouchPoints, navigator.userAgent]");
  const resize = (args: object) => local("resize_window", { tabId, ...args });
  const computer = (args: object) => local("computer", { tabId, ...args });
  const content = `document.body.innerHTML = '<button style="position:fixed;left:60vw;top:60vh;width:10vw;height:10vh;background:red" onclick="window.hits++">Target</button><input type=password value=test style="position:fixed;left:10vw;top:10vh;width:10vw;height:10vh">';
    window.hits=0; window.wheels=0; window.addEventListener("wheel",e=>{if(e.isTrusted) wheels++}); scrollTo(0,0)`;
  const fixture = `document.head.insertAdjacentHTML("beforeend", '<meta name="viewport" content="width=device-width,initial-scale=1">'); ${content}`;
  await js(fixture);
  const big = await resize({ width: 1440.2, height: 900, colorScheme: "dark" });
  assert.equal(big.viewport.width, 1440);
  assert.equal(big.viewportContext.source, "agent");
  assert.match(big.viewportContext.message, /turn end/);
  assert(big.scale < 1);
  assert.equal(await js("innerWidth"), 1440);
  assert.equal(await js("matchMedia('(prefers-color-scheme: dark)').matches"), true);
  const shot = await computer({ action: "screenshot" });
  assert.equal(shot.meta.mask, "boxes");
  assert.equal(shot.meta.viewportContext.width, 1440);
  assert(shot.meta.frameWidth >= 1440, JSON.stringify(shot.meta));
  const pixels = shot.toBitmap(), { width, height } = shot.getSize();
  const sample = (ratio: number) => {
    const index = 4 * (Math.floor(ratio * height) * width + Math.floor(ratio * width));
    return [...pixels.subarray(index, index + 3)];
  };
  assert(sample(.15).every(channel => Math.abs(channel - 96) < 6), "password mask");
  assert(sample(.62)[2]! > 225 && sample(.62)[0]! < 30, "red target");
  const target = (image: any) => [Math.floor(image.meta.frameWidth * 0.65), Math.floor(image.meta.frameHeight * 0.65)];
  await computer({ action: "left_click", coordinate: target(shot) });
  const ref = /\[(ref_[^\]]+)\]/.exec((await local("find", { tabId, query: "Target" })).content)![1];
  await computer({ action: "left_click", ref });
  await assertClicks(wc, 2);
  await computer({ action: "scroll", ref, scroll_direction: "down" });
  assert.equal(await js("wheels"), 1, "a delayed paint must not cause the scroll to be replayed");
  await resize({ preset: "mobile" });
  await assert.rejects(computer({ action: "left_click", coordinate: [20, 20] }), /new screenshot/);
  assert.deepEqual(await js("[innerWidth,innerHeight,devicePixelRatio,navigator.maxTouchPoints]"), [375, 812, 2, 5]);
  assert.match(await js("navigator.userAgent"), /Android.*Mobile/);
  const overlay = await browsers.layout("local", tabId, wc.id, { ...initial, mode: "capture", radius: 0 });
  assert(overlay && "frame" in overlay && overlay.frame?.startsWith("data:image/jpeg"));
  assert.deepEqual(overlay.size, { width: view.getBounds().width, height: view.getBounds().height });
  await browsers.layout("local", tabId, wc.id, { ...initial, mode: "live", radius: 0 });
  const phone = await computer({ action: "screenshot" });
  assert.equal(phone.meta.viewportContext.mobile, true);
  if (phone.meta.frameWidth !== 375 || phone.meta.frameHeight !== 812) {
    assert.match(phone.meta.viewportContext.message, new RegExp(phone.meta.frameWidth + "x" + phone.meta.frameHeight));
  }
  await computer({ action: "left_click", coordinate: target(phone) });
  await assertClicks(wc, 3);
  await local("navigate", { tabId, url: "reload" });
  assert.equal(await js("screen.width"), 375);
  // Without viewport meta, Chromium scales a wider CSS layout to fit.
  await local("navigate", { tabId, url: url + "?legacy" });
  await js(content);
  const legacy = await computer({ action: "screenshot" });
  const layoutInfo = await js("[innerWidth,visualViewport.scale,visualViewport.width]");
  assert(layoutInfo[0] > 375 && layoutInfo[1] < 1, JSON.stringify(layoutInfo));
  const read = await local("read_page", { tabId });
  assert.equal(read.viewport.width, layoutInfo[0]);
  assert.equal(read.viewportContext.width, 375);
  await computer({ action: "left_click", coordinate: target(legacy) });
  await assertClicks(wc, 1);
  await resize({ preset: "desktop" });
  await local("navigate", { tabId, url });
  assert.deepEqual(await js("[navigator.maxTouchPoints, navigator.userAgent]"), baseline);
  assert.equal(await js("matchMedia('(prefers-color-scheme: dark)').matches"), true);
  assert.deepEqual(view.getBounds(), initial);

  const input = { sessionId: "local", id: tabId };
  const choose = (size: { width: number; height: number } | null) =>
    service.call({ operation: "browser.viewport", input: { ...input, size } });
  await choose({ width: 768, height: 1024 });
  await resize({ preset: "mobile" });
  browsers.endTurn("local", "older");
  assert.equal(tab.snapshot.viewport?.width, 375);
  browsers.endTurn("local", "t");
  await browsers.syncViewport(tab);
  assert.equal(await js("innerWidth"), 768);
  assert.equal(tab.snapshot.viewport?.source, "user");
  const manual = await local("read_page", { tabId });
  assert.equal(manual.viewportContext.source, "user");
  assert.match(manual.viewportContext.message, /unless asked/);
  assert(!manual.viewportResetNotice);
  const layout = (delta: number) => browsers.layout("local", tabId, wc.id, {
    ...initial, mode: "live", radius: 0, width: initial.width + delta,
  });
  await resize({ width: 767, height: 900 });
  await layout(1);
  assert.equal(tab.snapshot.viewport?.source, "agent");
  await layout(2);
  await browsers.syncViewport(tab);
  assert.equal(tab.snapshot.viewport?.source, "user");
  assert.equal(await js("innerWidth"), 768);
  const tabs = await local("tabs_context");
  assert.equal(tabs.tabs.find((item: { tabId: string }) => item.tabId === tabId).viewport.source, "user");
  await assert.rejects(computer({ action: "left_click", coordinate: [20, 20] }), /new screenshot/);
  const restored = (await computer({ action: "screenshot" })).meta;
  assert.equal(restored.viewportContext.source, "user");
  assert.equal(restored.viewportContext.width, 768);
  assert.equal(restored.viewportResetNotice.previous.width, 767);
  assert.match(restored.viewportResetNotice.message, /user's chosen size.*Mobile emulation ended.*Use this screenshot/);
  assert(!(await local("read_page", { tabId })).viewportResetNotice);
  await layout(0);
  await choose(null);
  assert.deepEqual(view.getBounds(), initial);

  // The user drags the divider while the agent is waiting on a tablet layout.
  // An occluded macOS test window can defer the guest's viewport updates.
  const throttled = wc.getBackgroundThrottling();
  wc.setBackgroundThrottling(false);
  await layout(419 - initial.width);
  await resize({ preset: "tablet" });
  const pending = computer({ action: "wait", duration: 0.5 });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert(tab.operating);
  await layout(430 - initial.width);
  const waited = await pending;
  assert.equal(waited.viewportResetNotice.reason, "pane_width_changed");
  assert.deepEqual(waited.viewportResetNotice.previous, { width: 768, height: 1024, source: "agent", mobile: false });
  assert.match(waited.viewportResetNotice.message, /fits the sidebar.*fresh screenshot/);
  assert.match(waited.viewportResetNotice.message, /user may still be adjusting the pane.*cleared again whenever the pane's width changes/);
  assert(!waited.viewportContext);
  const responsive = await local("read_page", { tabId });
  assert.equal(responsive.viewport.width, 430);
  assert(!responsive.viewportResetNotice && !responsive.viewportContext);
  await layout(0);
  wc.setBackgroundThrottling(throttled);
  console.log("BROWSER_VIEWPORT_NOTICE_OK", waited.viewportResetNotice.previous.width, responsive.viewport.width,
    restored.viewportContext.source, restored.viewportContext.width, phone.meta.frameWidth);

  const hidden = await remote("tabs_create", { url, background: true });
  const bg = browsers.tabs("resize")[0]!, guest = bg.contents!;
  await guest.executeJavaScript(fixture);
  await remote("resize_window", { preset: "mobile" });
  guest.debugger.detach();
  await remote("read_page");
  assert.equal(await guest.executeJavaScript("innerWidth"), 375);
  assert.equal(await js("innerWidth"), initial.width);
  win.hide();
  const picture = await remote("computer", { action: "screenshot" });
  assert.equal(picture.meta.mask, "boxes");
  assert(picture.meta.frameWidth >= 375);
  await remote("computer", { action: "left_click", coordinate: target(picture) });
  await assertClicks(guest, 1);
  assert(!win.isVisible() && !bg.view!.getVisible());
  await remote("resize_window", { width: 1440, height: 900 });
  const wide = await remote("computer", { action: "screenshot" });
  assert(wide.meta.frameWidth >= 1440, JSON.stringify(wide.meta));
  await remote("computer", { action: "left_click", coordinate: target(wide) });
  await assertClicks(guest, 2);
  const interrupted = assert.rejects(browsers.capture(bg, new AbortController().signal), /layout changed/);
  assert(!win.contentView.children.includes(bg.view!));
  await browsers.chooseSize("resize", hidden.tabId, { width: 768, height: 1024 });
  await interrupted;
  assert(win.contentView.children.includes(bg.view!) && !bg.view!.getVisible());
  assert.equal(bg.view!.getBounds().width, 768);
  browsers.endTurn("resize", "t");
  assert.equal(bg.snapshot.viewport?.source, "user");
  win.showInactive();
  await remote("tabs_close", { tabId: hidden.tabId });
  console.log("BROWSER_RESIZE_OK", shot.meta.frameWidth, phone.meta.frameWidth, picture.meta.frameWidth);
}
