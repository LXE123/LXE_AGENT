import { expect, test } from "bun:test";
import { isValidElement } from "react";
import {
  isArrayLiteralExpression, isBinaryExpression, isConditionalExpression, isFunctionDeclaration, isIdentifier, isIfStatement,
  isJsxElement, isJsxFragment, isJsxSelfClosingElement, isPropertyAssignment, isStringLiteralLikeNode, isSwitchStatement,
  skipOuterExpressions, SyntaxKind, type Node,
} from "typescript/unstable/ast";
import { dashboardPages, dashboardNavigation, homeNavigation } from "../src/pages";
import { UI_TEXT } from "../src/shared/i18n";
import { DASHBOARD_SECTION_IDS, HOME_PAGE_IDS, STANDALONE_PAGE_IDS, isHomePage, primarySectionFor } from "../src/shared/navigation";
import { visitTsxSources } from "./support/shared-component-styles";

test("Home owns both conversations and Workbench, with one primary destination", () => {
  expect(DASHBOARD_SECTION_IDS.length).toBeGreaterThan(0);
  expect(Object.keys(dashboardPages).sort()).toEqual([...DASHBOARD_SECTION_IDS].sort());
  expect(HOME_PAGE_IDS).toEqual(["sessions", "workbench"]);
  for (const section of HOME_PAGE_IDS) {
    expect(isHomePage(section)).toBe(true);
    expect(primarySectionFor(section)).toBe("sessions");
  }
  for (const section of STANDALONE_PAGE_IDS) {
    expect(isHomePage(section)).toBe(false);
    expect(primarySectionFor(section)).toBe(section);
  }
  for (const language of ["zh", "en"] as const) {
    const t = UI_TEXT[language];
    const rail = dashboardNavigation(t);
    const shortcuts = homeNavigation(t);
    expect(rail.map(item => item.id)).toEqual(["sessions", ...STANDALONE_PAGE_IDS]);
    expect(rail[0]?.label).toEqual(language === "zh" ? "主页" : "Home");
    expect(shortcuts.map(item => item.id)).toEqual(["workbench"]);
    for (const { id, label, icon } of [...rail, ...shortcuts]) {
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

test("the shell leaves sub-page fields and section-specific query lists to pages", async () => {
  const fields = new Set(["capabilityView", "workbenchView", "activityView"]);
  const sections = new Set<string>(DASHBOARD_SECTION_IDS);
  const misplaced: string[] = [];
  function inspectNames(node: Node) {
    if ((isIdentifier(node) || isStringLiteralLikeNode(node)) && fields.has(node.text)) misplaced.push(node.text);
    node.forEachChild(inspectNames);
  }
  function contains(node: Node, matches: (node: Node) => boolean): boolean {
    return matches(node) || !!node.forEachChild(child => contains(child, matches));
  }
  const sectionName = (node: Node) => isIdentifier(node) && (node.text === "section" || node.text === "activeSection");
  const queryName = (node: Node) => isIdentifier(node) && (node.text.endsWith("Query") || node.text === "queryStatus");
  const queryList = (node: Node) => isArrayLiteralExpression(node) && contains(node, queryName);
  function inspectBranches(node: Node) {
    const condition = isConditionalExpression(node) ? node.condition :
      isIfStatement(node) || isSwitchStatement(node) ? node.expression : undefined;
    const sectionProperty = isPropertyAssignment(node) && (isIdentifier(node.name) || isStringLiteralLikeNode(node.name))
      && sections.has(node.name.text);
    if ((sectionProperty || (condition && contains(condition, sectionName))) && contains(node, queryList)) misplaced.push(node.getText());
    if (isIdentifier(node) && node.text === "activeQueries") misplaced.push(node.text);
    node.forEachChild(inspectBranches);
  }
  await visitTsxSources(["main.tsx"], (_file, source) => {
    inspectNames(source);
    const app = source.statements.filter(isFunctionDeclaration).find(fn => fn.name?.text === "App");
    expect(app?.body).toBeDefined();
    inspectBranches(app!.body!);
  });
  expect(misplaced).toEqual([]);
});
