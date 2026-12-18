import type { NativeImage } from "electron";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { BrowserInput } from "../gateway/browser-tools";
import type { Browser } from "./browsers";
import { interruptible } from "./browser-page";

export type Point = [number, number];
export interface Frame {
  viewId: number;
  revision: number;
  emulation: Browser["emulation"]["size"];
  displayScale: number;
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
  return { viewId: wc.id, revision: tab.revision, width, height, zoom: wc.getZoomFactor(), scrollX, scrollY, scale,
    emulation: tab.emulation.size, displayScale: tab.emulation.scale };
}

// Coordinates are viewport-relative. A scroll changes the content, not
// the coordinate system. Measure drift against the original screenshot.
export function fitsFrame(frame: Frame, width: number, height: number) {
  const tolerance = Math.max(1, 20 / frame.scale) * frame.zoom;
  return Math.abs(frame.width - width) <= tolerance && Math.abs(frame.height - height) <= tolerance;
}

function compatible(frame: Frame, now: Awaited<ReturnType<typeof viewport>>) {
  return frame.viewId === now.viewId && frame.revision === now.revision && frame.zoom === now.zoom
    && frame.emulation === now.emulation && frame.displayScale === now.displayScale
    && Math.abs(now.scale - frame.scale) <= frame.scale * 0.005 && fitsFrame(frame, now.width, now.height);
}

export async function currentFrame(tab: Browser, signal: AbortSignal) {
  const frame = tab.frame;
  if (!frame || !compatible(frame, await viewport(tab, signal)) || frame !== tab.frame) {
    if (tab.frame === frame) delete tab.frame;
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
  capture: () => Promise<{ image: NativeImage; mask: string }>): Promise<CallToolResult> {
  const region = args.region;
  const before = await viewport(tab, signal);
  if (tab.frame && !compatible(tab.frame, before)) delete tab.frame;
  const previous = region && tab.frame;
  const captured = await capture();
  let image = captured.image;
  if (image.isEmpty()) throw new Error("Browser returned an empty viewport capture");
  // Within a single capture the page must stay still, even during a scroll.
  const after = await viewport(tab, signal);
  if (before.viewId !== after.viewId || before.revision !== after.revision || before.width !== after.width ||
      before.height !== after.height || before.zoom !== after.zoom || before.scale !== after.scale ||
      before.emulation !== after.emulation || before.displayScale !== after.displayScale ||
      before.scrollX !== after.scrollX || before.scrollY !== after.scrollY || (previous && previous !== tab.frame)) {
    throw new Error("Page changed during capture. Take a new screenshot.");
  }
  const raw = image.getSize(), full = fit(raw.width, raw.height);
  const frameWidth = previous?.frameWidth ?? full.width, frameHeight = previous?.frameHeight ?? full.height;
  if (region) {
    const [x0, y0, x1, y1] = region;
    if (x1 > frameWidth || y1 > frameHeight) throw new Error("Region outside screenshot frame");
    // Map a crop just like a click, even after a tolerated layout shift.
    const sx = raw.width / frameWidth * ((previous?.width ?? before.width) / before.width);
    const sy = raw.height / frameHeight * ((previous?.height ?? before.height) / before.height);
    const x = Math.floor(x0 * sx), y = Math.floor(y0 * sy);
    if (x >= raw.width || y >= raw.height) throw new Error("Region outside the current viewport");
    image = image.crop({ x, y, width: Math.min(raw.width, Math.ceil(x1 * sx)) - x,
      height: Math.min(raw.height, Math.ceil(y1 * sy)) - y });
  }
  const size = image.getSize(), output = fit(size.width, size.height, args.scale);
  if (size.width !== output.width || size.height !== output.height) image = image.resize(output);
  const jpeg = image.toJPEG(85);
  if (jpeg.length > 4 * 1024 * 1024) throw new Error("Browser screenshot exceeds 4 MiB");
  // A standalone crop describes the full frame but doesn't establish a
  // reference for clicks outside the area the model has seen.
  if (captured.mask === "whole") delete tab.frame;
  else if (!region) tab.frame = { ...before, frameWidth, frameHeight };
  const info = { tabId: tab.snapshot.id, frameWidth, frameHeight, imageWidth: output.width, imageHeight: output.height,
    region, mask: captured.mask };
  return { content: [{ type: "image", mimeType: "image/jpeg", data: jpeg.toString("base64") }, { type: "text", text: JSON.stringify(info) }] };
}
