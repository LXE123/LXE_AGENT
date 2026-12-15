import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

// Text sizes come from the type scale in styles/base.css so the appearance setting scales
// every label together and new code cannot reintroduce one-off sizes.
const src = resolve(import.meta.dirname, "../src");
const files = [...new Bun.Glob("**/*.css").scanSync(src)].map(path => resolve(src, path));
const base = readFileSync(resolve(src, "styles/base.css"), "utf8");
const defined = new Set([...base.matchAll(/(--(?:font-size|line-height)-[a-z-]+)\s*:/g)].map(match => match[1]));

// Relative or reset values that do not pick a size of their own.
const allowed = {
  "font-size": /^(?:inherit|[\d.]+em|[\d.]+%)$/,
  "line-height": /^(?:0|1|normal|inherit)$/,
};

function declarations() {
  const found: { file: string; line: number; property: string; value: string }[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
    for (const match of text.matchAll(/(?<![\w-])(font-size|line-height|font)\s*:\s*([^;}]+)/g)) {
      found.push({ file: relative(src, file).replaceAll("\\", "/"), line: text.slice(0, match.index).split("\n").length, property: match[1], value: match[2].replace(/!important/, "").trim() });
    }
  }
  return found;
}

test("dashboard CSS takes font sizes and line heights from the type scale", () => {
  const all = declarations();
  expect(files.length).toBeGreaterThan(30);
  const scanned = new Set(all.map(({ file, property }) => `${file}:${property}`));
  expect(scanned).toContain("styles/base.css:font");
  expect(scanned).toContain("shared/ui/notice.css:line-height");
  expect(scanned).toContain("features/file-preview/sidebar.css:font-size");
  const raw = all.filter(({ file, property, value }) => {
    if (property === "font") return !/^(?:inherit|var\(--font-size-[a-z-]+\)\/var\(--line-height-[a-z-]+\) .+)$/.test(value);
    if (file === "styles/base.css" && property === "font-size" && value === "16px") return false; // root size for the default setting
    if (allowed[property as keyof typeof allowed].test(value)) return false;
    return !new RegExp(`^var\\(--${property}-[a-z-]+\\)$`).test(value);
  });
  expect(raw.map(({ file, line, property, value }) => `${file}:${line} ${property}: ${value}`)).toEqual([]);
});

test("every type token in use is defined in styles/base.css", () => {
  expect(defined.size).toBe(11);
  const used = new Set(declarations().flatMap(({ value }) => [...value.matchAll(/var\((--(?:font-size|line-height)-[a-z-]+)\)/g)].map(match => match[1])));
  expect([...used].filter(token => !defined.has(token))).toEqual([]);
});
