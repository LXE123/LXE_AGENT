import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import type { BrowserInput } from "../gateway/browser-tools";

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
function pageOperation(name: string, args: BrowserInput, revision: number, prefix: string, point?: [number, number]) {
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
    if (nodes.size >= 8000) nodes.delete(nodes.keys().next().value!);
    nodes.set(id, new WeakRef(element));
    return id;
  }
  function visible(el: Element) {
    return el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest("[inert],[aria-hidden=true]");
  }
  function resolve(ref: string) {
    const el = nodes.get(ref)?.deref();
    if (!el?.isConnected || el.ownerDocument !== document || !visible(el)) throw new Error("Stale or invisible reference. Read the current page again.");
    return el;
  }
  function describe(root: Element) {
    const query = args.query?.trim().toLowerCase();
    const max = args.max_chars ?? 12000;
    const matches: { score: number; line: string }[] = [];
    let length = 0, visited = 0, truncated = false;
    const lines: string[] = [];
    const clean = (s: string) => s.replace(/\s+/g, " ").trim();
    function write(line: string) {
      const room = max - length;
      if (line.length > room) truncated = true;
      if (room > 0) lines.push(line.slice(0, room));
      length += line.length + 1;
    }
    function walk(el: Element, depth: number) {
      if (++visited > 20000 || matches.length >= 200 || length >= max) truncated = true;
      if (depth > (args.depth ?? 64) || truncated) return;
      if (el.matches("script,style,noscript,template,[hidden],[inert],[aria-hidden=true]")) return;
      if (!visible(el) && getComputedStyle(el).display !== "contents") return;
      const control = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
      const atomic = control || el.matches("a,button,img,[role=button],[role=link],h1,h2,h3,h4,h5,h6");
      const role = el.getAttribute("role") || (el instanceof HTMLInputElement ? el.type : el.localName);
      const label = el.getAttribute("aria-label") || (control && el.labels?.[0]?.textContent) || el.getAttribute("alt")
        || el.getAttribute("placeholder") || el.getAttribute("title") || "";
      const checked = el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type) ? (el.checked ? " checked" : " unchecked") : "";
      const state = checked + (el.matches(":disabled,[aria-disabled=true]") ? " disabled" : "");
      const direct = Array.from(el.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join(" ");
      const text = clean(atomic && !control && el instanceof HTMLElement ? el.innerText : control ? "" : direct);
      const options = el instanceof HTMLSelectElement ? Array.from(el.options).slice(0, 40).map(o => o.label).join(" | ") : "";
      const detail = clean([label, text, options].filter(Boolean).join(" "));
      const interactive = atomic || el.matches("[role],[tabindex],[contenteditable],summary");
      if ((interactive || detail) && (!query || (role + " " + detail).toLowerCase().includes(query))) {
        const indent = "  ".repeat(Math.min(8, depth));
        if (args.mode === "text") { if (detail) write(detail); }
        else {
          const line = indent + "[" + identify(el) + "] " + role + state + " " + (query ? detail.slice(0, 400) : detail);
          if (query) {
            const exact = [role, label, text].some(value => value.trim().toLowerCase() === query);
            matches.push({ line, score: Number(exact) * 2 + Number(interactive) });
          } else write(line);
        }
      }
      if (!control && (!atomic || el.querySelector("a,button,input,select,textarea,[role],[tabindex]"))) {
        for (const child of Array.from(el.children)) {
          if (truncated) break;
          walk(child, depth + 1);
        }
      }
    }
    walk(root, 0);
    if (matches.length > 20) truncated = true;
    for (const match of matches.sort((a, b) => b.score - a.score).slice(0, 20)) write(match.line);
    return { content: lines.join("\n"), truncated };
  }
  try {
    const element = args.ref ? resolve(args.ref) : undefined;
    if (name === "read_page" || name === "find") return describe(element ?? document.body ?? document.documentElement);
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
        if (element && document.activeElement !== element) throw new Error("Could not focus element for keyboard input");
        let focused = document.activeElement;
        while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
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
      if (element && (!hit || !element.contains(hit))) {
        return { covered: true, error: "Element is covered. Read the page again." };
      }
      guard(hit);
      while (hit?.shadowRoot) {
        const child: Element | null = hit.shadowRoot.elementFromPoint(...point);
        if (!child || child === hit) break;
        guard(child);
        hit = child;
      }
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
  const code = `(${pageOperation.toString()})(...${data})`;
  const result = await wc.executeJavaScriptInIsolatedWorld(1004, [{ code }]);
  if (result?.covered) throw new CoveredTarget(result.error);
  if (result?.error) throw new Error(result.error);
  return result;
}
