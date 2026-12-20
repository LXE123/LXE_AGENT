import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Transitions and one-shot animations take their duration from the motion scale in
// styles/base.css, and custom curves come from --ease-out. Looping animations (spinners,
// skeleton sweeps) keep their own period, and a short stagger delay may stay as written.
const src = resolve(import.meta.dirname, "../src");
const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
const css = [...new Bun.Glob("**/*.css").scanSync(src)].map(path => ({ file: path.replaceAll("\\", "/"), text: strip(readFileSync(resolve(src, path), "utf8")) }));
const base = css.find(({ file }) => file === "styles/base.css")!.text;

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

const milliseconds = (time: string) => time.endsWith("ms") ? Number(time.slice(0, -2)) : Number(time.slice(0, -1)) * 1000;

test("dashboard motion takes durations and curves from the motion scale", () => {
  expect([...base.matchAll(/(--duration-[a-z]+)\s*:/g)].map(match => match[1])).toEqual(["--duration-fast", "--duration-base", "--duration-slow"]);
  const all = css.flatMap(({ file, text }) => [...text.matchAll(/(?<![\w-])(transition|animation|transition-duration|animation-duration)\s*:\s*([^;{}]+)/g)]
    .map(match => ({ file, line: text.slice(0, match.index).split("\n").length, property: match[1], value: match[2].replace(/!important/, "").trim() })));
  // Count active motion so grouping resets cannot change the scan guard.
  expect(all.filter(({ value }) => value !== "none").length).toBeGreaterThanOrEqual(59);
  const raw = all.filter(({ value }) => layers(value).some(layer => {
    if (/cubic-bezier\(/.test(layer)) return true;
    if (/\binfinite\b/.test(layer)) return false;
    const times = [...layer.matchAll(/(?<![\w.-])((?:\d*\.)?\d+m?s)\b/g)].map(match => milliseconds(match[1]));
    // The first time in a layer is its duration, unless a duration token already took that place.
    const [duration, ...delays] = layer.includes("var(--duration-") ? [0, ...times] : times;
    return (duration !== undefined && duration !== 0) || delays.some(delay => delay >= 100);
  }));
  expect(raw.map(({ file, line, property, value }) => `${file}:${line} ${property}: ${value}`)).toEqual([]);
});

test("CSS and JS share the app preference and the same activity frame", () => {
  const scripts = [...new Bun.Glob("**/*.{ts,tsx}").scanSync(src)].map(path =>
    ({ file: path.replaceAll("\\", "/"), text: readFileSync(resolve(src, path), "utf8") }));
  expect(scripts.length).toBeGreaterThan(100);
  expect([...css, ...scripts].filter(({ text }) => text.includes("prefers-reduced-motion")).map(s => s.file))
    .toEqual(["shared/motion.ts"]);
  expect(scripts.filter(({ text }) => /\.animate\(/.test(text)).map(s => s.file).sort()).toEqual([
    "features/sessions/companion-flight.ts", "shared/motion.ts", "shared/ui/brand-mark-motion.ts",
  ]);
  expect(base).toContain("--spinner-period: calc(24 * var(--activity-frame))");
  const loops = css.flatMap(({ text }) => [...text.matchAll(/[^{};]*\binfinite\b[^{};]*/g)].map(m => m[0]));
  expect(loops.length).toBeGreaterThanOrEqual(6);
  for (const loop of loops) {
    expect(loop).toMatch(/var\(--(?:activity-frame|spinner-period)\)/);
    expect(loop).toMatch(/steps\(\d+\)/);
  }
});
