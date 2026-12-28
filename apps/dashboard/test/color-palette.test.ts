import { expect, test } from "bun:test";
import { base, css, scripts } from "./support/style-sources";

// Colors come from the palette in styles/base.css so light and dark stay one system and new
// code cannot reintroduce one-off values. Two groups keep their own literals: the syntax
// theme (code-highlight.css) and model provider brand colors (models.css).
// The syntax theme only colors text; its backgrounds and borders are palette colors.
const ownLiterals: Record<string, (property: string) => boolean> = {
  "styles/code-highlight.css": property => property === "color",
  "styles/models.css": () => true,
};
const rawColor = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(?:white|black)(?![\w-])/i;

function block(selector: string) {
  const start = base.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return base.slice(start, base.indexOf("\n}", start));
}

const names = (text: string) => new Set([...text.matchAll(/(?:^|[{;])\s*(--[a-z0-9-]+)\s*:/gm)].map(match => match[1]));

test("dashboard CSS takes colors from the palette", () => {
  const raw: string[] = [];
  let scanned = 0;
  for (const { file, text } of css) {
    for (const match of text.matchAll(/(?<![\w-])(-{0,2}[a-z][a-z0-9-]*)\s*:\s*([^;{}]+)/g)) {
      const [, property, value] = match;
      scanned++;
      if (!rawColor.test(value)) continue;
      if (ownLiterals[file]?.(property)) continue;
      // Masks only read alpha, so the color there is not a design choice.
      if (/^(?:-webkit-)?mask(?:-image)?$/.test(property)) continue;
      // The palette itself: token definitions in styles/base.css.
      if (file === "styles/base.css" && property.startsWith("--")) continue;
      raw.push(`${file}:${text.slice(0, match.index).split("\n").length} ${property}: ${value.trim()}`);
    }
  }
  expect(scanned).toBeGreaterThan(0);
  expect(raw).toEqual([]);
});

test("the dark palette redefines only names the light palette has", () => {
  const light = names(block(":root"));
  const dark = names(block(':root[data-theme="dark"]'));
  expect(light.size).toBeGreaterThan(0);
  expect(dark.size).toBeGreaterThan(0);
  expect([...dark].filter(name => !light.has(name))).toEqual([]);
});

test("every custom property read without a fallback is defined", () => {
  const defined = new Set(css.flatMap(({ text }) => [...names(text)]));
  const source = scripts().map(({ text }) => text).join("\n");
  for (const match of source.matchAll(/["'`](--[a-z0-9-]+)["'`]\s*[:\]]|setProperty\(["'`](--[a-z0-9-]+)/g)) defined.add(match[1] ?? match[2]);
  const missing = css.flatMap(({ file, text }) => [...text.matchAll(/var\((--[a-z0-9-]+)\s*\)/g)]
    .filter(match => !defined.has(match[1]))
    .map(match => `${file}:${text.slice(0, match.index).split("\n").length} ${match[1]}`));
  expect(defined.size).toBeGreaterThan(0);
  expect(missing).toEqual([]);
});
