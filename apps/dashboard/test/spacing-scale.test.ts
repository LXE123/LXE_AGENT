import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Padding, margin and gap come from the spacing scale in styles/base.css. Also allowed: 0 and
// auto, 1px hairlines, em/rem (prose spacing that follows its text), arithmetic inside calc()
// and similar functions, and values above 48px, which are clearances tied to other elements.
const src = resolve(import.meta.dirname, "../src");
const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
const css = [...new Bun.Glob("**/*.css").scanSync(src)].map(path => ({ file: path.replaceAll("\\", "/"), text: strip(readFileSync(resolve(src, path), "utf8")) }));
const base = css.find(({ file }) => file === "styles/base.css")!.text;
const property = /(?<![\w-])((?:padding|margin|scroll-padding|scroll-margin)(?:-[a-z]+)*|gap|row-gap|column-gap|--[a-z0-9-]*(?:gap|padding|inset)[a-z0-9-]*)\s*:\s*([^;{}]+)/g;

// Top-level tokens only: whatever sits inside a function is that function's own arithmetic.
function tokens(value: string) {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of `${value} `) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (/\s/.test(char) && depth === 0) {
      if (current) out.push(current);
      current = "";
    } else current += char;
  }
  return out;
}

function allowed(token: string) {
  if (/^(?:0|auto|inherit|-?1px|-?[\d.]+r?em|-?[\d.]+%)$/.test(token)) return true;
  if (/^[a-z-]*\(/.test(token)) return true;
  const px = /^-?([\d.]+)px$/.exec(token);
  return px !== null && Number(px[1]) > 48;
}

test("dashboard CSS takes padding, margin and gap from the spacing scale", () => {
  expect([...base.matchAll(/(--space-\d+)\s*:\s*(\d+)px/g)].map(match => Number(match[2]))).toEqual([2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48]);
  const all = css.flatMap(({ file, text }) => [...text.matchAll(property)]
    .map(match => ({ file, line: text.slice(0, match.index).split("\n").length, property: match[1], value: match[2].replace(/!important/, "").trim() })));
  // Check scan coverage across the shell, shared components and feature styles as the UI changes.
  const scanned = new Set(all.map(({ file, property }) => `${file}:${property}`));
  expect(scanned).toContain("styles/desktop-shell.css:margin");
  expect(scanned).toContain("shared/ui/notice.css:padding");
  expect(scanned).toContain("features/file-preview/sidebar.css:gap");
  const raw = all.filter(({ file, property, value }) => {
    if (file === "styles/base.css" && /^--space-\d+$/.test(property)) return false; // the scale itself
    if (file === "styles/base.css" && property === "--focus-shadow-inset") return false; // inset shadow, no layout spacing
    return !tokens(value).every(allowed);
  });
  expect(raw.map(({ file, line, property, value }) => `${file}:${line} ${property}: ${value}`)).toEqual([]);
});

test("every spacing token in use is defined in styles/base.css", () => {
  const defined = new Set([...base.matchAll(/(--space-\d+)\s*:/g)].map(match => match[1]));
  const used = new Set(css.flatMap(({ text }) => [...text.matchAll(/var\((--space-\d+)\)/g)].map(match => match[1])));
  expect(used.size).toBeGreaterThan(8);
  expect([...used].filter(token => !defined.has(token))).toEqual([]);
});
