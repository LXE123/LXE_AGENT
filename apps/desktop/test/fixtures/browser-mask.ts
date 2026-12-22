import type { NativeImage, WebContents } from "electron";
import assert from "node:assert/strict";

type Capture = NativeImage & { meta: { frameWidth: number; frameHeight: number; mask: string } };

export async function checkBrowserMask(wc: WebContents, run: (args: Record<string, unknown>) => Promise<Capture>) {
  const js = (code: string) => wc.executeJavaScript(code);
  await js(`(async () => {
    scrollTo(0,0);
    document.body.replaceChildren();
    const field = (attrs, top) => '<input value="sample" style="position:absolute;left:0;top:'+top+'px;width:150px;height:40px;background:lime" '+attrs+'>';
    document.body.innerHTML = field("id=pw type=password", 30) + field("autocomplete=one-time-code", 90) +
      field("autocomplete=cc-number", 150) + field("id=plain", 210) + field("id=secure", 270) +
      field("id=digits", 610) + field("id=cell maxlength=1", 680) +
      field("type=button id=show-password", 210);
    document.getElementById("show-password").style.left = "200px";
    digits.value = "4111 1111 1111 1111";
    plain.value = "123-4567890-1234567";
    cell.value = "3";
    secure.style.webkitTextSecurity = "disc";
    document.body.append(document.createElement("div"));
    document.body.lastChild.attachShadow({mode:"open"}).innerHTML=field("type=password", 330);
    const frame = (top, opaque) => new Promise(resolve => {
      const el = document.createElement("iframe");
      el.style = "position:absolute;left:20px;top:"+top+"px;width:300px;height:80px;background:lime;border:0";
      if(opaque) el.setAttribute("sandbox", "");
      el.onload = () => resolve();
      el.srcdoc = '<body style="background:lime">'+field("autocomplete=cc-csc", 10);
      document.body.append(el);
    });
    await Promise.all([frame(400, false), frame(510, true)]);
    return true;
  })()`);
  const pixel = (image: NativeImage, x: number, y: number) => {
    const { width, height } = image.getSize();
    const i = 4 * (Math.floor(y * height / 768) * width + Math.floor(x * width / 1024));
    return [...image.toBitmap().subarray(i, i + 3)];
  };
  const grey = (p: number[]) => p.every(value => Math.abs(value - 96) < 8);
  const green = (p: number[]) => p[1]! > 200 && p[0]! < 150 && p[2]! < 160;
  const shot = await run({ action: "screenshot", scale: 0.5 });
  assert.equal(shot.meta.mask, "boxes");
  for (const y of [50, 110, 170, 290, 350, 430, 630, 700]) {
    assert(grey(pixel(shot, 100, y)), "sensitive field at " + y);
  }
  assert(green(pixel(shot, 140, 230)), "ordinary input stays visible " + pixel(shot, 140, 230));
  assert(green(pixel(shot, 220, 230)), "show-password button stays visible");
  assert(green(pixel(shot, 260, 430)), "readable iframe stays visible outside sensitive fields");
  assert(grey(pixel(shot, 260, 545)), "uninspectable iframe is covered");
  await js('pw.type="text";void 0');
  const region = [85, 40, 115, 65].map((v, i) => i % 2 ? v * shot.meta.frameHeight / 768 : v * shot.meta.frameWidth / 1024);
  const crop = await run({ action: "zoom", region });
  assert(grey(pixel(crop, 512, 384)), "revealed password must stay covered in a crop");
  const capture = wc.capturePage.bind(wc);
  wc.capturePage = async (...args) => {
    const image = await capture(...args);
    if (!args.length) await js('pw.style.left="50px";void 0');
    return image;
  };
  try {
    const changed = await run({ action: "screenshot" });
    assert.equal(changed.meta.mask, "whole");
    assert(grey(pixel(changed, 100, 230)));
    await assert.rejects(run({ action: "left_click", coordinate: [100, 100] }), /new screenshot/);
  } finally { wc.capturePage = capture; }
  assert.equal(await js("pw.value"), "sample");
  console.log("BROWSER_MASK_OK");
}
