import { expect, test } from "bun:test";
import { isJsxAttribute } from "typescript/unstable/ast";
import { collectTagClasses, css, featureStyleErrors, walkJsxTags } from "./support/shared-component-styles";

test("floating feedback uses Toast and the shared region owns its position", async () => {
  const violations: string[] = [];
  const liveClasses = new Set<string>();
  let uses = 0;
  await walkJsxTags((file, node) => {
    if (file.startsWith("shared/ui/")) return;
    const tag = node.tagName.getText();
    if (tag === "Toast") uses++;
    const attrs = node.attributes.properties.filter(isJsxAttribute);
    const live = attrs.some(attr => attr.name.getText() === "aria-live" ||
      (attr.name.getText() === "role" && /["'](?:alert|status)["']/.test(attr.getText())));
    const classes = new Set<string>();
    collectTagClasses(node, classes);
    if (live) for (const name of classes) liveClasses.add(name);
    if (live || [...classes].some(name => /toast|notice|notification/i.test(name))) {
      if (attrs.some(attr => attr.name.getText() === "style" && /position:\s*["']fixed["']/.test(attr.getText()))) {
        violations.push(file + " " + tag + " fixed feedback");
      }
    }
  });
  expect(uses).toBeGreaterThanOrEqual(2);
  expect(css.length).toBeGreaterThan(30);
  for (const { file, root } of css) {
    if (file.startsWith("shared/ui/") || file === "styles/base.css") continue;
    root.walkDecls(decl => {
      if (decl.value.includes("--layer-toast") || decl.prop === "--layer-toast") violations.push(file + " " + decl.toString());
      if (decl.prop !== "position" || decl.value !== "fixed" || decl.parent?.type !== "rule") return;
      const selector = decl.parent.selector;
      if (/toast|notice|notification|\[role=["']?(?:alert|status)|\[aria-live/.test(selector) ||
        [...selector.matchAll(/\.([\w-]+)/g)].some(([, name]) => liveClasses.has(name!))) violations.push(file + " " + selector);
    });
  }
  expect(violations).toEqual([]);
  expect(featureStyleErrors("shared/ui/toast.css", /\.ui-toast\b/, () => false)).toEqual([]);
});
