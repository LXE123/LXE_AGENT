import { expect, test } from "bun:test";
import { componentClasses, featureStyleErrors } from "./support/shared-component-styles";

const noticeName = /(?:^|-)(?:notice|callout|banner)$/;

test("feature styles only position notices", async () => {
  const classNames = await componentClasses("Notice");
  expect(featureStyleErrors("shared/ui/notice.css", /\.ui-notice/, name =>
    classNames.has(name) || noticeName.test(name))).toEqual([]);
});
