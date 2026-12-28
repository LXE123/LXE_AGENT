import { expect, test } from "bun:test";
import { isJsxAttribute } from "typescript/unstable/ast";
import { collectTagClasses, featureStyleErrors, walkJsxTags } from "./support/shared-component-styles";

test("shared tabs own panel navigation and feature styles only position the strip", async () => {
  const classes = new Set(["ui-tabs", "ui-view-nav"]);
  const customTabs: string[] = [];
  await walkJsxTags((file, tag) => {
    const name = tag.tagName.getText();
    if (name === "Tabs" || name === "ViewNav") {
      collectTagClasses(tag, classes);
    }
    if (file === "shared/ui/tabs.tsx") return;
    const role = tag.attributes.properties.find(attr => isJsxAttribute(attr) && attr.name.getText() === "role");
    if (!role || !/["']tab(?:list)?["']/.test(role.getText())) return;
    // The document strip has closable files, per-document state and a new-tab button.
    if (file === "features/file-preview/PreviewTabs.tsx" && /className="file-(?:tabs|tab-control)"/.test(tag.getText())) return;
    customTabs.push(file + " " + role.getText());
  });
  expect(customTabs).toEqual([]);
  const position = /^(?:(?:min-|max-)?(?:width|inline-size)|position|top|right|bottom|left|inset(?:-.*)?|margin(?:-.*)?|flex(?:-basis|-grow|-shrink)?|grid-(?:area|row|column)(?:-.*)?|(?:align|justify|place)-self|order|z-index)$/;
  expect(featureStyleErrors("shared/ui/tabs.css", /\.ui-tab-item\b|\.ui-(?:tabs|view-nav)\b\s*[>+~ ]/,
    name => classes.has(name), prop => !position.test(prop))).toEqual([]);
});
