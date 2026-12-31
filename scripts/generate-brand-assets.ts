// Run bun scripts/generate-brand-assets.ts from the repository root.
import { createCanvas, loadImage } from "@napi-rs/canvas";

const svg = await Bun.file("apps/dashboard/src/assets/brand/lr.svg").text();
// Draw the white shapes separately to punch them out of the macOS menu bar silhouette.
const foreground = svg.replace(/<rect id="tile"[^>]*\/>/, "");
if (foreground === svg) throw new Error("Missing LR background tile");

// Rasterize at the target resolution. Resampling a 1024 px bitmap loses strokes at 16 px.
function rasterize(source: string, side: number) {
  return loadImage(Buffer.from(source.replace(/width="\d+" height="\d+"/, `width="${side}" height="${side}"`)));
}

async function png(size: number, inset = 0, template = false) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const side = size - 2 * inset;
  ctx.drawImage(await rasterize(svg, side), inset, inset);
  if (template) {
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(await rasterize(foreground, side), inset, inset);
  }
  return canvas.toBuffer("image/png");
}

async function windowsIcon(sizes: number[]) {
  // ICO directory followed by one 32-bit RGBA PNG per display scale.
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  const frames = await Promise.all(sizes.map(size => png(size)));
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    const size = sizes[index]!;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  return Buffer.concat([header, ...frames]);
}

const build = "apps/desktop/build";
await Bun.write(`${build}/icon-mac.png`, await png(1024, 100));
await Bun.write(`${build}/icon-win.png`, await png(1024, 40));
const traySizes = [16, 20, 24, 32, 40, 48];
await Bun.write(`${build}/icon-win.ico`, await windowsIcon([...traySizes, 64, 96, 128, 256]));
await Bun.write(`${build}/tray-win.ico`, await windowsIcon(traySizes));
await Bun.write(`${build}/tray-macTemplate.png`, await png(16, 0, true));
await Bun.write(`${build}/tray-macTemplate@2x.png`, await png(32, 0, true));
// The loopback server closes after the callback, so the page needs an embedded icon.
await Bun.write("apps/agent-cli/src/assets/lxe-agent-logo.data-url.txt",
  `data:image/png;base64,${(await png(96)).toString("base64")}\n`);
