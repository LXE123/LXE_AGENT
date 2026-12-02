import { beforeAll, expect, test } from "bun:test";
import { isJsxAttribute, isJsxExpression, isJsxSpreadAttribute, isStringLiteralLikeNode } from "typescript/unstable/ast";
import { collectTagClasses, css, featureStyleErrors, tsx, visualSelectorErrors, walkJsxTags } from "./support/shared-component-styles";

const sharedStyles = "shared/ui/field.css";
const exemptTypes = new Set(["checkbox", "radio", "hidden", "file", "range"]);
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
const classNames = new Set<string>();
const raw: Record<string, number> = {};
beforeAll(async () => {
  await walkJsxTags((file, node) => {
    const tag = node.tagName.getText();
    if (Object.hasOwn(uses, tag)) {
      uses[tag as keyof typeof uses]++;
      collectTagClasses(node, classNames);
    }
    if (file === "shared/ui/field.tsx" || !["input", "select", "textarea"].includes(tag)) return;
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

test("only the listed embedded controls use raw text inputs, selects or textareas", () => {
  expect(raw).toEqual(rawAllowList);
});

test("field styles belong to the shared stylesheet and feature classes only position fields", () => {
  expect(featureStyleErrors(sharedStyles, /\.ui-(?:(?:control|input|textarea)(?![\w-])|select|field)/, name => classNames.has(name))).toEqual([]);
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
const previewKeyboardFocus = ":is(:where(.file-tab-control, .file-tree-entry, .file-open-part, .file-open-menu-item, .tools-start-card), input, select, summary):focus-visible";
const embeddedSelectors = new Set([
  // Base reset: native controls take the page font instead of the platform font.
  "input",
  "select",
  // Automation weekday checkboxes (phase 2).
  ".automation-weekdays input:user-invalid",
  ".automation-weekdays input:user-invalid:focus-visible",
  ".automation-weekdays input:disabled",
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
  ".file-open-menu.tool-sidebar-theme " + previewKeyboardFocus,
  ".file-action-notice.tool-sidebar-theme " + previewKeyboardFocus,
  // Conversation composer and selection comment.
  ".conversation-compose-box textarea",
  ".conversation-compose-box textarea::placeholder",
  ".selection-quote-card textarea",
  // Option chips and switches awaiting the separate choice-control migration.
  ".user-question-option input",
  ".amazon-peak-toggle input",
  ':is(.automations-page, .automation-editor) input:is([type="radio"], [type="checkbox"])',
  ':is(.automations-page, .automation-editor) input:is([type="radio"], [type="checkbox"]):focus-visible',
  ".fba-capacity-switch input",
  ".fba-capacity-switch input::after",
  ".fba-capacity-switch input:checked",
  ".fba-capacity-switch input:focus-visible",
  ".fba-capacity-switch input:disabled",
]);

test("element selectors only style the listed embedded controls", () => {
  expect(visualSelectorErrors(sharedStyles, selector => targetsControl(selector) && !embeddedSelectors.has(normalize(selector)))).toEqual([]);
});
