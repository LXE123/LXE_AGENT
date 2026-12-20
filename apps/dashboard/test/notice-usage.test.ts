import { beforeAll, expect, test } from "bun:test";
import { css, featureStyleErrors, scanComponent, tsx } from "./support/shared-component-styles";

let usage: Awaited<ReturnType<typeof scanComponent>>;

beforeAll(async () => { usage = await scanComponent("Notice"); });

const noticeName = /(?:^|-)(?:notice|callout|banner)$/;

test("in-page notices render through Notice", () => {
  expect(tsx.length).toBeGreaterThan(50);
  expect(css.length).toBeGreaterThan(30);
  expect(usage.uses).toBeGreaterThanOrEqual(47);
});

test("feature styles only position notices", () => {
  expect(featureStyleErrors("shared/ui/notice.css", /\.ui-notice/, name =>
    usage.classNames.has(name) || noticeName.test(name))).toEqual([]);
});
