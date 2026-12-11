import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Corner radii come from the scale in styles/base.css so new code cannot reintroduce one-off
// corners. A value may also derive from a radius token with calc(), e.g. a nested corner.
const src = resolve(import.meta.dirname, "../src");
const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
const css = [...new Bun.Glob("**/*.css").scanSync(src)].map(path => ({ file: path.replaceAll("\\", "/"), text: strip(readFileSync(resolve(src, path), "utf8")) }));
const base = css.find(({ file }) => file === "styles/base.css")!.text;
const defined = new Set([...base.matchAll(/(--radius-[a-z]+)\s*:/g)].map(match => match[1]));

function declarations() {
  return css.flatMap(({ file, text }) => [...text.matchAll(/(?<![\w-])(border(?:-[a-z]+)*-radius|--[a-z0-9-]*radius)\s*:\s*([^;{}]+)/g)]
    .map(match => ({ file, line: text.slice(0, match.index).split("\n").length, property: match[1], value: match[2].replace(/!important/, "").trim() })));
}

test("dashboard CSS takes corner radii from the radius scale", () => {
  const all = declarations();
  expect(css.length).toBeGreaterThan(30);
  expect(all.length).toBeGreaterThanOrEqual(212);
  expect(all.some(({ file }) => file === "features/sessions/composer/composer.css")).toBe(true);
  const part = /^(?:0|inherit|var\(--[a-z0-9-]*radius[a-z0-9-]*\))$/;
  const raw = all.filter(({ file, property, value }) => {
    if (file === "styles/base.css" && /^--radius-[a-z]+$/.test(property)) return false; // the scale itself
    if (/^calc\(.*var\(--[a-z0-9-]*radius/.test(value)) return false;
    return !value.split(/\s+/).every(token => part.test(token));
  });
  expect(raw.map(({ file, line, property, value }) => `${file}:${line} ${property}: ${value}`)).toEqual([]);
});

test("every radius token in use is defined in styles/base.css", () => {
  expect(defined.size).toBe(6);
  const used = new Set(declarations().flatMap(({ value }) => [...value.matchAll(/var\((--radius-[a-z]+)\)/g)].map(match => match[1])));
  expect([...used].filter(token => !defined.has(token))).toEqual([]);
});
