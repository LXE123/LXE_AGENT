import { beforeAll, expect, test } from "bun:test";
import { css, featureStyleErrors, scanComponent, tsx } from "./support/shared-component-styles";

let usage: Awaited<ReturnType<typeof scanComponent>>;

beforeAll(async () => { usage = await scanComponent("Badge"); });

// Hand-made labels keep showing up under these names; they should be a Badge instead.
const badgeName = /(?:^|-)(?:badge|pill)$/;

test("status and attribute labels render through Badge", () => {
  expect(tsx.length).toBeGreaterThan(50);
  expect(css.length).toBeGreaterThan(30);
  expect(usage.uses).toBeGreaterThanOrEqual(20);
});

test("feature styles only position badges", () => {
  expect(featureStyleErrors("shared/ui/badge.css", /\.ui-badge(?![\w-])/, name =>
    usage.classNames.has(name) || badgeName.test(name))).toEqual([]);
});
