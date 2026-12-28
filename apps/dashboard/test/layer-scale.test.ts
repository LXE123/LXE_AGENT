import { expect, test } from "bun:test";
import { base, css } from "./support/style-sources";

// Shared layers live in styles/base.css. Small integers order pieces inside a component.

test("dashboard CSS takes z-index from the layer scale", () => {
  const all = css.flatMap(({ file, text }) => [...text.matchAll(/(?<![\w-])z-index\s*:\s*([^;{}]*)/gi)]
    .map(match => ({ file, line: text.slice(0, match.index).split("\n").length, value: match[1].trim(),
      cardBacking: file === "shared/ui/surface.css" && /\.ui-card[^{}]*::before\s*\{[^{}]*$/.test(text.slice(0, match.index)) })));
  expect(all.length).toBeGreaterThan(0);
  const allowed = /^(?:auto|[0-5]|var\(--layer-[a-z]+\)|calc\(var\(--layer-[a-z]+\) \+ [1-9]\))$/;
  // The card backing paints behind its content inside an isolated stacking context.
  const raw = all.filter(({ value, cardBacking }) => !allowed.test(value) && !(cardBacking && value === "-1"));
  expect(raw.map(({ file, line, value }) => `${file}:${line} ${value}`)).toEqual([]);
});

test("every layer token in use is defined in styles/base.css", () => {
  const defined = new Set([...base.matchAll(/(--layer-[\w-]+)\s*:/g)].map(match => match[1]));
  expect(defined).toEqual(new Set(["--layer-raised", "--layer-frame", "--layer-overlay", "--layer-dialog", "--layer-toast", "--layer-system"]));
  const used = new Set(css.flatMap(({ text }) => [...text.matchAll(/var\(\s*(--layer-[\w-]+)/g)].map(match => match[1])));
  expect([...used].filter(token => !defined.has(token))).toEqual([]);
});
