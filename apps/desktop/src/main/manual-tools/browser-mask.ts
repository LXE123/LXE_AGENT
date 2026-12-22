import { nativeImage, type NativeImage, type WebContents } from "electron";
import { interruptible } from "./browser-page";

type Box = [left: number, top: number, right: number, bottom: number];
type Regions = Box[] | null;

// Shared by screenshot, script-result and console inspections in the isolated world.
// Remember password fields even if a "show password" button changes their type.
function fieldDetector() {
  const state = globalThis as typeof globalThis & { protectedFields?: WeakSet<Element> };
  const protectedFields = state.protectedFields ??= new WeakSet<Element>();
  // Unlabelled card fields may look like order numbers. Use the checksum
  // only as a fallback, never to unmask a field identified by its label.
  function looksLikeCard(value: string) {
    if (value.length > 64) return false;
    const digits = value.normalize("NFKC").replace(/[\s\p{Cf}-]/gu, "");
    if (!/^\d{13,19}$/.test(digits)) return false;
    let total = 0;
    for (let i = digits.length - 1; i >= 0; i--) {
      const digit = Number(digits[i]);
      const n = (digits.length - i) % 2 ? digit : digit * 2;
      total += n > 9 ? n - 9 : n;
    }
    return total % 10 === 0;
  }
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  return (el: Field) => {
    if (el.type === "password") protectedFields.add(el);
    if (!el.value || /^(hidden|checkbox|radio|submit|button|reset|image)$/.test(el.type)) return false;
    if (protectedFields.has(el)) return true;
    const style = getComputedStyle(el);
    const security = style.getPropertyValue("-webkit-text-security");
    const label = [el.autocomplete, el.name, el.id, el.getAttribute("aria-label"), el.getAttribute("placeholder"),
      el.labels?.[0]?.textContent].join(" ");
    if ((security && security !== "none") || /text-security/i.test(style.fontFamily)) {
      protectedFields.add(el);
      return true;
    }
    const codeCell = el.getAttribute("maxlength") === "1" && /^\d$/.test(el.value);
    return codeCell || /password|passcode|one.?time.?code|verification.?code|security.?code|\botp|\bpin\b|cvv|cvc|cc-(number|csc|exp)|card.?number|\bssn\b|密码|验证码|卡号|安全码/i.test(label)
      || looksLikeCard(el.value) || /^\d{3}-\d{2}-\d{4}$/.test(el.value.trim());
  };
}

function collectRegions(sensitive: ReturnType<typeof fieldDetector>): Regions {
  const regions: Box[] = [];
  const viewport = window.visualViewport;
  // On mobile pages without a viewport meta tag Chromium already expands
  // the CSS layout viewport. On desktop include the scrollbar in the bitmap.
  const scale = viewport?.scale ?? 1;
  const width = viewport && scale < 1 ? viewport.width : innerWidth / scale;
  const height = viewport && scale < 1 ? viewport.height : innerHeight / scale;
  if (!width || !height) return null;
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  function cover(x: number, y: number, w: number, h: number) {
    if (w > 0 && h > 0 && x < width && y < height && x + w > 0 && y + h > 0) {
      regions.push([(x - 3) / width, (y - 3) / height, (x + w + 3) / width, (y + h + 3) / height]);
    }
  }
  let frames = 0;
  function visit(root: Document | ShadowRoot, x: number, y: number, depth: number): boolean {
    if (depth > 32 || root.querySelector(":active-view-transition")) return false;
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot && !visit(el.shadowRoot, x, y, depth + 1)) return false;
      if (el.matches("input,textarea,select") && sensitive(el as Field)) {
        const r = el.getBoundingClientRect();
        cover(x + r.left, y + r.top, r.width, r.height);
      }
      if (el.matches("iframe,frame,object,embed")) {
        const frame = el as HTMLIFrameElement;
        const r = frame.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (++frames > 64) return false;
        const doc = frame.contentDocument;
        // Unreadable or transformed subframes cannot be mapped reliably.
        if (!doc?.documentElement || !doc.defaultView || Math.abs(r.width - frame.offsetWidth) > 1 ||
            Math.abs(r.height - frame.offsetHeight) > 1 || getComputedStyle(frame).transform !== "none") {
          cover(x + r.left, y + r.top, r.width, r.height);
        } else {
          const style = getComputedStyle(frame);
          if (!visit(doc, x + r.left + frame.clientLeft + parseFloat(style.paddingLeft),
            y + r.top + frame.clientTop + parseFloat(style.paddingTop), depth + 1)) return false;
        }
      }
      if (regions.length > 200) return false;
    }
    return true;
  }
  return visit(document, -(viewport?.offsetLeft ?? 0), -(viewport?.offsetTop ?? 0), 0) ? regions : null;
}

