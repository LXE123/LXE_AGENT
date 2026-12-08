import { expect, test } from "bun:test";
import { isJsxAttribute, isStringLiteral } from "typescript/unstable/ast";
import { collectTagClasses, featureStyleErrors, visualSelectorErrors, walkJsxTags } from "./support/shared-component-styles";

const stylesheet = "shared/ui/table.css";

test("page tables use Table, name their column headers and only position the shared component", async () => {
  const classes = new Set(["ui-table", "ui-table-scroll"]);
  const native: string[] = [], missingScope: string[] = [];
  let tables = 0, headers = 0;
  await walkJsxTags((file, tag) => {
    const name = tag.tagName.getText();
    if (name === "Table") {
      tables++;
      collectTagClasses(tag, classes);
    }
    if (name === "table") native.push(file);
    if (name === "th") {
      headers++;
      const scoped = tag.attributes.properties.some(attr => isJsxAttribute(attr) && attr.name.getText() === "scope" &&
        attr.initializer && isStringLiteral(attr.initializer) && attr.initializer.text === "col");
      if (!scoped) missingScope.push(file + " " + tag.getText());
    }
  });
  // Message Markdown renders the author's table as part of the prose, with its own tiled cells.
  expect(native.sort()).toEqual(["shared/ui/markdown.tsx", "shared/ui/table.tsx"]);
  expect(tables).toBeGreaterThanOrEqual(3);
  expect(headers).toBeGreaterThanOrEqual(13);
  expect(missingScope).toEqual([]);
  const position = /^(?:(?:min-|max-)?(?:width|inline-size)|position|top|right|bottom|left|inset(?:-.*)?|margin(?:-.*)?|flex(?:-basis|-grow|-shrink)?|grid-(?:area|row|column)(?:-.*)?|(?:align|justify|place)-self|order|z-index)$/;
  expect(featureStyleErrors(stylesheet, /\.ui-table(?:-scroll)?\b\s*[>+~ ]/, name => classes.has(name),
    prop => !position.test(prop))).toEqual([]);
});

test("native table styles belong to the shared table or message Markdown", () => {
  const tableTag = /(?:^|[\s>+~,(|])(?:table|thead|tbody|tr|th|td)(?![\w-])/i;
  expect(visualSelectorErrors(stylesheet, (selector, file) => {
    if (!tableTag.test(selector)) return false;
    // The global type reset sets the default bold weight for semantic elements.
    if (file === "styles/base.css" && selector === ":where(h1, h2, h3, h4, h5, h6, strong, b, th)") return false;
    return !(file === "styles/conversation.css" && /\.message-markdown\s/.test(selector));
  }, () => true)).toEqual([]);
});
