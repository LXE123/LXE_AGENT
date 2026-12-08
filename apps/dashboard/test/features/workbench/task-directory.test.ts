import { describe, expect, test } from "bun:test";

import {
  ALL_TASK_TYPES, filterDirectoryTasks, groupDirectoryTasks, readTaskTypeFilter, resolveTaskTypeFilter, storeTaskTypeFilter,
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

describe("groupDirectoryTasks", () => {
  test("groups by skill type: business types first, unknown types next, untyped tasks last as 其他", () => {
    const groups = groupDirectoryTasks(skills, t);
    expect(groups.map(group => [group.type, group.label, group.tasks.length])).toEqual([
      ["amazon_fba", "Amazon FBA", 3],
      ["replenishment", "备货", 2],
      ["ziniao_browser", "ziniao_browser", 1],
      ["default", "其他", 2],
    ]);
  });

  test("keeps skill catalog order and each skill's own task order inside a group", () => {
    const [fba] = groupDirectoryTasks(skills, t);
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
    expect(titles("replenishment", "")).toEqual([["replenishment", ["店铺 MSKU 数据", "旧备货任务"]]]);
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
