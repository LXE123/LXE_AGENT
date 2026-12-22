import type { BrowserInput } from "../gateway/browser-tools";

// These functions run in the guest's isolated world. Keep all runtime dependencies local.
export function getPageText(maxChars = 50_000) {
  if (!document.body) return { error: "The current document has no body to read." };
  // A hidden node's innerText can fall back to textContent, including non-rendered text.
  function rendered(el: HTMLElement) {
    return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  }
  let source = document.body, text = "";
  for (const selector of ["article", "main", '[class*="articleBody"]', '[role="main"]', "#content"]) {
    const el = document.querySelector(selector);
    if (!(el instanceof HTMLElement) || !rendered(el)) continue;
    const candidate = el.innerText.trim();
    if (candidate.length > text.length) {
      source = el;
      text = candidate;
    }
  }
  if (!text && rendered(source)) text = source.innerText.trim();
  text = text.replace(/\n{3,}/g, "\n\n");
  return {
    title: document.title.slice(0, 512), url: location.href, source: source.localName,
    text: text.slice(0, maxChars).replace(/[\uD800-\uDBFF]$/, ""), truncated: text.length > maxChars,
  };
}

export function readStructure(root: Element, args: BrowserInput, identify: (el: Element) => string, visible: (el: Element) => boolean) {
  const query = args.query?.trim().toLowerCase();
  const interactiveOnly = args.filter === "interactive";
  const max = args.max_chars ?? 50_000;
  const depthLimit = args.depth ?? 15;
  const roles: Record<string, string> = {
    nav: "navigation", header: "banner", footer: "contentinfo", aside: "complementary", img: "img",
    ul: "list", ol: "list", li: "listitem", tr: "row", td: "cell", th: "columnheader",
    summary: "button", textarea: "textbox", progress: "progressbar",
  };
  const controls = new Set([
    "button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox", "option",
    "menuitem", "menuitemcheckbox", "menuitemradio", "slider", "spinbutton", "switch", "tab", "treeitem",
  ]);
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();

  function roleOf(el: Element) {
    const role = el.getAttribute("role")?.trim().split(/\s+/)[0];
    if (role) return role;
    if (el instanceof HTMLInputElement) {
      switch (el.type) {
        case "checkbox": case "radio": return el.type;
        case "submit": case "button": case "reset": case "image": case "file": return "button";
        case "number": return "spinbutton";
        case "range": return "slider";
        case "search": return "searchbox";
        default: return "textbox";
      }
    }
    if (el instanceof HTMLSelectElement) return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (el.matches("a[href],area[href]")) return "link";
    if (/^h[1-6]$/.test(el.localName)) return "heading";
    return Object.hasOwn(roles, el.localName) ? roles[el.localName]! : el.localName;
  }

  function labelOf(el: Element) {
    // aria-labelledby may intentionally refer to a hidden label in the same tree.
    const scope = el.getRootNode() as Document | ShadowRoot;
    const labelled = el.getAttribute("aria-labelledby")?.split(/\s+/)
      .map(id => scope.getElementById(id)?.textContent).join(" ").trim();
    const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    const button = el instanceof HTMLInputElement && ["button", "submit", "reset"].includes(el.type);
    return clean(labelled || el.getAttribute("aria-label") || (field && el.labels?.[0]?.textContent)
      || el.getAttribute("alt") || (button && el.value) || el.getAttribute("placeholder") || el.getAttribute("title") || "");
  }

  function stateOf(el: Element) {
    const states: string[] = [];
    if (el instanceof HTMLInputElement) {
      if (el.type === "checkbox" || el.type === "radio") states.push(el.indeterminate ? "mixed" : el.checked ? "checked" : "unchecked");
      else states.push('type="' + el.type + '"');
    }
    if (el.matches(":disabled,[aria-disabled=true]")) states.push("disabled");
    if (el.matches("[readonly],[aria-readonly=true]")) states.push("readonly");
    if (el.matches("[required],[aria-required=true]")) states.push("required");
    if (el.matches("[aria-selected=true]")) states.push("selected");
    for (const key of ["checked", "pressed", "expanded"]) {
      const value = el.getAttribute("aria-" + key);
      if (value === "true" || value === "false" || value === "mixed") states.push(key + "=" + value);
    }
    if (el.localName === "summary") states.push(el.parentElement?.hasAttribute("open") ? "expanded" : "collapsed");
    if (/^h[1-6]$/.test(el.localName)) states.push("level=" + el.localName[1]);
    return states.join(" ");
  }

  const lines: string[] = [];
  const matches: { score: number; el: Element; text: string }[] = [];
  let length = 0, visited = 0, truncated = false;
  function write(el: Element, text: string, depth: number) {
    const prefix = "  ".repeat(depth) + "[" + identify(el) + "] ";
    const room = max - length - (lines.length ? 1 : 0);
    if (room < prefix.length + text.length) truncated = true;
    // Never return a partial reference at the end of a truncated tree.
    if (room <= prefix.length) return;
    const line = prefix + text.slice(0, room - prefix.length).replace(/[\uD800-\uDBFF]$/, "");
    length += line.length + (lines.length ? 1 : 0);
    lines.push(line);
  }
  function match(el: Element, line: string, term: string, exact: boolean, interactive: boolean) {
    const index = line.toLowerCase().indexOf(term);
    if (index < 0) return;
    // Keep matches near the end of a long paragraph useful without returning the whole paragraph.
    const start = Math.max(0, index - 72), end = start + 400;
    const text = (start ? "…" : "") + line.slice(start, end) + (end < line.length ? "…" : "");
    matches.push({ el, text, score: Number(exact) * 2 + Number(interactive) });
  }
  function inViewport(el: Element) {
    const r = el.getBoundingClientRect();
    return r.top < innerHeight && r.left < innerWidth && r.bottom > 0 && r.right > 0 && r.width > 0 && r.height > 0;
  }
  function walk(el: Element, depth: number, domDepth: number) {
    if (++visited > 20_000 || matches.length >= 200 || domDepth > 256) { truncated = true; return; }
    if (el.matches("script,style,noscript,template,[hidden],[inert],[aria-hidden=true]")) return;
    const shown = visible(el);
    if (!shown && getComputedStyle(el).display !== "contents") return;
    const role = roleOf(el);
    const interactive = controls.has(role)
      || el.matches("[onclick],[tabindex],[contenteditable]:not([contenteditable=false]),input,select,textarea,button,a[href]");
    const field = el.matches("input,select,textarea");
    const atomic = controls.has(role) || role === "heading" || el.localName === "img";
    let listed = false;
    if (shown && (!interactiveOnly || (interactive && (args.ref_id || inViewport(el))))) {
      const label = labelOf(el);
      const text = field ? "" : clean(atomic && el instanceof HTMLElement ? el.innerText :
        Array.from(el.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join(" "));
      const options = el instanceof HTMLSelectElement ? Array.from(el.options).slice(0, 40)
        .map(o => clean(o.label) + (o.selected ? " (selected)" : "")).join(" | ") : "";
      const detail = [label, text !== label && text, options].filter(Boolean).join(" ");
      if (detail || interactive || el.matches("[role],main,article,nav,aside,section,header,footer,form,table,ul,ol,li,dialog") || el === root) {
        listed = true;
        const line = [role, stateOf(el), detail].filter(Boolean).join(" ");
        if (!query) write(el, line, depth);
        else match(el, line, query, [role, label, text].some(value => value.toLowerCase() === query), interactive);
      }
    }
    if (truncated || field || depth >= depthLimit) return;
    if (atomic && !el.shadowRoot && !el.querySelector("a,button,input,select,textarea,[role],[tabindex]")) return;
    const children = el instanceof HTMLSlotElement && el.assignedNodes().length
      ? el.assignedElements() : (el.shadowRoot ?? el).children;
    for (const child of children) {
      // Presentation-only wrappers do not consume the caller's tree depth.
      walk(child, depth + Number(listed), domDepth + 1);
      if (truncated) break;
    }
  }
  walk(root, 0, 0);
  if (matches.length > 20) truncated = true;
  for (const match of matches.sort((a, b) => b.score - a.score).slice(0, 20)) write(match.el, match.text, 0);
  return { content: lines.join("\n"), truncated, viewport: { width: innerWidth, height: innerHeight } };
}
