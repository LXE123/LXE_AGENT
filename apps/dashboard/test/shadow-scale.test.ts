import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Elevation comes from the three levels in styles/base.css so every floating layer casts the same
// kind of shadow. Rings, focus outlines, inset borders and other zero-offset paints are not
// elevation and stay as written. Model brand shadows in models.css keep their own colors.
const src = resolve(import.meta.dirname, "../src");
const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
const css = [...new Bun.Glob("**/*.css").scanSync(src)].map(path => ({ file: path.replaceAll("\\", "/"), text: strip(readFileSync(resolve(src, path), "utf8")) }));
const base = css.find(({ file }) => file === "styles/base.css")!.text;
const levels = new Set([...base.matchAll(/(--shadow-(?:sm|md|lg))\s*:/g)].map(match => match[1]));

function layers(value: string) {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += char;
  }
  return [...out, current.trim()];
}

// A layer that drops below its element: not inset, positive y offset and a blur.
function casts(layer: string) {
  if (/^inset\b/.test(layer)) return false;
  const lengths = [...layer.matchAll(/(?:^|\s)(-?[\d.]+)(?:px)?(?=\s|$)/g)].map(match => Number(match[1]));
  return lengths.length >= 3 && lengths[1] > 0 && lengths[2] > 0;
}

test("dashboard CSS takes elevation from the shadow levels", () => {
  expect(levels).toEqual(new Set(["--shadow-sm", "--shadow-md", "--shadow-lg"]));
  const all = css.flatMap(({ file, text }) => [...text.matchAll(/(?<![\w-])box-shadow\s*:\s*([^;{}]+)/g)]
    .map(match => ({ file, line: text.slice(0, match.index).split("\n").length, value: match[1].replace(/!important/, "").trim() })));
  expect(all.length).toBeGreaterThanOrEqual(109);
  const raw = all.filter(({ file, value }) => layers(value).some(layer => casts(layer) && !(file === "styles/models.css" && !layer.includes("var(--shadow-"))));
  expect(raw.map(({ file, line, value }) => `${file}:${line} box-shadow: ${value}`)).toEqual([]);
});
