import { expect, test } from "bun:test";
import { componentClasses, featureStyleErrors } from "./support/shared-component-styles";

// Hand-made labels keep showing up under these names; they should be a Badge instead.
const badgeName = /(?:^|-)(?:badge|pill)$/;

test("feature styles only position badges", async () => {
  const classNames = await componentClasses("Badge");
  expect(featureStyleErrors("shared/ui/badge.css", /\.ui-badge(?![\w-])/, name =>
    classNames.has(name) || badgeName.test(name))).toEqual([]);
});
