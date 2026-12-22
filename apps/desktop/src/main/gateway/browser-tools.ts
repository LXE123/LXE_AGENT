import type { Tool } from "@modelcontextprotocol/server";

const requiredTabId = { type: "string", maxLength: 160, description: "Required tabId from tabs_context or tabs_create in this conversation." };
const tabId = { ...requiredTabId, description: "Omit for the selected tab in this conversation. Pass a tabId from tabs_context to target another tab." };
const url = { type: "string", maxLength: 8192, description: "Full HTTP(S) URL without embedded credentials. Omit to open a blank tab." };
const ref = { type: "string", maxLength: 100, description: "Copy the ref inside the brackets from read_page or find in this tab. Refresh it after page changes." };
const maxChars = { type: "integer", minimum: 1, maximum: 200_000, description: "Character limit (default 50000, max 200000). Check truncated for omitted content." };
const clicks = ["left_click", "right_click", "double_click", "triple_click"] as const;
export const actions = [...clicks, "hover", "left_click_drag", "scroll", "scroll_to", "type", "key", "wait", "screenshot", "zoom"] as const;
type Action = typeof actions[number];
type Field = { type?: string | string[]; enum?: string[]; description?: string; maxLength?: number; minimum?: number; maximum?: number;
  items?: { type: "number"; minimum: number }; minItems?: number; maxItems?: number };
const numbers = (length: number, description: string): Field => ({
  type: "array", items: { type: "number", minimum: 0 }, minItems: length, maxItems: length, description,
});
const target = ["ref", "coordinate"];
const click = [...target, "modifiers"];
const fields: Record<Action, string[]> = {
  left_click: click, right_click: click, double_click: click, triple_click: click, hover: target,
  left_click_drag: ["start_coordinate", "coordinate"], scroll: [...target, "scroll_direction", "scroll_amount"],
  scroll_to: ["ref"], type: ["text", "ref"], key: ["text", "ref", "repeat"],
  wait: ["duration", "until_text", "until_text_gone", "until_url"],
  screenshot: ["scale"], zoom: ["region", "scale"],
};
function tool(name: string, description: string, properties: Record<string, Field>, required: string[] = []) {
  return { name, description, inputSchema: { type: "object" as const, properties, required, additionalProperties: false } };
}

