import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import type { BrowserInput } from "../gateway/browser-tools";
import { getPageText, readStructure } from "./browser-reading";

export class CoveredTarget extends Error {}

// A guest can stop responding while a capture or isolated-world call is in flight.
export async function interruptible<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const abort = () => reject(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  try { return await Promise.race([promise, pending]); }
  finally { signal.removeEventListener("abort", abort); }
}

// Serialized into an isolated main-frame world. Only validated data crosses the boundary.
// The page cannot read or replace these maps, and a new document has a new global.
function pageOperation(describe: typeof readStructure | null, name: string, args: BrowserInput,
  revision: number, prefix: string, point?: [number, number]) {
  type Refs = { revision: number; ids: WeakMap<Element, string>; nodes: Map<string, WeakRef<Element>> };
  const world = globalThis as typeof globalThis & { browserRefs?: Refs };
  if (world.browserRefs?.revision !== revision) {
    world.browserRefs = { revision, ids: new WeakMap(), nodes: new Map() };
  }
  const { ids, nodes } = world.browserRefs;
  let sequence = 0;
  function identify(element: Element) {
    let id = ids.get(element);
    if (!id) {
      id = "ref_" + prefix + "_" + ++sequence;
      ids.set(element, id);
    }
    nodes.delete(id);
    if (nodes.size >= 8000) nodes.delete(nodes.keys().next().value!);
    nodes.set(id, new WeakRef(element));
    return id;
  }
  function visible(el: Element) {
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    for (;;) {
      if (el.closest("[inert],[aria-hidden=true]")) return false;
      const root = el.getRootNode();
      if (!(root instanceof ShadowRoot)) return true;
      el = root.host;
    }
  }
  function resolve(ref: string) {
    const el = nodes.get(ref)?.deref();
    if (!el?.isConnected || el.ownerDocument !== document || !visible(el)) throw new Error("Stale or invisible reference. Read the current page again.");
    return el;
  }
  try {
    if (describe) {
      const root = args.ref_id ? resolve(args.ref_id) : document.body ?? document.documentElement;
      return describe(root, args, identify, visible);
    }
    const element = args.ref ? resolve(args.ref) : undefined;
    if (args.action === "scroll_to" && element) {
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      return { ok: true };
    }
    const guard = (el: Element | null) => {
      if (!el || el.closest("iframe,frame,object,embed,:disabled,[aria-disabled=true],input[type=file],input[type=password]")
          || el.closest("label")?.control?.matches("input[type=file],input[type=password]")) {
        throw new Error("Unsupported field or disabled control");
      }
    };
    if (name === "computer") {
      if (element) {
        guard(element);
        element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      }
      if (args.action === "type" || args.action === "key") {
        if (element instanceof HTMLElement) element.focus({ preventScroll: true });
        let focused = document.activeElement;
        while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
        if (element && focused !== element) throw new Error("Could not focus element for keyboard input");
        guard(focused);
        if (args.action === "type" && (!(focused instanceof HTMLElement) || !(focused.isContentEditable ||
          focused.matches("textarea:not([readonly]),input:not([readonly]):is([type=text],[type=email],[type=url],[type=tel],[type=search],[type=number],:not([type]))")))) {
          throw new Error("Focus an editable text field before typing");
        }
        return { ok: true };
      }
      if (!point && element) {
        const r = element.getBoundingClientRect();
        const x0 = Math.max(0, r.left), y0 = Math.max(0, r.top);
        const x1 = Math.min(innerWidth, r.right), y1 = Math.min(innerHeight, r.bottom);
        if (x0 >= x1 || y0 >= y1) throw new Error("Element has no visible area");
        point = [(x0 + x1) / 2, (y0 + y1) / 2];
      }
      if (!point) throw new Error("Missing input target");
      let hit = document.elementFromPoint(...point);
      let onTarget = !element || element.contains(hit);
      while (hit?.shadowRoot) {
        guard(hit);
        const child: Element | null = hit.shadowRoot.elementFromPoint(...point);
        if (!child || child === hit) break;
        if (element?.contains(child)) onTarget = true;
        hit = child;
      }
      if (!onTarget) return { covered: true, error: "Element is covered. Read the page again." };
      guard(hit);
      return { point };
    }
    guard(element ?? null);
    if (!(element instanceof HTMLElement)) throw new Error("Unsupported field or disabled control");
    element.scrollIntoView({ block: "nearest", behavior: "instant" });
    if (element.matches("[readonly],[aria-readonly=true]")) throw new Error("Field is read-only");
    const value = args.value;
    if (element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type)) {
      if (typeof value !== "boolean" || (element.type === "radio" && !value)) throw new Error("Use a boolean for checkboxes or true for a radio button");
      if (element.checked !== value) element.click();
      if (element.checked !== value) throw new Error("Control rejected the requested state");
      return { ok: true };
    }
    if (typeof value !== "string") throw new Error("Expected a string for this field");
    if (element instanceof HTMLSelectElement) {
      const option = Array.from(element.options).find(o => !o.matches(":disabled") && (o.value === value || o.label === value));
      if (!option) throw new Error("No enabled option matches the value or label");
      element.selectedIndex = option.index;
    } else if (element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "number"].includes(element.type))) {
      element.value = value;
      if (element.value !== value) throw new Error("Field rejected the requested value");
    } else if (element.isContentEditable) element.textContent = value;
    else throw new Error("Unsupported field type");
    element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  } catch (error) {
    return { error: String(error) };
  }
}

export async function operatePage(wc: WebContents, name: string, args: BrowserInput, revision: number, point?: [number, number]) {
  const data = JSON.stringify([name, args, revision, randomUUID().slice(0, 12), point]);
  const describe = name === "read_page" || name === "find" ? readStructure.toString() : "null";
  const code = name === "get_page_text" ? `(${getPageText.toString()})(${JSON.stringify(args.max_chars)})`
    : `(${pageOperation.toString()})(${describe}, ...${data})`;
  const result = await wc.executeJavaScriptInIsolatedWorld(1004, [{ code }]);
  if (result?.covered) throw new CoveredTarget(result.error);
  if (result?.error) throw new Error(result.error);
  return result;
}
