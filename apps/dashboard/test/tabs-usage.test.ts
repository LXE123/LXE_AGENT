import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isJsxAttribute } from "typescript/unstable/ast";
import { collectTagClasses, css, featureStyleErrors, tsx, walkJsxTags } from "./support/shared-component-styles";

test("shared tabs own panel navigation and feature styles only position the strip", async () => {
  const classes = new Set(["ui-tabs", "ui-view-nav"]);
  const customTabs: string[] = [];
  let tabs = 0, navs = 0;
  await walkJsxTags((file, tag) => {
    const name = tag.tagName.getText();
    if (name === "Tabs" || name === "ViewNav") {
      collectTagClasses(tag, classes);
      if (name === "Tabs") tabs++; else navs++;
    }
    if (file === "shared/ui/tabs.tsx") return;
    const role = tag.attributes.properties.find(attr => isJsxAttribute(attr) && attr.name.getText() === "role");
    if (!role || !/["']tab(?:list)?["']/.test(role.getText())) return;
    // The document strip has closable files, per-document state and a new-tab button.
    if (file === "features/file-preview/PreviewTabs.tsx" && /className="file-(?:tabs|tab-control)"/.test(tag.getText())) return;
    customTabs.push(file + " " + role.getText());
  });
  expect(tabs).toBeGreaterThanOrEqual(1);
  expect(navs).toBeGreaterThanOrEqual(2);
  expect(customTabs).toEqual([]);
  const position = /^(?:(?:min-|max-)?(?:width|inline-size)|position|top|right|bottom|left|inset(?:-.*)?|margin(?:-.*)?|flex(?:-basis|-grow|-shrink)?|grid-(?:area|row|column)(?:-.*)?|(?:align|justify|place)-self|order|z-index)$/;
  expect(featureStyleErrors("shared/ui/tabs.css", /\.ui-tab-item\b|\.ui-(?:tabs|view-nav)\b\s*[>+~ ]/,
    name => classes.has(name), prop => !position.test(prop))).toEqual([]);
});

test("the former workspace subnav has no renderer callers, styles or imports", () => {
  const src = resolve(import.meta.dirname, "../src");
  const files = [...new Bun.Glob("**/*.{ts,tsx,css}").scanSync(src)];
  expect(files.length).toBeGreaterThan(tsx.length);
  expect(css.length).toBeGreaterThan(30);
  expect(files.filter(file => readFileSync(resolve(src, file), "utf8").includes("workspace-subnav"))).toEqual([]);
});
