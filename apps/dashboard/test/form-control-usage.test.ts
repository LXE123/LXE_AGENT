import { beforeAll, expect, test } from "bun:test";
import { isJsxAttribute, isJsxExpression, isJsxSpreadAttribute, isStringLiteralLikeNode } from "typescript/unstable/ast";
import { classStyleErrors, collectTagClasses, css, featureStyleErrors, tsx, visualSelectorErrors, walkJsxTags } from "./support/shared-component-styles";

const sharedStyles = "shared/ui/field.css";
const exemptTypes = new Set(["hidden", "file", "range"]);
const rawAllowList = {
  "desktop/shell.tsx": 1, // Settings sidebar search.
  "features/sessions/view.tsx": 1, // Conversation sidebar search.
  "features/sessions/user-questions.tsx": 1, // Option switches between radio and checkbox.
  "features/sessions/SelectionQuote.tsx": 1, // Embedded selection comment.
  "shared/ui/browser-toolbar.tsx": 1, // Browser address bar.
  "features/file-preview/DocumentViewer.tsx": 1, // Document view mode.
  "features/file-preview/PdfViewer.tsx": 1, // PDF toolbar page number.
  "features/file-preview/Zoom.tsx": 1, // Preview zoom presets.
};

const uses = { Field: 0, Input: 0, Select: 0, Textarea: 0 };
const choiceUses = { Checkbox: 0, CheckboxChip: 0, Switch: 0, SegmentedControl: 0 };
let menuUses = 0;
const menuClasses = new Set<string>();
const popoverClasses = new Set<string>();
const rawMenus: Record<string, number> = {};
const choiceClasses = new Set<string>();
const rawSwitches: string[] = [];
const pressedButtons: string[] = [];
const classNames = new Set<string>();
const raw: Record<string, number> = {};
beforeAll(async () => {
  await walkJsxTags((file, node) => {
    const tag = node.tagName.getText();
    if (Object.hasOwn(uses, tag)) {
      uses[tag as keyof typeof uses]++;
      collectTagClasses(node, classNames);
    }
    if (Object.hasOwn(choiceUses, tag)) {
      choiceUses[tag as keyof typeof choiceUses]++;
      collectTagClasses(node, choiceClasses);
    }
    if (tag === "Menu") menuUses++;
    const sharedMenu = file === "shared/ui/menu.tsx" || file === "shared/ui/popover.tsx";
    if (!sharedMenu) {
      if (["Menu", "MenuItem", "MenuItemRadio"].includes(tag)) collectTagClasses(node, menuClasses);
      if (tag === "Popover") collectTagClasses(node, popoverClasses);
    }
    for (const attr of node.attributes.properties) {
      if (!isJsxAttribute(attr)) continue;
      const name = attr.name.getText();
      const value = attr.initializer && isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer;
      const sharedHint = file === "shared/ui/tooltip.tsx" && value && isStringLiteralLikeNode(value) && value.text === "hint";
      if (!sharedMenu && ((name === "popover" && !sharedHint) ||
        (name === "role" && value && isStringLiteralLikeNode(value) && ["menu", "menuitem", "menuitemradio"].includes(value.text)))) {
        rawMenus[file] = (rawMenus[file] ?? 0) + 1;
      }
      if (file === "shared/ui/choice.tsx") continue;
      if (name === "role" && value && isStringLiteralLikeNode(value) && value.text === "switch") rawSwitches.push(file);
      if (tag === "button" && name === "aria-pressed") pressedButtons.push(file);
    }
    if (file === "shared/ui/field.tsx" || file === "shared/ui/choice.tsx" || !["input", "select", "textarea"].includes(tag)) return;
    if (tag === "input") {
      const type = node.attributes.properties.findLast(attr => isJsxSpreadAttribute(attr) || (isJsxAttribute(attr) && attr.name.getText() === "type"));
      const value = type && isJsxAttribute(type) && type.initializer;
      const literal = value && isJsxExpression(value) ? value.expression : value;
      if (literal && isStringLiteralLikeNode(literal) && exemptTypes.has(literal.text)) return;
    }
    raw[file] = (raw[file] ?? 0) + 1;
  });
});

test("dashboard forms use shared controls and fields", () => {
  expect(tsx.length).toBeGreaterThan(50);
  expect(css.length).toBeGreaterThan(30);
  expect(uses.Input + uses.Select + uses.Textarea).toBeGreaterThanOrEqual(55);
  expect(uses.Field).toBeGreaterThanOrEqual(40);
});

test("dashboard choices use the shared controls", () => {
  expect(choiceUses.Checkbox).toBeGreaterThanOrEqual(2);
  expect(choiceUses.CheckboxChip).toBeGreaterThanOrEqual(2);
  expect(choiceUses.Switch).toBeGreaterThanOrEqual(1);
  expect(choiceUses.SegmentedControl).toBeGreaterThanOrEqual(8);
  expect(rawSwitches).toEqual([]);
  // The selected automation list row keeps its existing pressed semantics.
  expect(pressedButtons).toEqual(["features/automations/AutomationsPage.tsx"]);
});

test("dashboard action menus use the shared Menu and Popover", () => {
  expect(menuUses).toBeGreaterThanOrEqual(9);
  expect(rawMenus).toEqual({ "desktop/windows-titlebar.tsx": 1 });
});

