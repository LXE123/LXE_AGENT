// Built and run by scripts/verify-image-views.ts; uses real read results and a cold transcript reload.
import { app, BrowserWindow, ipcMain } from "electron";
import { strict as assert } from "node:assert";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { IPC_CHANNELS } from "../../src/ipc-channels";
import { parseDashboardRpcCall } from "@lxe/desktop-protocol";
import { previewConversationImageView } from "../../src/main/conversations/conversation-artifacts";
import { imageBytesThumbnail, attachmentThumbnail } from "../../src/main/conversations/attachment-thumbnail";

app.whenReady().then(async () => {
  const data = JSON.parse(readFileSync(process.argv[4]!, "utf8"));
  let window: BrowserWindow | undefined;
  const errors: string[] = [];
  try {
    ipcMain.handle(IPC_CHANNELS.dashboardCall, async (_event, input) => {
      const call = parseDashboardRpcCall(input);
      if (call.operation !== "sessions.image_view.preview") throw new Error("Unexpected operation");
      return previewConversationImageView({
        resolvePreview: async (session, id) => session === "image-fixture" ? data.previews[id] : undefined,
        imageThumbnail: imageBytesThumbnail,
        thumbnail: attachmentThumbnail,
      }, call.input.session_id, call.input.view_id, call.input.variant);
    });
    window = new BrowserWindow({ show: false, width: 1000, height: 700,
      webPreferences: { preload: resolve(process.argv[2]!), contextIsolation: true, sandbox: true } });
    window.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
    await window.loadFile(resolve(process.argv[3]!));
    const js = (source: string) => window!.webContents.executeJavaScript(source);
    const wait = (condition: string) => js(`new Promise((resolve,reject)=>{let tries=0;const timer=setInterval(()=>{
      if(${condition}){clearInterval(timer);resolve(true)}else if(++tries>250){clearInterval(timer);reject(new Error('Timed out: '+document.body.innerText))}
    },20)})`);
    await wait("typeof window.fixtureLive==='function'");
    await js(`window.fixtureLive(${JSON.stringify(data.steps.slice(0, 1))})`);
    const tilesReady = "document.querySelectorAll('.image-view-thumbnail img').length===2 && [...document.querySelectorAll('.image-view-thumbnail img')].every(i=>i.complete&&i.naturalWidth>0)";
    const key = (value: string) => js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${value}',bubbles:true,cancelable:true}))`);
    await wait("document.querySelector('.process-with-image .image-view-thumbnail img')?.naturalWidth>0");
    assert.equal(await js("document.querySelector('.tool-op-summary').getAttribute('aria-expanded')"), "false");
    await js(`window.fixtureLive(${JSON.stringify(data.steps)})`);
    await wait(tilesReady);
    assert.equal(await js("document.querySelectorAll('.tool-batch-with-images').length"), 1);
    assert.deepEqual(await js(`[...document.querySelectorAll('.image-view-thumbnail')].map(tile=>{
      const image=tile.querySelector('img'), box=tile.getBoundingClientRect();
      return [box.width,box.height,getComputedStyle(image).objectFit,getComputedStyle(image).objectPosition];
    })`), [[22,22,"cover","50% 50%"],[22,22,"cover","50% 50%"]]);
    for (const size of [15, 16, 18]) {
      const font = await js(`document.documentElement.style.fontSize='${size}px';getComputedStyle(document.querySelector('.tool-batch-toggle')).fontSize`);
      assert.equal(parseFloat(font), size * 13 / 16, "Image count must follow the tool summary font at every text size");
    }
    await js("document.documentElement.style.fontSize=''");
    assert.equal(await js("document.querySelector('.tool-batch-toggle svg').getAttribute('width')"), "14");
    assert((await js("document.querySelector('.tool-batch-toggle').textContent")).includes("2"));
    const hover = async (selector: string, index: number) => {
      await js(`document.querySelector('${selector}').dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}))`);
      await wait("document.querySelector(':popover-open .image-view-hover img')?.naturalWidth>0");
      assert.ok(await js(`(() => {
        const bubble = document.querySelector(':popover-open .image-view-hover'), tile = document.querySelector('${selector}');
        const box = bubble.getBoundingClientRect(), button = tile.getBoundingClientRect();
        return bubble.querySelector('bdi').textContent === tile.getAttribute('aria-label') &&
          bubble.textContent.endsWith('${index} / 2') && getComputedStyle(bubble.querySelector('img')).objectFit === 'contain' &&
          box.width === 320 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
          (box.bottom <= button.top || box.top >= button.bottom);
      })()`));
      await js(`document.querySelector('${selector}').dispatchEvent(new PointerEvent('pointerleave'))`);
    };
    await hover(".image-view-thumbnail:last-child", 2);
    await js("document.querySelector('.image-view-thumbnail:last-child').click()");
    await wait("document.querySelector('dialog:modal img')?.naturalHeight>320 && document.querySelector('.image-pager span')?.textContent==='2 / 2'");
    assert((await js("document.querySelector('dialog:modal').textContent")).includes("预览历史图片"));
    assert.equal(await js("document.querySelector('.image-pager button:last-child').disabled"), true);
    await key("ArrowLeft");
    await wait("document.querySelector('dialog:modal img')?.naturalWidth>320 && document.querySelector('.image-pager span')?.textContent==='1 / 2'");
    assert.equal(await js("document.querySelector('.image-pager button').disabled"), true);
    await js("document.querySelector('.image-pager button:last-child').focus();document.activeElement.click()");
    await wait("document.querySelector('dialog:modal img')?.naturalHeight>320");
    await key("ArrowLeft");
    await wait("document.querySelector('.image-pager span')?.textContent==='1 / 2'");
    await key("Escape");
    await wait("!document.querySelector('dialog:modal')");
    await js("document.querySelector('.tool-batch-toggle').click()");
    await wait("document.querySelectorAll('.process-with-image').length===2 && " + tilesReady);
    await hover(".process-with-image .image-view-thumbnail", 1);
    await js("document.querySelector('.tool-batch-toggle').click()");
    await wait("!!document.querySelector('.tool-batch-with-images') && !document.querySelector('.process-with-image')");
    // Use distinct read IDs even when the same two images are read again.
    const six = Array.from({ length: 6 }, (_, index) => {
      const step = data.steps[index % 2];
      const id = "another-read-" + index;
      data.previews[id] = data.previews[step.image_view.view_id];
      return { ...step, id, image_view: { ...step.image_view, view_id: id, name: index + ".png" } };
    });
    await js(`window.fixtureLive(${JSON.stringify(six)})`);
    await wait("document.querySelectorAll('.image-view-thumbnail img').length===3");
    assert.equal(await js("document.querySelector('.image-view-more').textContent"), "+3");
    assert.deepEqual(await js("[...document.querySelectorAll('.image-view-thumbnail')].map(el=>el.getAttribute('aria-label'))"),
      ["3.png", "4.png", "5.png"]);
    await js("document.querySelector('.image-view-thumbnail').click()");
    await wait("document.querySelector('.image-pager span')?.textContent==='4 / 6'");
    await key("ArrowLeft");
    await wait("document.querySelector('dialog:modal img')?.alt==='2.png'");
    await key("ArrowRight");
    await wait("document.querySelector('dialog:modal img')?.alt==='3.png'");
    await key("Escape");
    await wait("!document.querySelector('dialog:modal')");
    // Reopen using disk-derived history rather than live state.
    await js(`window.fixtureLive(${JSON.stringify(data.historySteps)})`);
    await wait(tilesReady);
    assert.equal(await js("document.querySelectorAll('.tool-batch-toggle').length"), 1);
    const screenshot = join(dirname(process.argv[4]!), "image-views.png");
    writeFileSync(screenshot, (await window.webContents.capturePage()).toPNG());
    // Expanded queries remount: the saved image must survive source replacement.
    const paths = Object.values(data.paths) as string[];
    writeFileSync(paths[0]!, readFileSync(paths[1]!));
    await js("document.querySelector('.image-view-thumbnail').click()");
    await wait("document.querySelector('dialog:modal img')?.naturalWidth>document.querySelector('dialog:modal img')?.naturalHeight");
    await key("Escape");
    await wait("!document.querySelector('dialog:modal')");
    await js("window.fixtureSession('other')");
    await wait("document.querySelectorAll('.image-view-thumbnail[data-error]').length===2 && !document.querySelector('.image-view-thumbnail img')");
    rmSync(paths[0]!);
    await js("window.fixtureSession('image-fixture')");
    await wait("document.querySelectorAll('.image-view-thumbnail img').length===2");
    await js("document.querySelector('.image-view-thumbnail').click()");
    await wait("document.querySelector('dialog:modal img')?.naturalWidth>320");
    assert((await js("document.querySelector('dialog:modal').textContent")).includes("预览历史图片"));
    writeFileSync(join(dirname(process.argv[4]!), "history-after-delete.png"), (await window.webContents.capturePage()).toPNG());
    await key("Escape");
    await wait("!document.querySelector('dialog:modal')");
    assert((await js("document.querySelector('.tool-batch-toggle').textContent")).includes("2"));
    assert.deepEqual(errors, []);
    console.log(`PASS: sequential reads, grouping, thumbnails, hover, paging, expand/Escape, collapse, cold history, replaced/deleted source, session isolation. Screenshot: ${screenshot}`);
  } finally { window?.destroy(); }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
