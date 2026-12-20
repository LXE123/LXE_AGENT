import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { parseSkillTasks, skillTaskLines, SkillTasksError, skillTaskTextProblem, type SkillTaskTextField } from "../src/skill-tasks";
import cases from "./skill-tasks.fixtures.json";

// Resolve the same YAML package as the reader in agentcli.
const { parse } = createRequire(new URL("../../../../apps/agent-cli/package.json", import.meta.url))("yaml");
const stores = ["Amazon-XIUTAI-US", "Amazon-YYH-US"];

describe("parseSkillTasks", () => {
  test("normalizes every field type", () => {
    const tasks = parseSkillTasks({
      version: 1,
      tasks: [{
        id: "packing-list",
        title: "获取装箱数据",
        summary: "输入 SP 单号，导出装箱 Excel。",
        icon: "package",
        full_access: "offer",
        fields: [
          { id: "delivery_no", label: "SP 单号", type: "text", multiple: true, pattern: "^SP\\d+$", required: true },
          { id: "split_mode", label: "拆分方式", type: "choice", default: "auto",
            options: [{ value: "auto", label: "自动拆分" }, { value: "original" }] },
          { id: "stores", label: "店铺", type: "multi-choice", options: stores, default: "all" },
          { id: "versions", label: "版本", type: "multi-choice", options: ["v1", "v2"], default: ["v2", "v1"] },
          { id: "days", label: "天数", type: "number", integer: true, min: 1, max: 90, default: 30 },
          { id: "dry_run", label: "试运行", type: "switch" },
          { id: "source", label: "发货单", type: "file", extensions: ["xlsx", "csv", "xlsx"] },
        ],
      }, { id: "empty", title: "无参数", summary: "直接运行。" }],
    });
    expect(tasks).toEqual([{
      id: "packing-list",
      title: "获取装箱数据",
      summary: "输入 SP 单号，导出装箱 Excel。",
      icon: "package",
      full_access: "offer",
      fields: [
        { id: "delivery_no", label: "SP 单号", type: "text", required: true, multiple: true, pattern: "^SP\\d+$" },
        { id: "split_mode", label: "拆分方式", type: "choice", required: false, default: "auto",
          options: [{ value: "auto", label: "自动拆分" }, { value: "original", label: "original" }] },
        { id: "stores", label: "店铺", type: "multi-choice", required: false, default: stores,
          options: stores.map((value) => ({ value, label: value })) },
        { id: "versions", label: "版本", type: "multi-choice", required: false, default: ["v1", "v2"],
          options: [{ value: "v1", label: "v1" }, { value: "v2", label: "v2" }] },
        { id: "days", label: "天数", type: "number", required: false, integer: true, min: 1, max: 90, default: 30 },
        { id: "dry_run", label: "试运行", type: "switch", required: false },
        { id: "source", label: "发货单", type: "file", required: false, multiple: false, extensions: ["xlsx", "csv"] },
      ],
    }, { id: "empty", title: "无参数", summary: "直接运行。", full_access: "offer", fields: [] }]);
  });

  test.each(cases)("$title", ({ yaml, error, error_prefix, tasks }) => {
    const document = parse(yaml);
    let parsed;
    try {
      parsed = parseSkillTasks(document);
    } catch (cause) {
      if (error === null || !(cause instanceof SkillTasksError)) throw cause;
      if (error_prefix !== undefined) expect(cause.message).toStartWith(error_prefix);
      else expect(cause.message).toBe(error);
      return;
    }
    expect(error).toBeNull();
    if (tasks) expect(parsed.map(task => task.id)).toEqual(tasks);
  });

  test("the agentcli YAML parser keeps an unquoted date as a string", () => {
    const document = parse("version: 1\ntasks: [{id: a, title: A, summary: Test, fields: [{id: d, label: D, type: date, default: 2026-12-08}]}]");
    expect(document.tasks[0].fields[0].default).toBe("2026-12-08");
    expect(parseSkillTasks(document)[0]!.fields[0]).toEqual({ id: "d", label: "D", type: "date", required: false, default: "2026-12-08" });
  });
});

test("text helpers split lines and check patterns", () => {
  expect(skillTaskLines(" SP1 \n\nSP2\r\nSP1\n")).toEqual(["SP1", "SP2"]);
  const field: SkillTaskTextField = { id: "f", label: "F", type: "text", required: false, multiple: false, pattern: "^SP\\d+$", max_length: 5 };
  expect(skillTaskTextProblem(field, "SP12")).toBeNull();
  expect(skillTaskTextProblem(field, "XP12")).toContain("does not match");
  expect(skillTaskTextProblem(field, "SP12345")).toContain("longer than 5");
});