test("document pointerdown listeners outside shared UI are limited to text selection", async () => {
  const listeners: Record<string, number> = {};
  for (const file of tsx.filter(file => !file.startsWith("shared/ui/"))) {
    const source = await Bun.file(new URL("../src/" + file, import.meta.url)).text();
    const count = [...source.matchAll(/\bdocument\s*\.\s*addEventListener\s*\(\s*["']pointerdown["']/g)].length;
    if (count) listeners[file] = count;
  }
  expect(listeners).toEqual({ "features/sessions/SelectionQuote.tsx": 2 });
});

test("only the listed embedded controls use raw inputs, selects or textareas", () => {
  expect(raw).toEqual(rawAllowList);
});

test("field styles belong to the shared stylesheet and feature classes only position fields", () => {
  expect(featureStyleErrors(sharedStyles, /\.ui-(?:(?:control|input|textarea)(?![\w-])|select|field)/, name => classNames.has(name))).toEqual([]);
});

test("choice visuals belong to choice.css and feature classes only position controls", () => {
  const placement = /^(?:(?:min-|max-)?(?:width|inline-size)|margin(?:-[\w-]+)?|grid-(?:area|column(?:-start|-end)?|row(?:-start|-end)?)|(?:align|justify|place)-self)$/;
  expect(featureStyleErrors("shared/ui/choice.css", /\.ui-(?:check|chip|switch|segment)/,
    name => choiceClasses.has(name), property => !placement.test(property))).toEqual([]);
});

test("feature styles only size and place menus and popovers", () => {
  for (const name of ["conversation-model-menu", "permission-menu"]) expect(menuClasses.has(name)).toBe(true);
  for (const name of ["conversation-thinking-menu", "conversation-context-panel", "runtime-status-popover",
    "automation-picker-popup", "automation-calendar-popup"]) expect(popoverClasses.has(name)).toBe(true);
  const visual = (property: string) => !/^(?:(?:min-|max-)?(?:width|inline-size)|margin(?:-[\w-]+)?)$/.test(property);
  expect(classStyleErrors("shared/ui/menu.css", name => /^ui-menu(?:-|$)/.test(name) || menuClasses.has(name), visual)).toEqual([]);
  expect(classStyleErrors("shared/ui/popover.css", name => name === "ui-popover" || popoverClasses.has(name), visual)).toEqual([]);
});

// Only positive :is() and :where() alternatives can name the element receiving the declaration.
function targetsControl(selector: string): boolean {
  let simple = selector.replace(/\[(?:[^\]"']|"[^"]*"|'[^']*')*\]/g, "[attr]");
  const pseudo = /:([\w-]+)\(([^()]*)\)/g;
  while (simple.search(pseudo) >= 0) {
    simple = simple.replace(pseudo, (_, name, args) =>
      /^(is|where)$/i.test(name) && targetsControl(args) ? ":matches-control" : ":other");
  }
  return simple.split(",").some(part => {
    const subject = part.trim().split(/[\s>+~]+/).at(-1)!;
    return /^(?:input|select|textarea)(?=$|[.#:\[])/i.test(subject) || subject.includes(":matches-control");
  });
}

const normalize = (selector: string) => selector.trim().replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ");
const previewKeyboardFocus = ":is(:where(.file-tab-control, .file-tree-entry, .file-open-part, .tools-start-card), input, select, summary):focus-visible";
const embeddedSelectors = new Set([
  // Base reset: native controls take the page font instead of the platform font.
  "input",
  "select",
  // Settings sidebar search, including its native clear button.
  ".desktop-settings-theme .desktop-settings-search input",
  ".desktop-settings-theme .desktop-settings-search input::placeholder",
  ".desktop-settings-search input::-webkit-search-cancel-button",
  // Conversation sidebar search in the base and themed sidebar.
  ".search-box input",
  ".sidebar-session-section .search-box input",
  ".sidebar-session-section .search-box input::placeholder",
  ".app-sidebar.conversation-chrome-theme .search-box input::placeholder",
  // Browser address bar.
  ".browser-toolbar input",
  ".browser-toolbar input:focus",
  ".browser-toolbar input:disabled",
  // File preview toolbar fields and their shared sidebar keyboard-focus rule.
  ".file-document-toolbar select",
  ".file-zoom-bar select",
  ".file-pdf-navigation input",
  ".tool-sidebar-theme :is(.file-document-toolbar, .file-zoom-bar, .file-pdf-navigation) :is(input, select):not(:disabled):hover",
  ".tool-sidebar-theme :is(.file-tab-strip, .file-document-toolbar, .file-tree, .file-text-actions, .file-zoom-bar, .file-pdf-navigation, .file-failure-panel, .file-error-details, .tools-start, .tool-status) " + previewKeyboardFocus,
  ".file-action-notice.tool-sidebar-theme " + previewKeyboardFocus,
  // Conversation composer and selection comment.
  ".conversation-compose-box textarea",
  ".conversation-compose-box textarea::placeholder",
  ".selection-quote-card textarea",
  // Conversation question options keep their own radio/checkbox layout.
  ".user-question-option input",
]);

test("element selectors only style the listed embedded controls", () => {
  expect(visualSelectorErrors(sharedStyles, selector => targetsControl(selector) && !embeddedSelectors.has(normalize(selector)))).toEqual([]);
});
