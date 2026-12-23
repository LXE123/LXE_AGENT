import { describe, expect, test } from "bun:test";

import {
  ALL_TASK_TYPES, quickTasks, filterDirectoryTasks, groupDirectoryTasks, readTaskTypeFilter, resolveTaskTypeFilter, storeTaskTypeFilter,
} from "../../../src/features/workbench/task-directory";
import { UI_TEXT } from "../../../src/shared/i18n";

const t = UI_TEXT.zh;
const task = (id: string, title: string, summary = "") => ({ id, title, summary, icon: "file", fields: [] });
const skills = [
  { name: "mabang-store-msku-export", type: "replenishment", tasks: [task("store-msku", "店铺 MSKU 数据")] },
  { name: "skill-creator", type: "default", tasks: [task("draft", "起草技能")] },
  { name: "fba-purchase", type: "amazon_fba", tasks: [task("create-purchase-batch", "正常采购", "生成采购单"), task("create-stock-shipment", "仅用留存库存发货")] },
  { name: "office-xlsx", type: "", tasks: [task("convert", "表格转换")] },
  { name: "ziniao-browser", type: "ziniao_browser", tasks: [task("open", "打开店铺")] },
  { name: "mabang-delivery-data", type: "amazon_fba", tasks: [task("packing-list", "获取装箱数据", "按 SP 单号拆分")] },
  { name: "old-replenish", type: "amazon_replenish", tasks: [task("legacy", "旧备货任务")] },
  { name: "no-tasks", type: "amazon_operations" },
] as never[];

test("home shortcuts prefer recent available tasks and fill across skill types", () => {
  const groups = groupDirectoryTasks(skills.slice(0, 5), t);
  const picks = quickTasks(groups, (_, id) => id === "create-stock-shipment" ? 9 : id === "store-msku" ? 5 : 0);
  expect(picks).toHaveLength(4);
  expect(picks.slice(0, 2).map(item => item.task.id)).toEqual(["create-stock-shipment", "store-msku"]);
  expect(new Set(quickTasks(groups, () => 0).map(item => item.skill)).size).toBe(4);
  expect(quickTasks([], () => 9)).toEqual([]);
});

describe("groupDirectoryTasks", () => {
  test("does not offer tasks that would send a different slash command", () => {
    const names = ["abc", "abc def", "ABC", "old_skill", "主图-v1"];
    const groups = groupDirectoryTasks(names.map(name => ({ name, type: "default", tasks: [task("demo", name)] })), t);
    expect(groups.flatMap(group => group.tasks.map(item => item.skill))).toEqual(["abc", "主图-v1"]);
  });
  test("uses catalog order and names, retaining each unregistered code", () => {
    const groups = groupDirectoryTasks(skills, t, [
      { id: "default", name_zh: "日常", name_en: "Daily", sort_order: 0, description: "" },
      { id: "amazon_fba", name_zh: "物流", name_en: "Logistics", sort_order: 1, description: "" },
    ]);
    expect(groups.map(group => [group.type, group.label, group.tasks.length])).toEqual([
      ["default", "日常", 2],
      ["amazon_fba", "物流", 3],
      ["replenishment", "replenishment · 未登记", 1],
      ["ziniao_browser", "ziniao_browser · 未登记", 1],
      ["amazon_replenish", "amazon_replenish · 未登记", 1],
    ]);
  });

  test("keeps skill catalog order and each skill's own task order inside a group", () => {
    const fba = groupDirectoryTasks(skills, t).find(group => group.type === "amazon_fba");
    expect(fba!.tasks.map(({ skill, task }) => `${skill}/${task.id}`)).toEqual([
      "fba-purchase/create-purchase-batch", "fba-purchase/create-stock-shipment", "mabang-delivery-data/packing-list",
    ]);
  });
});

describe("filterDirectoryTasks", () => {
  const groups = groupDirectoryTasks(skills, t);
  const titles = (type: string, query: string) => filterDirectoryTasks(groups, type, query).map(group => [group.type, group.tasks.map(({ task }) => task.title)]);

  test("all types with no search keeps every group", () => {
    expect(filterDirectoryTasks(groups, ALL_TASK_TYPES, "  ")).toEqual(groups);
  });

  test("a type shows only that group", () => {
    expect(titles("replenishment", "")).toEqual([["replenishment", ["店铺 MSKU 数据"]]]);
  });

  test("search matches title and summary, every word, any case, and drops empty groups", () => {
    expect(titles(ALL_TASK_TYPES, "sp 拆分")).toEqual([["amazon_fba", ["获取装箱数据"]]]);
    expect(titles(ALL_TASK_TYPES, "msku")).toEqual([["replenishment", ["店铺 MSKU 数据"]]]);
    expect(titles("amazon_fba", "采购")).toEqual([["amazon_fba", ["正常采购"]]]);
    expect(titles("replenishment", "采购")).toEqual([]);
  });
});

describe("task type filter storage", () => {
  test("remembers the chosen type and falls back to all when it is gone or storage fails", () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
    expect(readTaskTypeFilter(storage)).toBe(ALL_TASK_TYPES);
    storage.setItem("lxe.workbench.task-type.v1", "all");
    expect(readTaskTypeFilter(storage)).toBe(ALL_TASK_TYPES);
    storage.setItem("lxe.workbench.task-type.v1", "amazon_fba");
    expect(readTaskTypeFilter(storage)).toBe("amazon_fba");
    storeTaskTypeFilter(storage, "all");
    expect(readTaskTypeFilter(storage)).toBe("all");
    const groupsWithAll = groupDirectoryTasks([{ name: "special", type: "all", tasks: [task("one", "One")] }, ...skills], t);
    expect(filterDirectoryTasks(groupsWithAll, "all", "").map(group => group.type)).toEqual(["all"]);
    storeTaskTypeFilter(storage, "replenishment");
    expect(readTaskTypeFilter(storage)).toBe("replenishment");

    const groups = groupDirectoryTasks(skills, t);
    expect(resolveTaskTypeFilter("replenishment", groups)).toBe("replenishment");
    expect(resolveTaskTypeFilter("amazon_operations", groups)).toBe(ALL_TASK_TYPES);

    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readTaskTypeFilter(broken)).toBe(ALL_TASK_TYPES);
    expect(() => storeTaskTypeFilter(broken, "replenishment")).not.toThrow();
  });
});
