import { expect, test } from "bun:test";
import { base, css, scripts } from "./support/style-sources";

// Font weights come from the four steps in styles/base.css. The bundled font is variable, so a
// one-off value such as 650 renders without complaint; this keeps new code on the scale.
const location = (file: string, text: string, index = 0) => `${file}:${text.slice(0, index).split("\n").length}`;
const scale = { read: "370", regular: "400", medium: "500", semibold: "600" };

function declarations() {
  return css.flatMap(({ file, text }) => [...text.matchAll(/(?<![\w-])font-weight\s*:\s*([^;}]+)/g)].map(match => ({ where: location(file, text, match.index), value: match[1].replace(/!important/, "").trim() })));
}

test("base.css defines the four font weight steps and nothing else defines one", () => {
  const root = base.slice(base.indexOf(":root {"), base.indexOf("}", base.indexOf(":root {")));
  expect(Object.fromEntries([...root.matchAll(/--font-weight-([a-z]+)\s*:\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]))).toEqual(scale);
  const elsewhere = css.flatMap(({ file, text }) => [...text.matchAll(/(--font-weight-[a-z-]+)\s*:/g)].filter(() => file !== "styles/base.css").map(match => `${location(file, text, match.index)} ${match[1]}`));
  expect(elsewhere).toEqual([]);
  expect([...base.matchAll(/--font-weight-[a-z-]+\s*:/g)].length).toBe(4);
});

test("dashboard CSS takes every font weight from the scale", () => {
  const all = declarations();
  expect(all.length).toBeGreaterThan(0);
  const raw = all.filter(({ where, value }) => {
    if (where.startsWith("styles/base.css:") && value === "100 900") return false; // @font-face range of the variable font
    const step = /^var\(--font-weight-([a-z-]+)\)$/.exec(value)?.[1];
    return value !== "inherit" && !(step && step in scale);
  });
  expect(raw.map(({ where, value }) => `${where} font-weight: ${value}`)).toEqual([]);
});

test("components do not set font weights inline", () => {
  const inline = scripts().flatMap(({ file, text }) => [...text.matchAll(/fontWeight\s*:|font-weight\s*:/g)].map(match => location(file, text, match.index)));
  expect(inline).toEqual([]);
});
