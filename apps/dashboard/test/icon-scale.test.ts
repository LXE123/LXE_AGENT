import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { API } from "typescript/unstable/async";
import {
  isJsxAttribute, isJsxExpression, isJsxOpeningElement, isJsxSelfClosingElement,
  isNumericLiteral, isStringLiteral, type Node,
} from "typescript/unstable/ast";
import { ICON } from "../src/shared/icon-size";

const src = resolve(import.meta.dirname, "../src");
const blank = (text: string) => text.replace(/[^\n]/g, " ");
const sources = [...new Bun.Glob("**/*.{css,js,jsx,ts,tsx,mjs,cjs,html,svg,md}").scanSync(src)].map(path => ({
  file: path.replaceAll("\\", "/"),
  text: readFileSync(resolve(src, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, blank),
}));
const base = sources.find(({ file }) => file === "styles/base.css")!;
const root = /^:root\s*\{[^{}]*\}/m;
const location = (file: string, text: string, index: number) => `${file}:${text.slice(0, index).split("\n").length}`;
const tokens = Object.entries(ICON).map(([tier, px]) => [`--icon-${tier}`, `${px}px`]);

test("the five icon sizes agree in components and the base :root", () => {
  expect(ICON).toEqual({ xs: 12, sm: 14, md: 16, lg: 20, xl: 24 });
  const block = base.text.match(root)![0];
  const definitions = [...block.matchAll(/(--icon-[\w-]+)\s*:\s*([^;}]*)/g)]
    .map(([, name, value]) => [name, value.trim()]);
  expect(definitions.sort()).toEqual([...tokens].sort());
});

test("icon tokens are defined only in the base :root and every reference exists", () => {
  const names = new Set(tokens.map(([name]) => name));
  const errors: string[] = [];
  for (const { file, text } of sources) {
    const outside = file === base.file ? text.replace(root, blank) : text;
    const definition = /(--icon-[\w-]+)["']?\s*:|(?:setProperty\s*\(\s*["'`]|@property\s+)(--icon-[\w-]+)/g;
    for (const match of outside.matchAll(definition)) {
      errors.push(`${location(file, outside, match.index)} defines ${match[1] ?? match[2]}`);
    }
    for (const match of text.matchAll(/var\(\s*(--icon-[\w-]+)/g)) {
      if (!names.has(match[1])) errors.push(`${location(file, text, match.index)} uses ${match[1]}`);
    }
  }
  expect(errors).toEqual([]);
});

test("TSX icon sizes and SVG dimensions use the scale", async () => {
  const tsx = sources.filter(({ file }) => file.endsWith(".tsx"));
  expect(tsx.length).toBeGreaterThan(50);
  expect(tsx.flatMap(({ text }) => [...text.matchAll(/\bICON\./g)]).length).toBeGreaterThanOrEqual(132);

  // Read opening tags as JSX so multiline attributes, nested elements and SVG drawing coordinates stay distinct.
  const api = new API({ cwd: resolve(src, "..") });
  const config = resolve(src, "../tsconfig.json");
  const errors: string[] = [];
  // A numeric default such as `{ size = 36 }` would bypass the scale for every caller that omits size.
  for (const { file, text } of sources.filter(({ file }) => /\.tsx?$/.test(file))) {
    for (const match of text.matchAll(/\bsize\s*=\s*\d/g)) errors.push(`${location(file, text, match.index)} ${match[0]}`);
  }
  let snapshot;
  try {
    snapshot = await api.updateSnapshot({ openProjects: [config] });
    const project = snapshot.getProject(config)!;
    for (const { file } of tsx) {
      const source = await project.program.getSourceFile(resolve(src, file));
      if (!source) throw new Error(`Missing TSX source: ${file}`);
      function visit(node: Node) {
        if (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) {
          const svg = node.tagName.getText() === "svg";
          for (const attr of node.attributes.properties) {
            if (!isJsxAttribute(attr) || !attr.initializer) continue;
            const name = attr.name.getText();
            if (name !== "size" && !(svg && (name === "width" || name === "height"))) continue;
            const value = isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer;
            if (!value) continue;
            const literal = isStringLiteral(value) ? value.text.trim().replace(/px$/, "") : value.getText();
            if (isNumericLiteral(value) || (literal !== "" && Number.isFinite(Number(literal)))) {
              const line = attr.getSourceFile().getLineAndCharacterOfPosition(attr.getStart()).line + 1;
              errors.push(`${file}:${line} ${attr.getText()}`);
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
  expect(errors).toEqual([]);
});

// Inspect the element selected by each selector, including alternatives in :is() and :where().
function targetsSvg(selector: string): boolean {
  let simple = selector.replace(/\[[^\]]*\]/g, "[attr]");
  const pseudo = /:([\w-]+)\(([^()]*)\)/g;
  while (simple.search(pseudo) >= 0) {
    simple = simple.replace(pseudo, (_, name, args) =>
      /^(is|where)$/i.test(name) && targetsSvg(args) ? ":matches-svg" : ":other");
  }
  return simple.split(",").some(part => {
    const subject = part.trim().split(/[\s>+~]+/).at(-1)!;
    return /^svg(?=$|[.#:\[])/i.test(subject) || subject.includes(":matches-svg");
  });
}

test("CSS sizes SVG elements with icon tokens, 100% or auto", () => {
  const css = sources.filter(({ file }) => file.endsWith(".css"));
  expect(css.length).toBeGreaterThan(30);
  const errors: string[] = [];
  for (const { file, text } of css) {
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const [, selector, body] = rule;
      if (!targetsSvg(selector)) continue;
      const bodyStart = rule.index + selector.length + 1;
      for (const decl of body.matchAll(/(?:^|;)\s*((?:width|height)\s*:\s*([^;{}]+))/gi)) {
        const value = decl[2].replace(/\s*!important\s*$/i, "").trim();
        if (/^(?:var\(\s*--icon-(?:xs|sm|md|lg|xl)\s*\)|100%|auto)$/.test(value)) continue;
        const index = bodyStart + decl.index + decl[0].indexOf(decl[1]);
        errors.push(`${location(file, text, index)} ${selector.trim()} { ${decl[1].trim()} }`);
      }
    }
  }
  expect(errors).toEqual([]);
});
