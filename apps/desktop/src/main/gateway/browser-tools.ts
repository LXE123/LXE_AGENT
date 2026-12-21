import type { Tool } from "@modelcontextprotocol/server";

const tabId = { type: "string", maxLength: 160, description: "ID from tabs_context. Defaults to this conversation's selected browser tab." };
const url = { type: "string", maxLength: 8192, description: "HTTP or HTTPS URL without credentials" };
const ref = { type: "string", maxLength: 100, description: "Element reference from read_page or find on this tab and document" };
const maxChars = { type: "integer", minimum: 1, maximum: 200_000, description: "Character limit, default 50000. Check truncated for omitted content." };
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
  tool("tabs_context", "List this conversation's sidebar browser tabs, selection, visibility, page state and whether they can be closed.", {}),
  tool("tabs_create", "Create a sidebar tab in this chat. Pass background=true to leave the current view untouched.",
    { url, background: { type: "boolean" } }),
  tool("tabs_select", "Select or resume a tab in this chat. Keeps a collapsed sidebar closed unless handoff is true. Check paneState before asking the user to act.",
    { tabId, handoff: { type: "boolean", description: "Ask to show the page for the user to see or use, even if selected. Never switches conversations or raises the window." } }, ["tabId"]),
  tool("tabs_close", "Close an agent-created tab in this chat.", { tabId }, ["tabId"]),
  tool("resize_window", "Emulate a viewport in one tab. Use mobile (375x812), tablet (768x1024), desktop (restore responsive sizing), or both width and height in CSS pixels. Widths below 768 emulate Android Chrome and touch capability. Reload explicitly for load-time checks. colorScheme sets prefers-color-scheme independently.",
    { tabId, preset: { enum: ["mobile", "tablet", "desktop"] },
      width: { type: "number", minimum: 1, maximum: 9999 }, height: { type: "number", minimum: 1, maximum: 9999 },
      colorScheme: { enum: ["light", "dark"] } }),
  tool("navigate", "Open a URL in a tab (creates one if none exist), or use back, forward or reload.",
    { tabId, url: { ...url, description: "HTTP(S) URL, back, forward or reload" } }, ["url"]),
  tool("get_page_text", "Extract visible article or main text, falling back to the document body. Returns title, URL, source element, text and truncation status.",
    { tabId, max_chars: maxChars }),
  tool("read_page", "Read the main document as a tree of roles, names, states and element refs. Use ref_id to limit the tree to one element and its descendants.",
    { tabId, ref_id: ref, filter: { enum: ["all", "interactive"], description: "Default all. Interactive shows controls in the viewport, or throughout the specified subtree." },
      depth: { type: "integer", minimum: 0, maximum: 100, description: "Maximum depth from the root (0), default 15." }, max_chars: maxChars }),
  tool("find", "Find up to 20 elements by case-insensitive substring of role, name or text, including offscreen elements. Returns the same refs as read_page.",
    { tabId, query: { type: "string", maxLength: 256 } }, ["query"]),
  tool("computer", "Interact with this tab. Clicks, hover and scroll take either ref or coordinate. Use scroll_to for a ref. " +
    "Coordinates use the full frame reported by the last screenshot, even when scaled. Retake after navigation, page zoom or significant resizing. " +
    "type inserts text, key sends a sequence. Both can focus a ref. zoom returns a crop without changing the page.",
    { tabId, action: { enum: [...actions] }, ref,
      coordinate: numbers(2, "[x, y] in the screenshot frame. For left_click_drag this is the endpoint."),
      start_coordinate: numbers(2, "Start [x, y] for left_click_drag."),
      region: numbers(4, "zoom rectangle [left, top, right, bottom] in the full viewport image frame. No prior screenshot required for zoom."),
      scale: { type: "number", minimum: 0.1, maximum: 1, description: "Image scale for screenshot and zoom. Default 1." },
      text: { type: "string", maxLength: 8192, description: "Text to insert or space-separated keys, e.g. Shift+Tab Enter, F1 through F12, KP_Enter, Ctrl+Shift+Left or punctuation. Clipboard and app shortcuts are unavailable." },
      modifiers: { type: "string", maxLength: 64, description: "Click modifiers joined with +, e.g. ctrl+shift, cmd or alt." },
      repeat: { type: "integer", minimum: 1, maximum: 100, description: "Repeat a key sequence. At most 100 total keystrokes." },
      scroll_direction: { enum: ["up", "down", "left", "right"] },
      scroll_amount: { type: "number", minimum: 1, maximum: 10, description: "Wheel ticks, default 3." },
      duration: { type: "number", minimum: 0, maximum: 30, description: "Fixed wait in seconds (default 1, max 10). With conditions, a positive timeout (default and max 30)." },
      until_text: { type: "string", maxLength: 200, description: "Wait for this text in the main document, ignoring case and whitespace differences. Excludes frames and field values." },
      until_text_gone: { type: "string", maxLength: 200, description: "Wait for this text to disappear. If never observed, returns never_seen." },
      until_url: { type: "string", maxLength: 200, description: "Wait for this case-sensitive substring in the tab URL. All supplied conditions must hold together." },
    }, ["action"]),
  tool("form_input", "Replace a text field or select an option by value or label. Pass a boolean for checkboxes. No passwords or file inputs.",
    { tabId, ref, value: { type: ["string", "boolean"], maxLength: 8192 } }, ["ref", "value"]),
  tool("javascript_tool", "Run JavaScript in the current HTTP(S) page's main frame. Can read and modify the page and make signed-in requests.",
    { tabId, action: { enum: ["javascript_exec"] },
      text: { type: "string", maxLength: 32000,
        description: "Page JavaScript supports top-level await. The last expression is automatically returned and serialized as JSON. " +
          "For example, end with `window.myData.value` or `await fetch(url).then(r => r.json())`." },
    }, ["action", "text"]),
  tool("read_console_messages", "Read recent main-page console messages, uncaught exceptions and browser diagnostics. Reads do not clear the log.",
    { tabId, onlyErrors: { type: "boolean", description: "Only errors (including failed assertions), default false." },
      pattern: { type: "string", maxLength: 2048, description: "Case-sensitive literal substring of the redacted message." },
      limit: { type: "integer", minimum: 1, maximum: 200, description: "Latest matches, oldest first. Default 50." } }),
  tool("read_network_requests", "List recent main-frame HTTP(S) requests, including cross-origin summaries. Pass a requestId instead to read a completed same-origin text response without sending the request again.",
    { tabId, urlPattern: { type: "string", maxLength: 2048, description: "Literal substring of the displayed, redacted URL." },
      requestId: { type: "string", maxLength: 128, description: "ID from a listing on this tab. Returns up to 10000 characters." },
      limit: { type: "integer", minimum: 1, maximum: 500, description: "Most recent matching entries, default 50." } }),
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
