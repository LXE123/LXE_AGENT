import { BaseWindow, type BrowserWindow, type NativeImage } from "electron";
import assert from "node:assert/strict";
import type { Browser } from "../../src/main/manual-tools/browsers";

export async function checkHiddenCapture(win: BrowserWindow, tab: Browser, active: Browser,
  capture: (signal?: AbortSignal) => Promise<NativeImage>, captureActive: () => Promise<NativeImage>,
  close: () => Promise<unknown>) {
  const view = tab.view!, wc = view.webContents, original = wc.capturePage.bind(wc);
  const activeView = active.view!, bounds = activeView.getBounds();
  const windows = () => BaseWindow.getAllWindows().filter(other => other !== win);
  const restored = () => {
    assert.equal(windows().length, 0);
    assert(win.contentView.children.includes(view));
    assert.equal(tab.contents, wc);
    assert.equal(view.getVisible(), false);
    assert.equal(wc.getBackgroundThrottling(), false);
    assert(!tab.operating);
    assert(win.contentView.children.includes(activeView));
    assert(activeView.getVisible());
    assert.deepEqual(activeView.getBounds(), bounds);
  };
  function checkHost() {
    if (win.isVisible() && !win.isMinimized()) {
      assert(win.contentView.children.includes(view));
      assert.equal(windows().length, 0);
      return;
    }
    const helper = windows().find(other => other.contentView.children.includes(view));
    assert(helper && !helper.isVisible() && !helper.isFocused() && !helper.isFocusable());
    assert(!win.contentView.children.includes(view));
    assert(!win.isFocused());
  }
  wc.capturePage = (...args) => { checkHost(); return original(...args); };
  assert(!win.isVisible());
  const pixel = (image: NativeImage) => image.toBitmap().subarray(0, 3);
  const blue = pixel(await capture());
  assert(blue[0]! > blue[2]!, "cold capture must contain the blue page");
  restored();
  await wc.executeJavaScript("document.body.style.background = '#ee4411'");
  const [red, local] = await Promise.all([capture(), captureActive()]);
  const first = pixel(red), second = pixel(local);
  assert(first[2]! > first[0]!, "capture must include the latest repaint");
  assert(second[0]! > second[2]!, "parallel captures must stay isolated");
  assert(!win.isVisible());
  restored();

  // Interrupt an outstanding native read. A late result must not move the view again.
  const stallOnce = (interrupt: () => void) => {
    const late = Promise.withResolvers<NativeImage>();
    const normal = wc.capturePage;
    wc.capturePage = () => {
      wc.capturePage = normal;
      checkHost();
      setImmediate(interrupt);
      return late.promise;
    };
    return () => late.resolve(red);
  };
  const abort = new AbortController();
  const late = stallOnce(() => abort.abort());
  await assert.rejects(capture(abort.signal), /abort/i);
  restored();
  late();
  const showing = stallOnce(() => win.showInactive());
  await capture();
  assert(win.isVisible());
  restored();
  showing();
  const hiding = stallOnce(() => win.hide());
  await capture();
  assert(!win.isVisible());
  restored();
  hiding();

  const normal = wc.capturePage;
  wc.capturePage = async () => { throw new Error("fixture native capture failure"); };
  await assert.rejects(capture(), /fixture native capture failure/);
  wc.capturePage = normal;
  restored();

  const closing = stallOnce(() => { void close(); });
  await assert.rejects(capture(), /closed or detached/);
  closing();
  assert(!win.contentView.children.includes(view));
  assert.equal(windows().length, 0);
  console.log("BROWSER_CAPTURE_OK");
}
