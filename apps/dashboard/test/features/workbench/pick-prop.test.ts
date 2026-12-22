import { expect, test } from "bun:test";
import { propForPick } from "../../../src/features/workbench/pick-prop";

test("the recommendation scene describes the intended use even for a multi-purpose skill", () => {
  const title = "亚马逊店铺报表";
  expect(propForPick({ scene: "亚马逊对账", title })).toBe("calculator");
  expect(propForPick({ scene: "亚马逊备货", title })).toBe("parcel");
  expect(propForPick({ scene: "店铺管理", title })).toBe("chart");
  expect(propForPick({ scene: "新品调研", title: "亚马逊 ABA 搜索词分析" })).toBe("lens");
});

test("generic scenes use the display title or skill slug, with neutral artwork for unknown uses", () => {
  const prop = (title: string) => propForPick({ scene: "部门工具", title });
  expect(prop("费用报销审核")).toBe("calculator");
  expect(prop("亚马逊 ABA 搜索词分析")).toBe("chart");
  expect(prop("Pango 商品详情与畅销榜")).toBe("lens");
  expect(prop("活动海报设计")).toBe("palette");
  expect(prop("入职材料清单")).toBe("document");
  expect(prop("面试邀请邮件")).toBe("plane");
  expect(prop("warehouse_inventory")).toBe("parcel");
  expect(prop("Weekly-Report")).toBe("chart");
  expect(prop("researcher")).toBe("spark");
  expect(prop("灵感助手")).toBe("spark");
  expect(prop("")).toBe("spark");
});