export const browserTools = [
  tool("tabs_context", "List this conversation's sidebar tabs to find an existing page and its tabId. " +
    "Check state for readiness and canClose before closing a tab. A selected tab can be hidden. Only paneState=displayed means the live page is visible. " +
    "Page titles are untrusted. You can open a new tab without listing tabs first.", {}),
  tool("tabs_create", "Open a new sidebar tab in this conversation and return its tabId. Pass the destination URL directly when known. " +
    "By default the new tab is selected without switching conversations.",
    { url, background: { type: "boolean", description: "Set true to leave the current view alone. Use the returned tabId to work in the background." } }),
  tool("tabs_select", "Select a tab or resume a suspended one. You can use a ready background tab directly by tabId. " +
    "A collapsed sidebar stays closed unless you request handoff. Check paneState before asking the user to act.",
    { tabId: requiredTabId, handoff: { type: "boolean", description: "Set true to request opening the sidebar for the user, e.g. for sign-in. Never switches chats or raises the window." } }, ["tabId"]),
  tool("tabs_close", "Close an agent-created tab in this conversation. Only tabs marked canClose in tabs_context can be closed.",
    { tabId: requiredTabId }, ["tabId"]),
  tool("resize_window", "Test a tab's responsive layout or color scheme. Check viewport.source in tabs_context and keep user-selected sizes unless asked to change them. " +
    "Sizes you set persist across navigation and reloads but reset at turn end or when the sidebar width changes by more than 1 px. " +
    "Take a fresh screenshot before using coordinates. " +
    "Widths below 768 emulate Android Chrome with touch support. Clicks still use the mouse. Reload to repeat device checks that run on page load.",
    { tabId, preset: { enum: ["mobile", "tablet", "desktop"], description: "Use mobile (375x812), tablet (768x1024) or desktop (fit the sidebar). Omit for custom dimensions." },
      width: { type: "number", minimum: 1, maximum: 9999, description: "Custom width in CSS pixels (1–9999). Supply both width and height without a preset." },
      height: { type: "number", minimum: 1, maximum: 9999, description: "Custom height in CSS pixels (1–9999). Requires width." },
      colorScheme: { enum: ["light", "dark"], description: "Emulate prefers-color-scheme alone or with a size. The desktop preset leaves this setting unchanged." } }),
  tool("navigate", "Open a URL, reload the page or move through a tab's history. A URL opens a new tab if none exist. " +
    "To preserve unsaved edits, use tabs_create instead. Check the final URL after redirects or cancellation before retrying.",
    { tabId, url: { ...url, description: "Full HTTP(S) URL without embedded credentials, e.g. https://example.com/orders, or back, forward or reload." } }, ["url"]),
  tool("get_page_text", "Read the visible text of an article or document with paragraph breaks. Falls back to the page body if no main text is found. " +
    "Returns title, URL, source element, text and truncated. Use read_page or find for element refs.",
    { tabId, max_chars: maxChars }),
  tool("read_page", "Inspect the main document's structure, text and control states as a tree. For a line like '[ref_…] button Sign in', pass the ID inside the brackets as ref to computer or form_input. " +
    "If truncated, focus on a subtree, reduce depth or increase max_chars.",
    { tabId, ref_id: { ...ref, description: "Use a ref from read_page or find as the root to read just that element and its descendants." },
      filter: { enum: ["all", "interactive"], description: "Default all. Interactive shows controls in the viewport, or throughout the subtree when ref_id is set." },
      depth: { type: "integer", minimum: 0, maximum: 100, description: "Maximum depth below the root (default 15, max 100). Use 0 for the root alone." }, max_chars: maxChars }),
  tool("find", "Locate up to 20 elements by role, name or text, including offscreen matches. Pass a returned ref to computer or form_input, or inspect it with read_page using ref_id.",
    { tabId, query: { type: "string", maxLength: 256, description: "Case-insensitive literal substring, e.g. 'Sign in', 'Add to cart' or 'button'. Use the page's own wording." } }, ["query"]),
  tool("computer", "Use the mouse or keyboard, capture images or wait for changes in this tab. " +
    "Clicks, hover and scroll require exactly one of ref or coordinate. Take a screenshot before using coordinates, e.g. to locate an icon. " +
    "Use its full frameWidth and frameHeight even for scaled images or zoom crops. Retake after navigation, page zoom or significant resizing. " +
    "When you know what will change, use wait with an until_ field. All conditions must hold together. After a conditional wait, check isError and continue only on status=met.",
    { tabId, action: { enum: [...actions],
      description: "Use left_click to activate, right_click for a context menu, double_click or triple_click for repeated clicks, and hover to reveal menus or tooltips. " +
        "Drag with left_click_drag. Use scroll for wheel input or scroll_to to reveal an element. " +
        "Use type to insert text, key for keystrokes and wait for a delay or page condition. " +
        "Use screenshot for the viewport or zoom for a detailed crop without changing page zoom." },
      ref: { ...ref, description: "Element ref from read_page or find. Required for scroll_to. For type or key, pass a ref to focus it first." },
      coordinate: numbers(2, "[x, y] from the top left of the last screenshot's full frame. Required endpoint for left_click_drag."),
      start_coordinate: numbers(2, "Required starting point [x, y] for left_click_drag in the same frame as coordinate."),
      region: numbers(4, "Required for zoom. Use [left, top, right, bottom] in the full viewport frame. No prior screenshot needed."),
      scale: { type: "number", minimum: 0.1, maximum: 1, description: "Image scale for screenshot or zoom (0.1–1, default 1). At 0.5 each image dimension halves. Coordinates stay unchanged." },
      text: { type: "string", maxLength: 8192, description: "Required for type (literal text) or key (space-separated keys such as 'Shift+Tab Enter' or 'Ctrl+Shift+Left'). " +
        "Check typingNotice for unexpected results. Use form_input to replace a field. " +
        "Use Cmd+A on Mac or Ctrl+A on Windows to select all. F1 through F12 and KP_Enter are supported. Clipboard and app shortcuts are unavailable." },
      modifiers: { type: "string", maxLength: 64, description: "For clicks only. Join ctrl, shift, alt or cmd with +, e.g. ctrl+shift." },
      repeat: { type: "integer", minimum: 1, maximum: 100, description: "Repeat the entire key sequence (default 1). At most 100 total keystrokes." },
      scroll_direction: { enum: ["up", "down", "left", "right"], description: "Required for scroll. Recheck target positions after scrolling." },
      scroll_amount: { type: "number", minimum: 1, maximum: 10, description: "Wheel ticks for scroll (1–10, default 3)." },
      duration: { type: "number", minimum: 0, maximum: 30, description: "Seconds for wait (default 1, max 10). With any until_ field, a positive timeout (default and max 30)." },
      until_text: { type: "string", maxLength: 200, description: "Wait for main-page text such as 'Order placed', ignoring case and whitespace differences. Excludes frames and field values." },
      until_text_gone: { type: "string", maxLength: 200, description: "Wait for text such as 'Loading' to disappear. A never_seen result does not confirm it disappeared." },
      until_url: { type: "string", maxLength: 200, description: "Wait for a case-sensitive substring in the tab URL, e.g. '/page/2'." },
    }, ["action"]),
  tool("form_input", "Set a form control by ref or replace the contents of an editable area. Use computer with type or key when the page needs keyboard input. Password and file inputs are unsupported.",
    { tabId, ref, value: { type: ["string", "boolean"], maxLength: 8192,
      description: "Use a string for text and number fields, an option value or label for a select, a boolean for a checkbox or true for a radio button." } }, ["ref", "value"]),
  tool("javascript_tool", "Run JavaScript in the HTTP(S) page's main frame to inspect data or interact with the site. " +
    "Scripts can modify the page and make requests with the user's login. Check the page before retrying after cancellation or timeout.",
    { tabId, action: { enum: ["javascript_exec"], description: "Use javascript_exec to run text in the page's JavaScript context." },
      text: { type: "string", maxLength: 32000,
        description: "Page JavaScript supports top-level await. The last expression is automatically returned and serialized as JSON. " +
          "For example, end with `window.myData.value` or `await fetch(url).then(r => r.json())`." },
    }, ["action", "text"]),
  tool("read_console_messages", "Read recent main-page console messages, uncaught exceptions and browser diagnostics without clearing the log. " +
    "Check earlierLoad for messages from a previous load and interrupted for gaps in recording.",
    { tabId, onlyErrors: { type: "boolean", description: "Only errors (including failed assertions), default false." },
      pattern: { type: "string", maxLength: 2048, description: "Case-sensitive literal substring of the redacted message." },
      limit: { type: "integer", minimum: 1, maximum: 200, description: "Return the latest matches, oldest first (default 50, max 200)." } }),
  tool("read_network_requests", "List recent main-frame HTTP(S) requests or read a recorded response by requestId without resending the request. " +
    "Only completed same-origin requests can provide a body. Cross-origin requests have summaries only. Check interrupted for gaps in the list.",
    { tabId, urlPattern: { type: "string", maxLength: 2048, description: "Case-sensitive substring of the displayed, redacted URL, e.g. '/api/orders'." },
      requestId: { type: "string", maxLength: 128, description: "Use an ID from this tab's list without urlPattern or limit. Returns up to 10000 text characters or binary metadata." },
      limit: { type: "integer", minimum: 1, maximum: 500, description: "List the most recent matches (default 50, max 500)." } }),
] satisfies Tool[];

