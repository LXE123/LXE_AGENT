import { expect, test } from "bun:test";
import { isJsxAttribute } from "typescript/unstable/ast";
import { featureStyleErrors, walkJsxTags } from "./support/shared-component-styles";

test("tooltips use the shared component and icon buttons have no native title", async () => {
  const violations: string[] = [];
  await walkJsxTags((file, node) => {
    const tag = node.tagName.getText();
    for (const attr of node.attributes.properties) {
      if (!isJsxAttribute(attr)) continue;
      if (attr.name.getText() === "title" && (tag === "IconButton" || file === "shared/ui/button.tsx")) {
        violations.push(file + " " + tag + " title");
      }
      if (attr.name.getText() === "role" && /["']tooltip["']/.test(attr.initializer?.getText() ?? "")) {
        const chart = file === "features/stats/UsageDailyChart.tsx" && node.getText().includes('className="usage-chart-tooltip"');
        if (file !== "shared/ui/tooltip.tsx" && !chart) violations.push(file + " " + tag + " role");
      }
    }
  });
  expect(violations).toEqual([]);
});

test("feature styles only position shared tooltips", () => {
  const handBuilt = /\.(?!ui-tooltip\b|usage-chart-tooltip\b)[\w-]+-(?:tooltip|tip)(?![\w-])/;
  const position = /^(?:position(?:-.*)?|inset(?:-.*)?|top|bottom|left|right|margin(?:-.*)?|align-self|justify-self|z-index)$/;
  expect(featureStyleErrors("shared/ui/tooltip.css", handBuilt, name => name === "ui-tooltip", prop => !position.test(prop))).toEqual([]);
});
