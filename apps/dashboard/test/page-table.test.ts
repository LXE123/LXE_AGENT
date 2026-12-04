import { expect, test } from "bun:test";
import { isValidElement } from "react";
import {
  isBinaryExpression, isFunctionDeclaration, isIdentifier, isJsxElement, isJsxFragment,
  isJsxSelfClosingElement, isStringLiteralLikeNode, skipOuterExpressions, SyntaxKind, type Node,
} from "typescript/unstable/ast";
import { dashboardPages, dashboardRailItems } from "../src/pages";
import { UI_TEXT } from "../src/shared/i18n";
import { DASHBOARD_SECTION_IDS } from "../src/shared/navigation";
import { visitTsxSources } from "./support/shared-component-styles";

test("every section has one page, a theme and a localized rail destination", () => {
  expect(DASHBOARD_SECTION_IDS.length).toBeGreaterThan(0);
  expect(Object.keys(dashboardPages).sort()).toEqual([...DASHBOARD_SECTION_IDS].sort());
  for (const language of ["zh", "en"] as const) {
    const items = dashboardRailItems(UI_TEXT[language]);
    expect(items.map(item => item.id)).toEqual([...DASHBOARD_SECTION_IDS]);
    for (const { id, label, icon } of items) {
      expect(label.trim().length).toBeGreaterThan(0);
      expect(isValidElement(icon)).toBe(true);
      expect(dashboardPages[id].contentClassName.trim().length).toBeGreaterThan(0);
    }
  }
});

test("App renders sections without testing individual section ids in its JSX", async () => {
  const sections = new Set<string>(DASHBOARD_SECTION_IDS);
  const comparisons: string[] = [];
  function containsJsx(node: Node): boolean {
    return isJsxElement(node) || isJsxFragment(node) || isJsxSelfClosingElement(node) || !!node.forEachChild(containsJsx);
  }
  function inspect(node: Node) {
    if (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsEqualsEqualsToken) {
      const left = skipOuterExpressions(node.left), right = skipOuterExpressions(node.right);
      for (const [name, value] of [[left, right], [right, left]]) {
        if (isIdentifier(name) && name.text === "activeSection" && isStringLiteralLikeNode(value) && sections.has(value.text)) {
          comparisons.push(node.getText());
        }
      }
    }
    node.forEachChild(inspect);
  }
  await visitTsxSources(["main.tsx"], (_file, source) => {
    const app = source.statements.filter(isFunctionDeclaration).find(fn => fn.name?.text === "App");
    const rendering = app?.body?.statements.filter(containsJsx) ?? [];
    expect(rendering.length).toBeGreaterThan(0);
    for (const statement of rendering) inspect(statement);
  });
  expect(comparisons).toEqual([]);
});
