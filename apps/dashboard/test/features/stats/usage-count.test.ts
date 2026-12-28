import { expect, test } from "bun:test";
import { usageEn, usageZh } from "../../../src/shared/text/usage";

test("Chinese counts group thousands and use 万 or 亿 from ten thousand", () => {
  expect([0, 9999, 10000, 52602, 21903348, 99999999, 123456789].map(usageZh.usage.formatCount))
    .toEqual(["0", "9,999", "1万", "5.26万", "2,190.33万", "1亿", "1.23亿"]);
});

test("English counts use K, M and B with up to two decimal places", () => {
  expect([3, 999, 1000, 12345, 999999, 21903348, 1000000000].map(usageEn.usage.formatCount))
    .toEqual(["3", "999", "1K", "12.35K", "1M", "21.9M", "1B"]);
});
