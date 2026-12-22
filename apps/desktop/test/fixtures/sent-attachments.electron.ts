// Opt-in native preview/layout smoke: Electron <bundle> <preload> <fixture.html>.
import { app, BrowserWindow, ipcMain, nativeImage } from "electron";
import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, truncateSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { IPC_CHANNELS } from "../../src/ipc-channels";
import { parseDashboardRpcCall } from "@lxe/desktop-protocol";
import { previewConversationAttachment } from "../../src/main/conversations/conversation-artifacts";
import { imageBytesThumbnail, attachmentThumbnail, draftImageSource } from "../../src/main/conversations/attachment-thumbnail";
import { DesktopConversationAttachmentService } from "../../src/main/conversations/conversation-attachments";
import { validateDraftImagePreviewVariant } from "../../src/main/ipc-validation";

async function verifyDraftImages(root: string, js: (source: string) => Promise<unknown>) {
  const drafts = new DesktopConversationAttachmentService();
  ipcMain.handle(IPC_CHANNELS.previewDraftConversationFile, (_event, id, variant) => {
    const [item] = drafts.resolve([id]);
    return draftImageSource(item!.path, validateDraftImagePreviewVariant(variant));
  });
  const webp = await js(`(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400; canvas.height = 800;
    return canvas.toDataURL("image/webp");
  })()`);
  assert(typeof webp === "string");
  assert.match(webp, /^data:image\/webp;base64,/);
  const image = nativeImage.createFromPath(join(root, "image-one.png"));
  for (const [ext, bytes, sizes] of [
    ["png", image.toPNG(), [[320, 160], [600, 300]]],
    ["jpg", image.toJPEG(80), [[320, 160], [600, 300]]],
    ["jpeg", image.toJPEG(80), [[320, 160], [600, 300]]],
    ["webp", Buffer.from(webp.split(",")[1]!, "base64"), [[160, 320], [400, 800]]],
    ["gif", Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"), [[1, 1], [1, 1]]],
  ] as const) {
    const path = join(root, "draft." + ext);
    writeFileSync(path, bytes);
    const [item] = drafts.register([path]);
    for (const [i, variant] of ["thumbnail", "expanded"].entries()) {
      const result = await js(`window.lxe.desktop.previewDraftConversationFile("${item!.attachment_id}", "${variant}")`);
      assert(result && typeof result === "object" && "data_url" in result && typeof result.data_url === "string");
      assert.deepEqual(Object.keys(result), ["data_url"]);
      const { width, height } = nativeImage.createFromDataURL(result.data_url).getSize();
      assert.deepEqual([width, height], sizes[i], ext + " " + variant);
    }
    drafts.discard([item!.attachment_id]);
    assert.deepEqual(readFileSync(path), bytes);
  }
  console.log("PASS: draft PNG, JPG, JPEG, WebP and GIF previews via isolated preload, originals unchanged");
}

app.whenReady().then(async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-sent-preview-"));
  const paths = new Map<string, string>();
  const historical = process.argv[4] ? JSON.parse(readFileSync(process.argv[4], "utf8")).attachmentPreview : undefined;
  const errors: string[] = [];
  let window: BrowserWindow | undefined;
  try {
    for (const [id, width, height, color] of [["image-one", 600, 300, 170], ["image-two", 300, 600, 230], ["image-3", 200, 2000, 190], ["image-4", 400, 400, 210]] as const) {
      const path = join(root, `${id}.png`);
      const bitmap = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        bitmap[offset] = x < width / 2 ? color : 65;
        bitmap[offset + 1] = Math.round(80 + 120 * y / height);
        bitmap[offset + 2] = y < height / 2 ? 65 : color;
        bitmap[offset + 3] = 255;
      }
      writeFileSync(path, nativeImage.createFromBitmap(bitmap, { width, height }).toPNG());
      paths.set(id, path);
    }
    for (let index = 3; index <= 6; index++) if (!paths.has(`image-${index}`)) paths.set(`image-${index}`, paths.get("image-one")!);
    const big = join(root, "huge.png"); writeFileSync(big, ""); truncateSync(big, 5 * 1024 ** 3);
    await assert.rejects(attachmentThumbnail(big, 320), /20 MiB/);
    const link = join(root, "linked.png"); symlinkSync(paths.get("image-one")!, link);
    await assert.rejects(attachmentThumbnail(link, 320), /regular files/);
    ipcMain.handle(IPC_CHANNELS.dashboardCall, async (_event, input) => {
      const call = parseDashboardRpcCall(input);
      assert.equal(call.operation, "sessions.attachment.preview");
      if (call.operation !== "sessions.attachment.preview") throw new Error("Unexpected operation");
      return previewConversationAttachment({
        resolvePreview: async (session, id) => {
          if (session !== "fixture") return undefined;
          if (id === "image-one" && historical) return historical;
          const path = paths.get(id); return path ? { source: "current_file", path } : undefined;
        },
        imageThumbnail: imageBytesThumbnail,
        thumbnail: attachmentThumbnail,
      }, call.input.session_id, call.input.attachment_id, call.input.variant);
    });
    window = new BrowserWindow({ show: false, width: 1000, height: 700,
      webPreferences: { preload: resolve(process.argv[2]!), contextIsolation: true, sandbox: true } });
    window.webContents.on("console-message", (event) => { if (event.level === "error") errors.push(event.message); });
    await window.loadFile(resolve(process.argv[3]!));
    const js = (source: string) => window!.webContents.executeJavaScript(source);
    await verifyDraftImages(root, js);
    const waitFor = (condition: string) => js(`new Promise((resolve,reject)=>{let tries=0;const timer=setInterval(()=>{
      if(${condition}){clearInterval(timer);resolve(true)}else if(++tries>250){clearInterval(timer);reject(new Error('Timed out: '+document.body.innerText))}
    },20)})`);
    await waitFor("document.querySelectorAll('.sent-image-tile img').length===2 && [...document.querySelectorAll('.sent-image-tile img')].every(image=>image.complete && image.naturalWidth>0)");
    assert.deepEqual(await js("[...document.querySelectorAll('.sent-image-tile img')].map(image=>image.naturalWidth/image.naturalHeight)"), [2, 0.5]);
    assert.deepEqual(await js(`(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      return [rect('.sent-image-list').bottom<=rect('.sent-file-list').top,rect('.sent-file-list').bottom<=rect('.message-card').top,
        new Set([...document.querySelectorAll('.sent-file-card')].map(e=>e.getBoundingClientRect().top)).size===1,
        document.documentElement.scrollWidth<=innerWidth];
    })()`), [true, true, true, true]);
    assert.deepEqual(await js(`[...document.querySelectorAll('.sent-attachment')].slice(0,2).map(card=>{
      const box=card.getBoundingClientRect(),icon=card.querySelector('.file-type-icon');
      return [box.width,box.height,getComputedStyle(card).borderRadius,icon.getBoundingClientRect().width,
        getComputedStyle(icon).fill,card.querySelector('.input-attachment-suffix').textContent];
    })`), [[224,54,"12px",16,"none","XLS"],[224,54,"12px",16,"none","XLSX"]]);
    assert.equal(await js(`(()=>{const list=document.querySelector('.sent-file-list');list.scrollLeft=100;return list.scrollWidth>list.clientWidth && list.scrollLeft>0})()`), true);
    await js("document.querySelector('.sent-file-list').scrollLeft=0");
    await js("window.fixtureImageCount(4)");
    await waitFor("document.querySelectorAll('.sent-image-tile img').length===4 && [...document.querySelectorAll('.sent-image-tile img')].every(image=>image.complete&&image.naturalWidth>0)");
    assert.deepEqual(await js(`[...document.querySelectorAll('.sent-image-tile')].map(tile=>{
      const image=tile.querySelector('img'), box=tile.getBoundingClientRect();
      return [box.width,box.height,getComputedStyle(tile).borderRadius,getComputedStyle(image).objectFit,getComputedStyle(image).objectPosition];
    })`), Array.from({length:4},()=>[96,96,"12px","cover","50% 50%"]));
    writeFileSync("/tmp/lxe-sent-attachments-light.png", (await window.webContents.capturePage()).toPNG());
    await js("window.fixtureImageCount(2)");
    await waitFor("document.querySelectorAll('.sent-image-tile').length===2");
    await js("document.documentElement.dataset.theme='dark'; document.querySelector('.sent-image-tile').click()");
    await waitFor("document.querySelector('dialog:modal img')?.naturalWidth > 320");
    assert.equal(await js("document.querySelector('dialog:modal img').naturalWidth/document.querySelector('dialog:modal img').naturalHeight"), 2);
    assert((await js("document.querySelector('dialog:modal').textContent")).includes(historical ? "预览历史图片" : "预览当前文件"));
    writeFileSync("/tmp/lxe-sent-attachments-expanded.png", (await window.webContents.capturePage()).toPNG());
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    await waitFor("!document.querySelector('dialog:modal')");
    await js("document.querySelectorAll('.sent-image-tile')[1].click()");
    await waitFor("document.querySelector('dialog:modal img')?.naturalHeight>320");
    assert((await js("document.querySelector('dialog:modal').textContent")).includes("预览当前文件"));
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    await waitFor("!document.querySelector('dialog:modal')");
    await js("document.querySelector('.sent-file-card').click()");
    assert.equal(await js("window.openedAttachment"), "file-0");
    writeFileSync("/tmp/lxe-sent-attachments-dark.png", (await window.webContents.capturePage()).toPNG());
    window.setSize(500, 700);
    await waitFor("innerWidth===500");
    await js("window.fixtureImageCount(6)");
    await waitFor("document.querySelectorAll('.sent-image-tile').length===6");
    assert.equal(await js(`(()=>{const list=document.querySelector('.sent-image-list');list.scrollLeft=100;return list.scrollWidth>list.clientWidth && list.scrollLeft>0})()`), true);
    assert.equal(await js("document.documentElement.scrollWidth<=innerWidth"), true);
    await js("window.fixtureImageCount(2)");
    await js("window.fixtureText('')");
    await waitFor("!document.querySelector('.message-card')");
    await js("window.fixtureSession('other')");
    await waitFor("document.querySelectorAll('.sent-image-item [role=alert]').length===2");
    assert((await js("document.body.innerText")).includes("attachment is not part of this conversation"));
    rmSync(paths.get("image-one")!);
    await js("window.fixtureSession('fixture')");
    if (historical) {
      await waitFor("document.querySelectorAll('.sent-image-tile img').length===2");
      await js("document.querySelector('.sent-image-tile').click()");
      await waitFor("document.querySelector('dialog:modal img')?.naturalWidth>320");
      writeFileSync("/tmp/lxe-sent-history-after-delete.png", (await window.webContents.capturePage()).toPNG());
      await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
      await waitFor("!document.querySelector('dialog:modal')");
      rmSync(paths.get("image-two")!);
      await js("window.fixtureSession('other')");
      await waitFor("document.querySelectorAll('.sent-image-item [role=alert]').length===2");
      await js("window.fixtureSession('fixture')");
    }
    await waitFor("document.querySelector('.sent-image-item [role=alert]')?.textContent.includes('ENOENT')");
    assert.deepEqual(errors, []);
    console.log("PASS: native thumbnails, image/file/text ordering, horizontal scrolling, dark/light, expand/Escape, file opening, attachment-only, session isolation, missing-file errors");
  } finally {
    window?.destroy();
    rmSync(root, { recursive: true, force: true });
  }
}).then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
