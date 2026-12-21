import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss, { type AnyNode, type Declaration } from "postcss";
import { css } from "./support/shared-component-styles";

const shadows = new Set(["var(--focus-shadow)", "var(--focus-shadow-inset)", "var(--focus-glow-shadow)", "var(--focus-invalid-glow-shadow)", "var(--focus-danger-shadow)"]);
const borders = new Set(["var(--focus-color)", "var(--focus-invalid-color)"]);
// The second layer belongs to the control even when it loses focus. Selectors are
// compared with whitespace collapsed, so CRLF checkouts match the same entries.
const normalize = (selector: string) => selector.replace(/\s+/g, " ");
const stateLayers = new Map([
  [".ui-segment-input:checked:focus-visible + .ui-segment-body", "var(--shadow-sm)"],
  ['.user-question-option[data-selected="true"]:has(input:focus-visible)', "inset 0 0 0 1px var(--accent)"],
  [".ui-calendar [aria-current=date]:focus-visible", "inset 0 0 0 1px var(--border)"],
  [".conversation-jump-latest.conversation-chrome-theme:focus-visible", "var(--shadow-sm)"],
  [".input-attachment-draft .input-attachment-overlay-remove:focus-visible", "var(--shadow-sm)"],
  [".selection-quote:has(textarea:focus-visible)", "var(--shadow-md)"],
  [".sidebar-session-section .search-box:focus-within, .search-box:focus-within", "var(--shadow-sm)"],
  [".conversation-compose-box.conversation-chrome-theme:has(.reference-editor:focus)", "var(--composer-shadow)"],
  [".runtime-status-trigger:focus-visible", "var(--shadow-md)"],
  [":root .runtime-status-floating.runtime-status-theme .runtime-status-trigger:focus-visible", "var(--shadow-md)"],
]);

test("dashboard focus indicators use the focus tokens and a forced-colors outline", () => {
  const errors: string[] = [];
  let indicators = 0;
  for (const { file, root } of css) {
    root.walkRules(rule => {
      // Include nested rules and container indicators. A negated focus condition
      // describes the resting/hover state and cannot draw its focus indicator.
      const selectors = [rule.selector];
      for (let parent: AnyNode | undefined = rule.parent; parent; parent = parent.parent) {
        if (parent.type === "rule") selectors.unshift(parent.selector);
        if (parent.type === "atrule" && parent.name === "scope") selectors.unshift(parent.params);
      }
      const selector = selectors.join(" ");
      if (!/:focus\b/i.test(selector.replace(/:not\([^()]*\)/gi, ""))) return;
      const declarations = rule.nodes.filter((n): n is Declaration => n.type === "decl");
      const value = (prop: string) => declarations.findLast(d => d.prop.toLowerCase() === prop)?.value;
      const shadow = value("box-shadow");
      const layers = shadow ? postcss.list.comma(shadow) : [];
      const token = shadows.has(layers[0]!);
      const offset = layers[0] === "var(--focus-shadow-inset)" ? "-1px" : "0";
      const report = (message: string) => errors.push(file + ":" + rule.source?.start?.line + " " + selector + " — " + message);
      if (shadow) {
        indicators++;
        if (value("outline") !== "1px solid transparent" || value("outline-offset") !== offset)
          report("focus shadow needs a transparent 1px outline at offset " + offset);
      }
      for (const decl of declarations) {
        const prop = decl.prop.toLowerCase();
        const value = decl.value;
        if (prop === "box-shadow") {
          const [first, ...rest] = postcss.list.comma(value);
          if (!shadows.has(first!) || rest.length > 1 || (rest.length && rest[0] !== stateLayers.get(normalize(rule.selector))))
            report("unexpected box-shadow: " + value);
        } else if (prop === "outline") {
          if (!(token && (value === "1px solid transparent" || value === "none" || value === "0"))) report(prop + ": " + value);
        } else if (prop === "outline-offset") {
          if (!token || value !== offset) report(prop + ": " + value);
        } else if (/^outline-(?:color|style|width)$/.test(prop) || (prop === "border-color" && !borders.has(value))) {
          report(prop + ": " + value);
        }
      }
    });
  }
  expect(css.length).toBeGreaterThan(30);
  expect(indicators).toBeGreaterThan(30);
  expect(errors).toEqual([]);
});

test("focus tokens belong to the base palette and retired names stay out of dashboard sources", () => {
  const errors: string[] = [];
  const src = resolve(import.meta.dirname, "../src");
  const files = [...new Bun.Glob("**/*.{css,ts,tsx,md,svg}").scanSync(src)];
  const retired = /--(?:focus-ring|app-chrome-focus)\b/;
  expect(files.length).toBeGreaterThan(100);
  for (const file of files) {
    const lines = readFileSync(resolve(src, file), "utf8").split("\n");
    lines.forEach((line, i) => { if (retired.test(line)) errors.push(file + ":" + (i + 1) + " " + line.trim()); });
  }
  const definitions = new Set<string>();
  for (const { file, root } of css) {
    root.walkDecls(decl => {
      if (decl.prop.startsWith("--focus-")) {
        if (file !== "styles/base.css") errors.push(file + " defines " + decl.prop);
        definitions.add(decl.prop);
      }
    });
  }
  expect(definitions).toEqual(new Set(["--focus-color", "--focus-glow", "--focus-shadow", "--focus-shadow-inset", "--focus-glow-shadow",
    "--focus-invalid-color", "--focus-invalid-glow-shadow", "--focus-danger-shadow"]));
  expect(errors).toEqual([]);
});
