import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss, { type Rule } from "postcss";
import { API } from "typescript/unstable/async";
import {
  isConditionalExpression, isJsxAttribute, isJsxOpeningElement, isJsxSelfClosingElement,
  isStringLiteral, isTemplateLiteralLikeNode, type Node,
} from "typescript/unstable/ast";

const src = resolve(import.meta.dirname, "../src");
const files = (glob: string) => [...new Bun.Glob(glob).scanSync(src)].map(file => file.replaceAll("\\", "/"));
const tsx = files("**/*.tsx"), css = files("**/*.css");
const component = "shared/ui/dialog.tsx";
const panels = {
  "features/runtime-status/view.tsx": 1, // Runtime status popover.
  "features/sessions/view.tsx": 1, // Conversation context meter.
  "features/sessions/SelectionQuote.tsx": 1, // Selection quote card.
};
const bareDialogs = {
  "desktop/shell.tsx desktop-settings-modal": 1, // Settings workspace.
  "shared/ui/image-preview-dialog.tsx sent-image-dialog": 1, // Full-window image preview.
};
const chrome: Set<string>[] = [];
const bare: Record<string, number> = {}, roles: Record<string, number> = {};
const forbidden: string[] = [];

function collectClasses(node: Node, names: Set<string>) {
  if (isStringLiteral(node) || isTemplateLiteralLikeNode(node)) {
    for (const name of node.text.trim().split(/\s+/)) if (name) names.add(name);
  } else if (isConditionalExpression(node)) {
    collectClasses(node.whenTrue, names);
    collectClasses(node.whenFalse, names);
  } else {
    node.forEachChild(child => collectClasses(child, names));
  }
}

beforeAll(async () => {
  const api = new API({ cwd: resolve(src, "..") });
  const config = resolve(src, "../tsconfig.json");
  let snapshot;
  const themes = new Set<string>(), themed: Set<string>[] = [];
  try {
    snapshot = await api.updateSnapshot({ openProjects: [config] });
    const program = snapshot.getProject(config)!.program;
    for (const file of tsx) {
      if (file === component) continue;
      const source = await program.getSourceFile(resolve(src, file));
      if (!source) throw new Error("Missing source: " + file);
      const text = readFileSync(resolve(src, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ");
      if (/<dialog\b|\bshowModal\s*\(|\baria-modal\b/.test(text)) forbidden.push(file);
      function visit(node: Node) {
        if (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) {
          const tag = node.tagName.getText(), names = new Set<string>();
          let isBare = false;
          for (const attr of node.attributes.properties) {
            if (!isJsxAttribute(attr)) continue;
            const key = attr.name.getText(), value = attr.initializer;
            if (key === "role" && value && /^(?:["']dialog["']|\{\s*["']dialog["']\s*\})$/.test(value.getText())) {
              roles[file] = (roles[file] ?? 0) + 1;
            }
            if (key === "themeClassName" && value) collectClasses(value, themes);
            if (key === "bare") isBare = true;
            if (key === "className" && value) {
              collectClasses(value, names);
              if (/\bthemeClassName\b/.test(value.getText())) themed.push(names);
            }
          }
          if (tag === "Dialog" || tag === "ConfirmDialog") {
            if (isBare) {
              const key = file + " " + [...names][0];
              bare[key] = (bare[key] ?? 0) + 1;
            } else chrome.push(names);
          }
        }
        node.forEachChild(visit);
      }
      visit(source);
    }
    for (const names of themed) for (const theme of themes) names.add(theme);
  } finally {
    await snapshot?.dispose();
    await api.close();
  }
});

test("native modals and non-modal dialog roles have explicit owners", () => {
  expect(tsx.length).toBeGreaterThan(50);
  expect(css.length).toBeGreaterThan(30);
  expect(chrome.length + Object.values(bare).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(16);
  expect(forbidden).toEqual([]);
  expect(roles).toEqual(panels);
  expect(bare).toEqual(bareDialogs);
});

function selectors(rule: Rule): string[] {
  let parent = rule.parent;
  while (parent?.type === "atrule") parent = parent.parent;
  if (parent?.type !== "rule") return rule.selectors;
  return selectors(parent).flatMap(ancestor => rule.selectors.map(child =>
    child.includes("&") ? child.replaceAll("&", ancestor) : ancestor + " " + child));
}

// Expand subject alternatives. Ancestors and conditions such as :has(.child)
// do not select the dialog. A theme can also appear on unrelated components.
function selectsDialog(selector: string): boolean {
  const simple = selector.replace(/\[(?:[^\]"']|"[^"]*"|'[^']*')*\]/g, "[attr]");
  const pseudo = /:([\w-]+)\(([^()]*)\)/.exec(simple);
  if (pseudo) {
    const alternatives = /^(is|where)$/.test(pseudo[1]) ? postcss.list.comma(pseudo[2]) : [""];
    return alternatives.some(part => selectsDialog(simple.slice(0, pseudo.index) + part + simple.slice(pseudo.index + pseudo[0].length)));
  }
  const subject = simple.trim().split(/[\s>+~]+/).at(-1)!;
  const classes = Array.from(subject.matchAll(/\.([\w-]+)/g), match => match[1]);
  return classes.length > 0 && chrome.some(names => classes.every(name => names.has(name)));
}

test("dialog chrome belongs to the shared stylesheet", () => {
  const errors: string[] = [];
  const surface = /^(?:(?:background|border|padding)(?:-|$)|box-shadow$|(?:min-|max-)?width$|max-height$|z-index$)/i;
  for (const file of css) {
    if (file === "shared/ui/dialog.css") continue;
    const text = readFileSync(resolve(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
    if (/\.ui-dialog(?![\w-])/.test(text)) errors.push(file + " names .ui-dialog");
    postcss.parse(text, { from: file }).walkRules(rule => {
      const declaration = rule.nodes.find(node => node.type === "decl" && surface.test(node.prop));
      if (declaration && selectors(rule).some(selectsDialog)) {
        errors.push(file + ":" + declaration.source?.start?.line + " " + rule.selector + " { " + declaration.toString() + " }");
      }
    });
  }
  expect(errors).toEqual([]);
});
