import { BaseWindow, type BrowserWindow, type NativeImage } from "electron";
import assert from "node:assert/strict";
import type { ManualBrowsers } from "../../src/main/manual-tools/browsers";

export async function checkHiddenCapture(win: BrowserWindow, browsers: ManualBrowsers,
  capture: (signal?: AbortSignal) => Promise<NativeImage>, captureActive: () => Promise<NativeImage>,
  close: () => Promise<unknown>) {
  const tab = browsers.tabs("cold")[0]!, active = browsers.tabs("local")[0]!;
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

  // Layout can arrive before a window visibility event. Hold the native read
  // open until the retry finishes so its late result cannot satisfy the test.
  for (const target of [tab, active]) {
    const surface = target.view!, contents = surface.webContents, read = contents.capturePage;
    const entered = Promise.withResolvers<void>(), late = Promise.withResolvers<NativeImage>();
    contents.capturePage = () => {
      contents.capturePage = read;
      entered.resolve();
      return late.promise;
    };
    try {
      const shot = target === tab ? capture() : captureActive();
      await Promise.race([entered.promise, shot.then(() => assert.fail("native read was skipped"))]);
      assert(!win.contentView.children.includes(surface));
      const { sessionId, id } = target.snapshot;
      browsers.layout(sessionId, id, contents.id, target === tab ? null : { ...bounds, mode: "live", radius: 0 });
      assert(win.contentView.children.includes(surface));
      assert.equal(windows().length, 0);
      assert(!(await shot).isEmpty());
    } finally {
      contents.capturePage = read;
      late.resolve(red);
    }
    restored();
  }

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
