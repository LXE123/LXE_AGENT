import type { NativeImage } from "electron";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { BrowserInput } from "../gateway/browser-tools";
import type { Browser } from "./browsers";
import { interruptible } from "./browser-page";

export type Point = [number, number];
export interface Frame {
  viewId: number;
  revision: number;
  width: number;
  height: number;
  zoom: number;
  scrollX: number;
  scrollY: number;
  scale: number;
  frameWidth: number;
  frameHeight: number;
}

async function viewport(tab: Browser, signal: AbortSignal) {
  const view = tab.view!, wc = view.webContents;
  const [scrollX, scrollY, scale] = await interruptible(wc.executeJavaScriptInIsolatedWorld(1004, [{
    code: "[window.scrollX, window.scrollY, window.visualViewport?.scale ?? 1]",
  }]), signal);
  signal.throwIfAborted();
  const { width, height } = view.getBounds();
  return { viewId: wc.id, revision: tab.revision, width, height, zoom: wc.getZoomFactor(), scrollX, scrollY, scale };
}

function sameViewport(a: Omit<Frame, "frameWidth" | "frameHeight">, b: typeof a) {
  return a.viewId === b.viewId && a.revision === b.revision && a.width === b.width && a.height === b.height
    && a.zoom === b.zoom && a.scrollX === b.scrollX && a.scrollY === b.scrollY && a.scale === b.scale;
}

export async function currentFrame(tab: Browser, signal: AbortSignal) {
  const frame = tab.frame;
  if (!frame || !sameViewport(frame, await viewport(tab, signal)) || frame !== tab.frame) {
    throw new Error("Take a new screenshot before using coordinates. The screenshot is missing or the viewport changed.");
  }
  return frame;
}

// sendInputEvent uses view-local device-independent pixels. Dashboard offsets,
// JPEG downsampling and the monitor's backing scale must not be applied twice.
export function framePoint(frame: Frame, [x, y]: Point): Point {
  if (x >= frame.frameWidth || y >= frame.frameHeight) throw new Error("Coordinate outside screenshot frame");
  return [Math.floor(x * frame.width / frame.frameWidth), Math.floor(y * frame.height / frame.frameHeight)];
}

function fit(width: number, height: number, scale = 1) {
  const ratio = Math.min(1, 1600 / Math.max(width, height)) * scale;
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

export async function screenshot(tab: Browser, args: BrowserInput, signal: AbortSignal,
  capture: () => Promise<NativeImage>): Promise<CallToolResult> {
  const region = args.region;
  const previous = region ? await currentFrame(tab, signal) : undefined;
  const before = previous ?? await viewport(tab, signal);
  let image = await capture();
  if (image.isEmpty()) throw new Error("Browser returned an empty viewport capture");
  if (!sameViewport(before, await viewport(tab, signal)) || (previous && previous !== tab.frame)) {
    throw new Error("Page changed during capture. Take a new screenshot.");
  }
  const raw = image.getSize(), full = fit(raw.width, raw.height);
  const frameWidth = previous?.frameWidth ?? full.width, frameHeight = previous?.frameHeight ?? full.height;
  if (region) {
    const [x0, y0, x1, y1] = region;
    if (x1 > frameWidth || y1 > frameHeight) throw new Error("Region outside screenshot frame");
    const x = Math.floor(x0 * raw.width / frameWidth), y = Math.floor(y0 * raw.height / frameHeight);
    image = image.crop({ x, y, width: Math.ceil(x1 * raw.width / frameWidth) - x, height: Math.ceil(y1 * raw.height / frameHeight) - y });
  }
  const size = image.getSize(), output = fit(size.width, size.height, args.scale);
  if (size.width !== output.width || size.height !== output.height) image = image.resize(output);
  const jpeg = image.toJPEG(85);
  if (jpeg.length > 4 * 1024 * 1024) throw new Error("Browser screenshot exceeds 4 MiB");
  if (!region) tab.frame = { ...before, frameWidth, frameHeight };
  const info = { tabId: tab.snapshot.id, frameWidth, frameHeight, imageWidth: output.width, imageHeight: output.height, region };
  return { content: [{ type: "image", mimeType: "image/jpeg", data: jpeg.toString("base64") }, { type: "text", text: JSON.stringify(info) }] };
}
