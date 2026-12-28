import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const src = resolve(import.meta.dirname, "../src");
const blank = (text: string) => text.replace(/[^\n]/g, " ");
const sources = [...new Bun.Glob("**/*.{css,js,jsx,ts,tsx,mjs,cjs,html,svg,md}").scanSync(src)].map(path => ({
  file: path.replaceAll("\\", "/"),
  text: readFileSync(resolve(src, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, blank),
}));
const base = sources.find(({ file }) => file === "styles/base.css")!;
const root = /^:root\s*\{[^{}]*\}/m;
const sizes = { "--control-xs": "28px", "--control-sm": "32px", "--control-md": "36px", "--control-lg": "40px" };
const thumb = "--control-thumb"; // Switch color in both themes.

test("control heights are defined exactly once in the base :root", () => {
  const block = base.text.match(root)![0];
  const definitions = [...block.matchAll(/(--control-[\w-]+)\s*:\s*([^;}]*)/g)]
    .filter(([, name]) => name !== thumb).map(([, name, value]) => [name, value.trim()]);
  expect(definitions.sort()).toEqual(Object.entries(sizes).sort());

  const misplaced: string[] = [];
  for (const { file, text } of sources) {
    const outside = file === base.file ? text.replace(root, blank) : text;
    // Include CSS declarations, inline style objects and CSSOM assignments.
    const definition = /(--control-[\w-]+)["']?\s*:|(?:setProperty\s*\(\s*["'`]|@property\s+)(--control-[\w-]+)/g;
    for (const match of outside.matchAll(definition)) {
      const name = match[1] ?? match[2];
      if (name !== thumb) misplaced.push(`${file}:${outside.slice(0, match.index).split("\n").length} ${name}`);
    }
  }
  expect(misplaced).toEqual([]);
});

test("shared controls use all four height tokens, and other sources reference only known sizes", () => {
  const used = new Set<string>();
  const unknown: string[] = [];
  for (const { file, text } of sources) {
    for (const match of text.matchAll(/var\(\s*(--control-[\w-]+)/g)) {
      const name = match[1];
      if (name === thumb) continue;
      if (file.startsWith("shared/ui/") && file.endsWith(".css")) used.add(name);
      if (!Object.hasOwn(sizes, name)) {
        unknown.push(`${file}:${text.slice(0, match.index).split("\n").length} ${name}`);
      }
    }
  }
  expect(unknown).toEqual([]);
  expect(used).toEqual(new Set(Object.keys(sizes)));
});
