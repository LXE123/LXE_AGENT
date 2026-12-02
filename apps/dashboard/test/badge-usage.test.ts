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

const badgeClasses = new Set<string>();
let uses = 0;

function collectClassNames(node: Node) {
  if (isConditionalExpression(node)) {
    collectClassNames(node.whenTrue);
    collectClassNames(node.whenFalse);
  } else if (isStringLiteral(node) || isTemplateLiteralLikeNode(node)) {
    for (const name of node.text.split(/\s+/)) if (name) badgeClasses.add(name);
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
        if ((isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) && node.tagName.getText() === "Badge") {
          uses++;
          for (const attr of node.attributes.properties) {
            if (isJsxAttribute(attr) && attr.name.getText() === "className" && attr.initializer) collectClassNames(attr.initializer);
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

const maskAttributes = (selector: string) => selector.replace(/\[(?:[^\]"']|"[^"]*"|'[^']*')*\]/g, "[attr]");
const selectorText = (node: AnyNode) => node.type === "rule" ? node.selector
  : node.type === "atrule" && node.name === "scope" ? node.params : "";

// Classes on the element a selector styles. Classes inside :not() and :has() describe other elements.
function subjectClasses(selector: string): string[] {
  const simple = maskAttributes(selector).replace(/:(?:not|has)\((?:[^()]|\([^()]*\))*\)/g, "");
  return postcss.list.comma(simple).flatMap(part =>
    [...part.trim().split(/\s*[\s>+~]\s*(?![^(]*\))/).at(-1)!.matchAll(/\.([\w-]+)/g)].map(([, name]) => name));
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

const visual = /^(?:(?:background|border|outline|padding|font|text|transition)(?:-|$)|(?:min-|max-)?height$|box-shadow$|line-height$|letter-spacing$|display$|align-items$|(?:row-|column-)?gap$|white-space$|color$)/i;
// Hand-made labels keep showing up under these names; they should be a Badge instead.
const badgeName = /(?:^|-)(?:badge|pill)$/;

test("status and attribute labels render through Badge", () => {
  expect(tsx.length).toBeGreaterThan(50);
  expect(css.length).toBeGreaterThan(30);
  expect(uses).toBeGreaterThanOrEqual(20);
});

test("feature styles only position badges", () => {
  const errors: string[] = [];
  for (const { file, root } of css) {
    if (file === "shared/ui/badge.css") continue;
    root.walk(node => {
      if (/\.ui-badge(?![\w-])/.test(maskAttributes(selectorText(node)))) errors.push(file + ":" + node.source?.start?.line + " " + selectorText(node));
    });
    root.walkDecls(decl => {
      if (!visual.test(decl.prop)) return;
      const parent = parentRule(decl);
      const selector = parent && selectors(parent).find(item =>
        subjectClasses(item).some(name => badgeClasses.has(name) || badgeName.test(name)));
      if (selector) errors.push(file + ":" + decl.source?.start?.line + " " + selector + " { " + decl.prop + " }");
    });
  }
  expect(errors).toEqual([]);
});