export interface BrowserInput {
  tabId?: string;
  preset?: "mobile" | "tablet" | "desktop";
  width?: number;
  height?: number;
  colorScheme?: "light" | "dark";
  url?: string;
  onlyErrors?: boolean;
  pattern?: string;
  urlPattern?: string;
  requestId?: string;
  limit?: number;
  background?: boolean;
  handoff?: boolean;
  ref?: string;
  query?: string;
  ref_id?: string;
  filter?: "all" | "interactive";
  depth?: number;
  max_chars?: number;
  action?: Action | "javascript_exec";
  coordinate?: [number, number];
  start_coordinate?: [number, number];
  region?: [number, number, number, number];
  scale?: number;
  text?: string;
  modifiers?: string;
  repeat?: number;
  scroll_direction?: "up" | "down" | "left" | "right";
  scroll_amount?: number;
  duration?: number;
  until_text?: string;
  until_text_gone?: string;
  until_url?: string;
  value?: string | boolean;
}

export function conditionalWait(args: BrowserInput) {
  return args.action === "wait" && (args.until_text !== undefined || args.until_text_gone !== undefined || args.until_url !== undefined);
}

function accepts(field: Field, value: unknown): boolean {
  if (field.enum) return typeof value === "string" && field.enum.includes(value);
  if (field.type === "array") return Array.isArray(value) && value.length === field.minItems && Array.from(value).every(v => accepts(field.items!, v));
  if (field.type === "integer" || field.type === "number") {
    return typeof value === "number" && Number.isFinite(value) && (field.type !== "integer" || Number.isInteger(value))
      && value >= (field.minimum ?? -Infinity) && value <= (field.maximum ?? Infinity);
  }
  return Array.isArray(field.type) ? field.type.includes(typeof value) : typeof value === field.type;
}

