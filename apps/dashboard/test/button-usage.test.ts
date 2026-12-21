import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss, { type AnyNode, type Declaration, type Rule } from "postcss";
import { API } from "typescript/unstable/async";
import {
  isConditionalExpression, isJsxAttribute, isJsxOpeningElement, isJsxSelfClosingElement,
  isStringLiteral, isTemplateLiteralLikeNode, type Node,
} from "typescript/unstable/ast";

const src = resolve(import.meta.dirname, "../src");
const files = (pattern: string) => [...new Bun.Glob(pattern).scanSync(src)].map(path => path.replaceAll("\\", "/"));
const tsx = files("**/*.tsx");
const css = files("**/*.css").map(file => {
  const text = readFileSync(resolve(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
  return { file, root: postcss.parse(text, { from: file }) };
});

const allowed = {
  "desktop/settings-navigation.tsx": 1, // settings navigation item.
  "desktop/sidebar-status.tsx": 1, // sidebar settings and brand mark.
  "desktop/update-control.tsx": 2, // custom download progress ring.
  "desktop/windows-titlebar.tsx": 1, // Windows title-bar menu.
  "features/automations/AutomationsPage.tsx": 2, // task list row, section disclosure with rotating chevron.
  "features/automations/SchedulePickers.tsx": 2, // schedule choice and time options.
  "shared/ui/date-field.tsx": 3, // calendar month navigation and day cell.
  "features/file-preview/FileTree.tsx": 1, // file tree entry.
  "features/file-preview/OpenFileButton.tsx": 2, // split open-with control.
  "features/file-preview/PreviewTabs.tsx": 2, // file tab or its close control.
  "features/runtime-status/view.tsx": 2, // runtime status row, runtime status trigger.
  "features/sessions/ComposerCandidateMenu.tsx": 2, // composer file picker navigation.
  "features/sessions/MessageQuoteRow.tsx": 2, // quote preview row with comment indicator, selectable multiline quotation.
  "features/sessions/SessionSidebar.tsx": 1, // invisible sidebar dismissal backdrop.
  "features/sessions/UserMessagePreview.tsx": 1, // message disclosure.
  "features/sessions/UserReferenceText.tsx": 1, // inline rich-text reference chip.
  "features/sessions/draft-image-attachment.tsx": 2, // attachment preview tile, and the remove button floating over the image.
  "features/sessions/image-views.tsx": 1, // Image preview tile.
  "features/sessions/permissions.tsx": 1, // Composer permission picker trigger.
  "features/sessions/sent-attachments.tsx": 1, // image preview tile.
  "features/sessions/rows/ProcessRow.tsx": 1, // Tool group disclosure.
  "features/sessions/rows/ProcessCard.tsx": 1, // Tool, thinking and image disclosures.
  "features/sessions/rows/TurnFileList.tsx": 1, // File card.
  "features/sessions/composer/ComposerAttachments.tsx": 1,
  "features/sessions/composer/ComposerContextMeter.tsx": 1,
  "features/sessions/composer/ComposerModelPicker.tsx": 1,
  "features/sessions/composer/ComposerThinkingPicker.tsx": 3,
  "features/sessions/composer/ComposerToolbar.tsx": 2,
  "features/sessions/SessionsIndex.tsx": 1, // New conversation.
  "features/sessions/SessionRow.tsx": 2, // Open session and toggle branches.
  "features/sessions/virtual-window.tsx": 1, // floating jump-to-latest pill; it must stay opaque over transcript text.
  "features/sessions/workspaces.tsx": 2, // workspace group disclosure, sidebar new conversation control.
  "features/skills/view.tsx": 3, // catalog section disclosure, catalog item card.
  "features/stats/UsageDailyChart.tsx": 1, // interactive chart bar.
  "features/tools/view.tsx": 2, // catalog section disclosure, catalog item card.
  "features/workbench/skill-task-view.tsx": 1, // two-line run history row.
  "features/team-skills/native-catalog.tsx": 1, // multi-line skill row opens details, like the workbench tool card.
  "features/workbench/index-view.tsx": 1, // workbench tool card.
  "features/workspace-apps/WorkspaceOpenButton.tsx": 2, // split open-with control.
  "shared/navigation-rail.tsx": 1, // navigation rail item.
  "shared/ui/browser-toolbar.tsx": 2, // reload icon rotates with navigation state, custom home-page icon element.
  "shared/ui/surface.tsx": 1, // native CardLink action.
  "shared/ui/menu.tsx": 1, // Shared action and radio menu items.
  "shared/ui/markdown.tsx": 1, // inline link with arbitrary Markdown children.
  "shared/ui/tabs.tsx": 2, // panel tabs and page navigation destinations.
  "shared/ui/button.tsx": 2, // The two native elements implementing the shared controls.
  "shared/ui/field.tsx": 1, // SelectButton: a field-styled trigger for pickers with their own popup.
};

const raw: Record<string, number> = {};
const classes = new Set<string>();
let uses = 0;

// Read JSX, so comments, nested handlers and expressions containing ">" cannot become tags or props.
function collectClassNames(node: Node) {
  if (isConditionalExpression(node)) {
    collectClassNames(node.whenTrue);
    collectClassNames(node.whenFalse);
  } else if (isStringLiteral(node) || isTemplateLiteralLikeNode(node)) {
    for (const name of node.text.split(/\s+/)) if (name) classes.add(name);
  } else {
    node.forEachChild(collectClassNames);
  }
}

beforeAll(async () => {
  const api = new API({ cwd: resolve(src, "..") });
  const config = resolve(src, "../tsconfig.json");
  let snapshot;
  try {
    snapshot = await api.updateSnapshot({ openProjects: [config] });
    const program = snapshot.getProject(config)!.program;
    for (const file of tsx) {
      const source = await program.getSourceFile(resolve(src, file));
      if (!source) throw new Error("Missing TSX source: " + file);
      function visit(node: Node) {
        if (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) {
          const tag = node.tagName.getText();
          if (tag === "button") raw[file] = (raw[file] ?? 0) + 1;
          if (tag === "Button" || tag === "IconButton") {
            uses++;
            for (const attr of node.attributes.properties) {
              if (isJsxAttribute(attr) && attr.name.getText() === "className" && attr.initializer) collectClassNames(attr.initializer);
            }
          }
        }
        node.forEachChild(visit);
      }
      visit(source);
    }
  } finally {
    await snapshot?.dispose();
    await api.close();
  }
});

test("native controls stay within the documented exceptions", () => {
  expect(tsx.length).toBeGreaterThan(50);
  expect(css.length).toBeGreaterThan(30);
  expect(uses).toBeGreaterThan(100);
  expect(raw).toEqual(allowed);
});

const maskAttributes = (selector: string) => selector.replace(/\[(?:[^\]"']|"[^"]*"|'[^']*')*\]/g, "[attr]");
const buttonTag = /(?:^|[\s>+~,(|])button(?![\w-])/i;
const selectorText = (node: AnyNode) => node.type === "rule" ? node.selector
  : node.type === "atrule" && node.name === "scope" ? node.params : "";

test("feature styles never select the button tag", () => {
  const errors: string[] = [];
  for (const { file, root } of css) {
    if (file === "styles/base.css") continue;
    root.walk(node => {
      const selector = selectorText(node);
      if (buttonTag.test(maskAttributes(selector))) errors.push(file + ":" + node.source?.start?.line + " " + selector);
    });
  }
  expect(errors).toEqual([]);
});

// Reduce functional pseudo-classes from the inside out. Only :is() and :where()
// can name the subject. Classes in ancestors, :has() or :not() do not select it.
function selectsAction(selector: string): boolean {
  let simple = maskAttributes(selector);
  const pseudo = /:([\w-]+)\(([^()]*)\)/g;
  while (simple.search(pseudo) >= 0) {
    simple = simple.replace(pseudo, (_, name, args) =>
      /^(is|where)$/i.test(name) && selectsAction(args) ? ":matches-action" : ":other");
  }
  return postcss.list.comma(simple).some(part => {
    const subject = part.trim().split(/[\s>+~]+/).at(-1)!;
    return subject.includes(":matches-action") || [...subject.matchAll(/\.([\w-]+)/g)].some(([, name]) => classes.has(name));
  });
}

function parentRule(node: Rule | Declaration): Rule | undefined {
  let parent = node.parent;
  while (parent?.type === "atrule") parent = parent.parent;
  return parent?.type === "rule" ? parent : undefined;
}

function selectors(rule: Rule): string[] {
  const parent = parentRule(rule);
  if (!parent) return rule.selectors;
  const ancestors = selectors(parent);
  return rule.selectors.flatMap(child => ancestors.map(ancestor =>
    child.includes("&") ? child.replaceAll("&", ancestor) : ancestor + " " + child));
}

const visual = /^(?:(?:background|border|outline|padding|font|text|transition)(?:-|$)|(?:min-|max-)?height$|box-shadow$|line-height$|letter-spacing$|cursor$|display$|align-items$|justify-content$|place-items$|(?:row-|column-)?gap$|white-space$|color$)/i;

test("feature classes on shared buttons only position the control", () => {
  const errors: string[] = [];
  for (const { file, root } of css) {
    if (file === "shared/ui/button.css") continue;
    root.walk(node => {
      const selector = selectorText(node);
      if (/\.(?:ui-button|ui-icon-button)(?![\w-])/.test(maskAttributes(selector))) {
        errors.push(file + ":" + node.source?.start?.line + " " + selector);
      }
    });
    root.walkDecls(decl => {
      if (!visual.test(decl.prop)) return;
      const parent = parentRule(decl);
      const selector = parent && selectors(parent).find(selectsAction);
      if (selector) {
        errors.push(file + ":" + decl.source?.start?.line + " " + selector + " { " + decl.prop + " }");
      }
    });
  }
  expect(errors).toEqual([]);
});

// Contrast marks the few confirmations that widen access; a direct Button use would let it spread to ordinary actions.
test("contrast buttons only come from confirmation dialogs", () => {
  const direct = tsx.filter(file => /variant=(?:"contrast"|\{\s*"contrast"\s*\})/.test(readFileSync(resolve(src, file), "utf8")));
  const tones = tsx.filter(file => /tone="contrast"/.test(readFileSync(resolve(src, file), "utf8")));
  expect(direct).toEqual([]);
  expect(tones).toEqual(["features/sessions/permissions.tsx"]);
});
