import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss, { type AnyNode, type Declaration, type Rule } from "postcss";
import { API } from "typescript/unstable/async";
import {
  isConditionalExpression, isJsxAttribute, isJsxOpeningElement, isJsxSelfClosingElement,
  isStringLiteral, isTemplateLiteralLikeNode, type JsxOpeningElement, type JsxSelfClosingElement, type Node, type SourceFile,
} from "typescript/unstable/ast";

const src = resolve(import.meta.dirname, "../../src");
const files = (pattern: string) => [...new Bun.Glob(pattern).scanSync(src)].map(path => path.replaceAll("\\", "/"));
export const tsx = files("**/*.tsx");
export const css = files("**/*.css").map(file => {
  const text = readFileSync(resolve(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
  return { file, root: postcss.parse(text, { from: file }) };
});

function collectClassNames(node: Node, names: Set<string>) {
  if (isConditionalExpression(node)) {
    collectClassNames(node.whenTrue, names);
    collectClassNames(node.whenFalse, names);
  } else if (isStringLiteral(node) || isTemplateLiteralLikeNode(node)) {
    for (const name of node.text.split(/\s+/)) if (name) names.add(name);
  } else {
    node.forEachChild(child => collectClassNames(child, names));
  }
}

type JsxTag = JsxOpeningElement | JsxSelfClosingElement;

export async function visitTsxSources(paths: string[], inspect: (file: string, source: SourceFile) => void) {
  const api = new API({ cwd: resolve(src, "..") });
  const config = resolve(src, "../tsconfig.json");
  let snapshot;
  try {
    snapshot = await api.updateSnapshot({ openProjects: [config] });
    const program = snapshot.getProject(config)!.program;
    for (const file of paths) {
      const source = await program.getSourceFile(resolve(src, file));
      if (!source) throw new Error("Missing TSX source: " + file);
      inspect(file, source);
    }
  } finally {
    await snapshot?.dispose();
    await api.close();
  }
}

export function walkJsxTags(inspect: (file: string, node: JsxTag) => void) {
  return visitTsxSources(tsx, (file, source) => {
    function visit(node: Node) {
      if (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) inspect(file, node);
      node.forEachChild(visit);
    }
    visit(source);
  });
}

export function collectTagClasses(node: JsxTag, names: Set<string>) {
  for (const attr of node.attributes.properties) {
    if (isJsxAttribute(attr) && attr.name.getText() === "className" && attr.initializer) collectClassNames(attr.initializer, names);
  }
}

export async function scanComponent(tag: string) {
  let uses = 0;
  const classNames = new Set<string>();
  await walkJsxTags((_file, node) => {
    if (node.tagName.getText() !== tag) return;
    uses++;
    collectTagClasses(node, classNames);
  });
  return { uses, classNames };
}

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

export function featureStyleErrors(componentStylesheet: string, componentSelector: RegExp, matchesClass: (name: string) => boolean,
  checkProperty = (property: string) => visual.test(property)) {
  const errors: string[] = [];
  for (const { file, root } of css) {
    if (file === componentStylesheet) continue;
    root.walk(node => {
      const selector = selectorText(node);
      if (componentSelector.test(maskAttributes(selector))) errors.push(file + ":" + node.source?.start?.line + " " + selector);
    });
  }
  return errors.concat(classStyleErrors(componentStylesheet, matchesClass, checkProperty));
}

export function classStyleErrors(componentStylesheet: string, matchesClass: (name: string) => boolean,
  checkProperty: (property: string) => boolean) {
  return visualSelectorErrors(componentStylesheet, selector => subjectClasses(selector).some(matchesClass), checkProperty);
}

export function visualSelectorErrors(componentStylesheet: string, matches: (selector: string, file: string) => boolean,
  checkProperty = (property: string) => visual.test(property)) {
  const errors: string[] = [];
  for (const { file, root } of css) {
    if (file === componentStylesheet) continue;
    root.walkDecls(decl => {
      if (!checkProperty(decl.prop)) return;
      const parent = parentRule(decl);
      const selector = parent && selectors(parent).find(selector => matches(selector, file));
      if (selector) errors.push(file + ":" + decl.source?.start?.line + " " + selector + " { " + decl.prop + " }");
    });
  }
  return errors;
}