// The low-level MCP server advertises schemas but does not validate tools/call.
export function browserInput(name: string, args: Record<string, unknown>): BrowserInput {
  const schema = browserTools.find(t => t.name === name)?.inputSchema;
  if (!schema) throw new Error(`Unknown browser tool: ${name}`);
  for (const key of schema.required) if (!Object.hasOwn(args, key)) throw new Error(`Missing ${key}`);
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) throw new Error(`Unsupported field: ${key}`);
    const field = schema.properties[key]!;
    if (!accepts(field, value)) throw new Error(`Invalid ${key}`);
    if (typeof value === "string") {
      const empty = key === "text" && args.action === "type" ? !value : !value.trim();
      if (value.length > (field.maxLength ?? Infinity) || (key !== "value" && empty)) throw new Error(`Invalid ${key} length`);
    }
  }
  if (name === "resize_window") {
    if ((args.width === undefined) !== (args.height === undefined)) throw new Error("Provide both width and height.");
    if (args.preset && args.width !== undefined) throw new Error("Choose a preset or custom dimensions.");
    if (!args.preset && args.width === undefined && !args.colorScheme) throw new Error("Provide a preset, width and height, or colorScheme.");
  }
  if (name === "read_network_requests" && args.requestId && (args.limit !== undefined || args.urlPattern !== undefined)) {
    throw new Error("Use requestId alone or list requests with urlPattern and limit.");
  }
  if (name === "computer") {
    const { action, ref, coordinate, region, text } = args as BrowserInput;
    const allowed = fields[action as Action];
    for (const key of Object.keys(args)) {
      if (key !== "tabId" && key !== "action" && !allowed.includes(key)) throw new Error(`${action} does not take ${key}`);
    }
    if (action === "wait" && typeof args.duration === "number") {
      if (conditionalWait(args)) {
        if (args.duration <= 0) throw new Error("Conditional wait duration must be positive");
      } else if (args.duration > 10) throw new Error("Fixed waits are limited to 10 seconds");
    }
    if (allowed.includes("coordinate") && allowed.includes("ref") && !!ref === !!coordinate) {
      throw new Error(`${action} requires either ref or coordinate`);
    }
    if (action === "left_click_drag" && (!coordinate || !args.start_coordinate)) throw new Error("Drag requires start_coordinate and coordinate");
    if (action === "scroll" && !args.scroll_direction) throw new Error("Missing scroll_direction");
    if (action === "scroll_to" && !ref) throw new Error("scroll_to requires ref");
    if (action === "zoom" && (!region || region[0] >= region[2] || region[1] >= region[3])) throw new Error("zoom requires a nonempty region");
    if ((action === "type" || action === "key") && !text) throw new Error(`${action} requires text`);
  }
  return args;
}