function collectValues(sensitive: ReturnType<typeof fieldDetector>) {
  const values = new Set<string>();
  let length = 0;
  function add(value: string) {
    // Short codes and individual OTP cells still need screenshot coverage.
    // Never use them as global substitutions in scripts or console history.
    if (value.length < 6 || values.has(value)) return;
    values.add(value);
    length += value.length;
    if (length > 32000 || values.size > 256) throw new Error("Sensitive value inspection limit exceeded");
  }
  function visit(root: Document | ShadowRoot, depth: number) {
    if (depth > 32) throw new Error("Sensitive field nesting limit exceeded");
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) visit(el.shadowRoot, depth + 1);
      if (el.matches("input,textarea,select")) {
        const field = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        if (sensitive(field)) add(field.value);
      }
      if (el.matches("iframe,frame,object")) {
        const doc = (el as HTMLIFrameElement).contentDocument;
        if (doc) visit(doc, depth + 1);
      }
    }
  }
  visit(document, 0);
  return [...values];
}

const inspectionCode = (fn: typeof collectRegions | typeof collectValues) => `(${fn.toString()})((${fieldDetector.toString()})())`;
const code = inspectionCode(collectRegions);
const valueCode = inspectionCode(collectValues);

// Keep these samples local to one tool call. Never include them in diagnostics.
export function sensitiveValues(wc: WebContents, signal: AbortSignal): Promise<string[]> {
  signal.throwIfAborted();
  return interruptible(wc.executeJavaScriptInIsolatedWorld(1004, [{ code: valueCode }]), signal);
}

// A moving field can land between the two samples. Mask the whole viewport
// if the reports disagree, and never forward uninspected pixels on failure.
export async function captureMasked(wc: WebContents, signal: AbortSignal, capture = () => wc.capturePage()) {
  const inspect = (): Promise<Regions> => {
    signal.throwIfAborted();
    return interruptible(wc.executeJavaScriptInIsolatedWorld(1004, [{ code }]), signal);
  };
  const before = await inspect();
  signal.throwIfAborted();
  const image = await interruptible(capture(), signal);
  const after = await inspect();
  const stable = before && after && JSON.stringify(before) === JSON.stringify(after);
  if (!stable) return { image: mask(image, [[0, 0, 1, 1]]), mask: "whole" };
  return { image: before.length ? mask(image, before) : image, mask: before.length ? "boxes" : "none" };
}

function mask(image: NativeImage, rects: Box[]) {
  const { width, height } = image.getSize(), pixels = image.toBitmap();
  if (!width || !height || pixels.length !== width * height * 4) throw new Error("Invalid bitmap for browser screenshot masking");
  const grey = Buffer.from([96, 96, 96, 255]);
  for (const [x0, y0, x1, y1] of rects) {
    const left = Math.max(0, Math.floor(x0 * width)), right = Math.min(width, Math.ceil(x1 * width));
    const top = Math.max(0, Math.floor(y0 * height)), bottom = Math.min(height, Math.ceil(y1 * height));
    for (let y = top; y < bottom; y++) pixels.fill(grey, (y * width + left) * 4, (y * width + right) * 4);
  }
  return nativeImage.createFromBitmap(pixels, { width, height });
}
