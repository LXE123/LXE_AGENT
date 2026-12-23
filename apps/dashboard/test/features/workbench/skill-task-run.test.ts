import { answer, detail, meta, user } from "../sessions/conversation-fixture";
import { describe, expect, test } from "bun:test";
import type { SkillTask, SkillTaskDateField, SkillTaskDateRangeField, SkillTaskFileField } from "@lxe/desktop-protocol";
import type { ConversationItem } from "../../../src/api/payloads";
import {
  forgetRun, initialForm, latestRunStatus, taskRunControls, loadForm, loadRuns, recordRun, restoreForm, runOutcome, runScope, runState, runsWithFullAccess,
  loadFullAccess, localToday, resolveDateLiteral, saveForm, saveFullAccess, scopeSummary, selectTaskFiles, taskTextInput, taskParams, taskPrompt, type SkillTaskRun,
} from "../../../src/features/workbench/skill-task-run";

const task: SkillTask = {
  id: "packing-list",
  title: "获取装箱数据",
  summary: "输入 SP 单号，导出装箱 Excel。",
  fields: [
    { id: "delivery_no", label: "SP 单号", type: "text", required: true, multiple: true, pattern: "^SP\\d+$" },
    { id: "split_mode", label: "拆分方式", type: "choice", required: true,
      options: [{ value: "auto", label: "自动拆分" }, { value: "original", label: "不拆分" }] },
    { id: "stores", label: "店铺", type: "multi-choice", required: false, default: ["B"],
      options: [{ value: "A", label: "A" }, { value: "B", label: "B" }] },
    { id: "days", label: "天数", type: "number", required: false, integer: true, min: 1, max: 90 },
    { id: "note", label: "备注", type: "text", required: false, multiple: false, max_length: 5 },
    { id: "dry_run", label: "试运行", type: "switch", required: false },
  ],
};

function memory() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

describe("skill task form", () => {
  test("starts from defaults and keeps only saved values that still fit", () => {
    expect(initialForm(task)).toEqual({ delivery_no: "", split_mode: "", stores: ["B"], days: "", note: "", dry_run: false });
    expect(restoreForm(task, { split_mode: "gone", stores: ["A"], dry_run: "yes", delivery_no: "SP1" }))
      .toMatchObject({ split_mode: "", stores: ["A"], dry_run: false, delivery_no: "SP1" });
    const updated: SkillTask = { ...task, fields: [
      { id: "split_mode", label: "拆分方式", type: "choice", required: true, default: "auto", options: [{ value: "auto", label: "自动拆分" }] },
      { id: "delivery_no", label: "单号", type: "number", integer: true, required: true, default: 1 },
    ] };
    expect(restoreForm(updated, { split_mode: "", delivery_no: "SP1" })).toEqual({ split_mode: "auto", delivery_no: "1" });
    const storage = memory();
    saveForm("skill", task, { ...initialForm(task), split_mode: "original" }, storage);
    expect(loadForm("skill", task, storage).split_mode).toBe("original");
  });

  test("turns the form into typed parameters in field order", () => {
    const { params, problems } = taskParams(task, {
      delivery_no: " SP2\n\nSP1\nSP2 ", split_mode: "auto", stores: ["B", "A"], days: "30", note: "", dry_run: true,
    });
    expect(problems).toEqual({});
    expect(params).toEqual({ delivery_no: ["SP2", "SP1"], split_mode: "auto", stores: ["A", "B"], days: 30, dry_run: true });
  });

  test("reports each field's problem", () => {
    const { problems } = taskParams(task, { delivery_no: "SP1\nXP2", split_mode: "", stores: [], days: "1.5", note: "too long", dry_run: false });
    expect(problems).toEqual({
      delivery_no: { kind: "pattern", values: ["XP2"] },
      split_mode: { kind: "pick" },
      days: { kind: "integer" },
      note: { kind: "too_long", limit: 5 },
    });
    expect(taskParams(task, { ...initialForm(task), delivery_no: "", days: "100" }).problems)
      .toMatchObject({ delivery_no: { kind: "required" }, days: { kind: "max", limit: 90 } });
  });

  test("builds the message the skill receives", () => {
    expect(taskPrompt("mabang-delivery-data", task, { delivery_no: ["SP1", "SP2"], split_mode: "auto", stores: [], days: 30, dry_run: false, note: "a: b" }))
      .toBe([
        "/mabang-delivery-data",
        "",
        "工作台任务：获取装箱数据（packing-list）",
        "下面的参数已在表单中确认，不再重复询问；执行中遇到需要用户决定的情况照常提问。",
        "",
        "```yaml",
        "task: packing-list",
        "params:",
        "  delivery_no:",
        "    - SP1",
        "    - SP2",
        "  split_mode: auto",
        "  stores: []",
        "  days: 30",
        "  dry_run: false",
        "  note: \"a: b\"",
        "```",
      ].join("\n"));
    expect(taskPrompt("s", { ...task, fields: [] }, {})).toContain("task: packing-list\nparams: {}\n```");
    expect(taskPrompt("多件装主图生成-skill-v1-1", task, {})).toStartWith("/多件装主图生成-skill-v1-1\n");
    expect(() => taskPrompt("abc def", task, {})).toThrow("Invalid skill name");
    expect(taskPrompt("s", task, { note: "123" })).toContain("  note: \"123\"");
  });

  test("describes a run in words", () => {
    const scope = runScope(task, { delivery_no: ["SP1", "SP2"], split_mode: "auto", dry_run: true }, { on: "开", off: "关" });
    expect(scope).toEqual([
      { label: "SP 单号", value: "SP1、SP2" },
      { label: "拆分方式", value: "自动拆分" },
      { label: "试运行", value: "开" },
    ]);
    expect(scopeSummary(scope)).toBe("SP1、SP2 · 自动拆分");
  });
});

describe("skill task dates", () => {
  const today = "2024-03-01";
  const day: SkillTaskDateField = { id: "day", label: "Day", type: "date", required: false, default: "today-1", min: "today-2", max: "today" };
  const period: SkillTaskDateRangeField = { id: "period", label: "Period", type: "date-range", required: false,
    min: "today-2", max: "today+1", max_days: 3, default: { start: "today-2", end: "today" } };
  const dates = { ...task, fields: [day, period] };

  test("uses the local civil day and crosses leap days, months and years", () => {
    expect(localToday(new Date(2026, 11, 8, 0, 1))).toBe("2026-12-08");
    expect(localToday(new Date(2026, 11, 8, 23, 59))).toBe("2026-12-08");
    expect(resolveDateLiteral("today", today)).toBe(today);
    expect(resolveDateLiteral("today-1", today)).toBe("2024-02-29");
    expect(resolveDateLiteral("today+1", "2023-12-31")).toBe("2024-01-01");
    expect(resolveDateLiteral("2026-12-08", today)).toBe("2026-12-08");
  });

  test("resolves defaults on open and preserves actual days across a later restore", () => {
    const form = initialForm(dates, today);
    expect(form).toEqual({ day: "2024-02-29", period: { start: "2024-02-28", end: today } });
    const { params, problems } = taskParams(dates, form, undefined, today);
    expect(problems).toEqual({});
    expect(params).toEqual(form);
    expect(taskPrompt("s", dates, params)).toContain('  day: "2024-02-29"\n  period: { start: "2024-02-28", end: "2024-03-01" }');
    expect(runScope(dates, params, { on: "on", off: "off" })[1]?.value).toBe("2024-02-28 – 2024-03-01");
    const storage = memory();
    saveForm("s", dates, form, storage);
    const restored = loadForm("s", dates, storage, "2024-03-04");
    expect(restored).toEqual(params);
    expect(taskParams(dates, restored, undefined, "2024-03-04").problems)
      .toEqual({ day: { kind: "date_min", limit: "2024-03-02" }, period: { kind: "date_min", limit: "2024-03-02" } });
    expect(restoreForm(dates, { day: "2024-02-30", period: { start: today } }, today)).toEqual(form);
  });

  test("reports required, partial, reversed, out-of-bounds and excessive inclusive spans", () => {
    const form = { day: "", period: { start: "", end: "" } };
    const submit = (start: string, end: string) => taskParams(dates, { ...form, period: { start, end } }, undefined, today);
    expect(submit("", "")).toEqual({ params: {}, problems: {}, attachmentIds: [] });
    expect(taskPrompt("s", dates, submit("", "").params)).toContain("params: {}");
    expect(taskParams({ ...dates, fields: dates.fields.map(f => ({ ...f, required: true })) }, form, undefined, today).problems)
      .toEqual({ day: { kind: "required" }, period: { kind: "required" } });
    expect(submit(today, "").problems.period).toEqual({ kind: "partial_range" });
    expect(submit("", today).problems.period).toEqual({ kind: "partial_range" });
    expect(submit(today, "2024-02-29").problems.period).toEqual({ kind: "date_order" });
    expect(submit("2024-02-28", "2024-03-02").problems.period).toEqual({ kind: "max_days", limit: 3 });
    expect(submit("2024-02-27", today).problems.period).toEqual({ kind: "date_min", limit: "2024-02-28" });
    expect(submit(today, "2024-03-03").problems.period).toEqual({ kind: "date_max", limit: "2024-03-02" });
    expect(submit("2024-02-30", today).problems.period).toEqual({ kind: "invalid_date" });
  });

  test("reports resolved defaults and bounds that conflict without changing their values", () => {
    const invalid = { ...dates, fields: [{ ...day, default: "today+1" }, { ...period, min: "today+2" }] };
    const form = initialForm(invalid, today);
    expect(form.day).toBe("2024-03-02");
    expect(taskParams(invalid, form, undefined, today).problems).toEqual({ day: { kind: "date_max", limit: today }, period: { kind: "date_bounds" } });
  });
});

describe("skill task files", () => {
  const source: SkillTaskFileField = { type: "file", id: "source", label: "发货单", required: true, multiple: false, extensions: ["csv", "xlsx"] };
  const extras: SkillTaskFileField = { ...source, id: "extras", label: "其他文件", required: false, multiple: true };
  const fileTask = { ...task, fields: [source, extras] };
  const file = (name: string, id = name) => ({ name, attachment_id: id, size_bytes: 16, media_type: "text/csv" });

  test("requires a fresh selection and never saves or restores file fields", () => {
    const stale = { source: ["stale-handle"], extras: "stale-name.csv" };
    const storage = memory();
    const key = `lxe.workbench.skill-task.skill/${task.id}.form.v1`;
    storage.setItem(key, JSON.stringify(stale));
    expect(loadForm("skill", fileTask, storage)).toEqual({ source: [], extras: [] });
    expect(restoreForm(fileTask, stale)).toEqual({ source: [], extras: [] });
    expect(taskParams(fileTask, stale)).toEqual({ problems: { source: { kind: "file" } }, params: {}, attachmentIds: [] });
    saveForm("skill", fileTask, stale, storage);
    expect(JSON.parse(storage.getItem(key)!)).toEqual({});
  });

  test("checks the last extension and replaces only with an accepted file", () => {
    const old = file("old.csv"), bad = file("a.xlsx.exe"), next = file("a.XLSX"), extra = file("b.csv");
    expect(selectTaskFiles(source, [old], [bad])).toEqual({ items: [old], rejected: [{ name: bad.name, reason: "extension" }] });
    expect(selectTaskFiles(source, [old], [bad, next, extra])).toEqual({ items: [next], rejected: [
      { name: bad.name, reason: "extension" }, { name: extra.name, reason: "limit" },
    ] });
    expect(selectTaskFiles({ ...source, extensions: [] }, [], [file("README")]).items).toEqual([file("README")]);
  });

  test("keeps the first twenty accepted files across selections", () => {
    const files = Array.from({ length: 21 }, (_, i) => file(`${i}.csv`));
    expect(selectTaskFiles(extras, files.slice(0, 19), files.slice(19))).toEqual({
      items: files.slice(0, 20), rejected: [{ name: "20.csv", reason: "limit" }],
    });
  });

  test("maps even identical names to references in field order and keeps only names in history", () => {
    const files = new Map([
      ["extras", { items: [file("orders.csv", "id-2"), file("items.csv", "id-3")] }],
      ["source", { items: [file("orders.csv", "id-1")] }],
    ]);
    const { params, attachmentIds, problems } = taskParams(fileTask, {}, files);
    expect(problems).toEqual({});
    expect(attachmentIds).toEqual(["id-1", "id-2", "id-3"]);
    expect(params).toEqual({ source: "orders.csv", extras: ["orders.csv", "items.csv"] });
    expect(taskPrompt("s", fileTask, params)).toContain('1. source（发货单）："orders.csv"\n2. extras（其他文件）："orders.csv"\n3. extras（其他文件）："items.csv"');
    expect(runScope(fileTask, params, { on: "开", off: "关" })).toEqual([
      { label: "发货单", value: "orders.csv" }, { label: "其他文件", value: "orders.csv、items.csv" },
    ]);
  });
});

describe("skill task runs", () => {
  test("Full access requires both the current offer and the saved choice", () => {
    const offered: SkillTask = { ...task, full_access: "offer" };
    expect(runsWithFullAccess(offered, true)).toBe(true);
    expect(runsWithFullAccess(task, true)).toBe(false);
    expect(runsWithFullAccess(offered, false)).toBe(false);
  });

  test("Full access defaults on, remembers consent per task and reads old switch choices", () => {
    const storage = memory();
    const read = (id: string) => loadFullAccess("skill", id, storage);
    expect(read("new")).toEqual({ enabled: true, confirmed: false });
    saveFullAccess("skill", "new", { enabled: false, confirmed: true }, storage);
    expect(read("new")).toEqual({ enabled: false, confirmed: true });
    expect(read("other")).toEqual({ enabled: true, confirmed: false });
    const legacyKey = "lxe.workbench.skill-task.skill/legacy.full-access.v1";
    storage.setItem(legacyKey, "false");
    expect(read("legacy")).toEqual({ enabled: false, confirmed: false });
    storage.setItem(legacyKey, "true");
    expect(read("legacy")).toEqual({ enabled: true, confirmed: true });
  });

  test("history is kept per skill and task, newest first, ten at most", () => {
    const storage = memory();
    const run = (id: string): SkillTaskRun => ({ id, created_at: 1, session_id: `s-${id}`, turn_id: id, scope: [] });
    for (let index = 0; index < 12; index += 1) recordRun("skill", "a", run(String(index)), storage);
    recordRun("skill", "b", run("other"), storage);
    expect(loadRuns("skill", "a", storage).map(item => item.id)).toEqual(["11", "10", "9", "8", "7", "6", "5", "4", "3", "2"]);
    expect(forgetRun("skill", "a", "11", storage)[0]!.id).toBe("10");
    expect(loadRuns("skill", "b", storage).map(item => item.id)).toEqual(["other"]);
  });

  test("waiting states come from pending questions and approvals", () => {
    expect(runState("running", { question: true, approval: false })).toBe("waiting_input");
    expect(runState("running", { question: false, approval: true })).toBe("waiting_approval");
    expect(runState("completed", { question: true, approval: true })).toBe("completed");
  });

  test("the outcome includes the final reply after the user answers a question in the same turn", () => {
    const fields = {turn_id:"turn-1"};
    const items = [user("input","Export the packing list.",fields),answer("question","Which store?",{...fields,presentation:"process"}),
      user("steer","Store A.",{...fields,steering:true}),answer("done","Exported the packing list for store A.",fields)];
    expect(runOutcome(detail(items),"turn-1").reply).toBe("Exported the packing list for store A.");
  });

  test("outcome deduplicates this turn's files and prefers nonempty final text, with a process fallback",()=>{
    const file={artifact_id:"a1",turn_id:"turn-1",tool_call_id:"t",name:"装箱.xlsx"};
    const fields={turn_id:"turn-1"};
    const items=[answer("done","Done: 1 file.",fields),answer("blank","   ",fields),
      answer("note","Working.",{...fields,presentation:"process"}),answer("later","Later turn.",{turn_id:"turn-2"})];
    const turns=[meta("turn-1",{artifacts:[file,file]}),meta("turn-2",{artifacts:[{...file,artifact_id:"a2",turn_id:"turn-2"}]})];
    expect(runOutcome(detail(items,turns),"turn-1")).toEqual({files:[file],reply:"Done: 1 file.",error:""});
    expect(runOutcome(detail(items.slice(1),turns),"turn-1").reply).toBe("Working.");
  });

  test("outcome joins every final text block of the reply in order",()=>{
    const fields={turn_id:"turn-1"};
    const items=[answer("summary","汇总",fields),answer("detail","明细",fields),answer("other","Later turn.",{turn_id:"turn-2"})];
    expect(runOutcome(detail(items),"turn-1").reply).toBe("汇总\n\n明细");
  });

  test("outcome keeps this turn's failure message, with or without text before it",()=>{
    const fields={turn_id:"turn-1"};
    const failure:ConversationItem={id:"err",kind:"error",display_group_id:"g",turn_id:"turn-1",created_at:1,revision:1,message:"执行失败: provider offline"};
    const progress=answer("progress","正在生成报表",{...fields,presentation:"process"});
    const other:ConversationItem={...failure,id:"err-2",turn_id:"turn-2",message:"other turn"};
    expect(runOutcome(detail([progress,failure,other]),"turn-1")).toMatchObject({reply:"正在生成报表",error:"执行失败: provider offline"});
    expect(runOutcome(detail([failure]),"turn-1")).toMatchObject({reply:"",error:"执行失败: provider offline"});
  });
});

describe("skill task run controls", () => {
  const latest: SkillTaskRun = { id: "new", created_at: 4, session_id: "new", turn_id: "new", scope: [] };
  const older = { ...latest, id: "old" };

  test("starting depends on the newest run even while reviewing history", () => {
    expect(latestRunStatus(null, null, null, {}).latestBusy).toBe(false);
    expect(latestRunStatus(latest, older, "completed", {}).latestBusy).toBe(true);
    expect(latestRunStatus(latest, older, "completed", { new: "running" }).latestBusy).toBe(true);
    expect(latestRunStatus(latest, older, "running", { new: "completed" }).latestBusy).toBe(false);
    expect(latestRunStatus(latest, latest, null, { new: "completed" }).latestBusy).toBe(true);
  });

  test("waiting, stopping, missing and deleted turns offer distinct actions", () => {
    for (const state of ["waiting_approval", "waiting_input"] as const) {
      expect(taskRunControls(state, false)).toEqual({ waiting: true, progress: true, stopPhase: state, refresh: false, forget: false });
    }
    expect(taskRunControls("queued", false).stopPhase).toBe("queued");
    expect(taskRunControls("stopping", false).stopPhase).toBeNull();
    expect(taskRunControls("completed", false).refresh).toBe(true);
    expect(taskRunControls("completed", true).refresh).toBe(false);
    expect(taskRunControls("missing", false)).toEqual({ waiting: false, progress: false, stopPhase: null, refresh: false, forget: true });
    expect(taskRunControls(null, true).forget).toBe(true);
  });
});

test("only explicit tokens split punctuation, keeping invalid items visible and limits after deduplication", () => {
  const text = { id: "ids", type: "text", label: "IDs", multiple: true, required: false } as const;
  const single: SkillTask = { ...task, fields: [text] };
  expect(taskParams(single, { ids: " a b，c;d\r\n a b，c;d " }).params.ids).toEqual(["a b，c;d"]);
  const batch = { ...text, split: "tokens", pattern: "^[A-Z]$", min_items: 2, max_items: 3 } as const;
  const input = { ...task, fields: [batch] };
  expect(taskTextInput(batch, "B,A，A；B; C\tC\nC")).toEqual({ values: ["B", "A", "C"], duplicates: 4, invalid: [], problem: null });
  expect(taskParams(input, { ids: "B,B" }).problems.ids).toEqual({ kind: "min_items", limit: 2 });
  expect(taskParams(input, { ids: "A B C D" }).problems.ids).toEqual({ kind: "max_items", limit: 3 });
  expect(taskParams(input, { ids: "A B C ?" }).problems.ids).toEqual({ kind: "max_items", limit: 3 });
  expect(taskParams(input, { ids: "A B ?" }).problems.ids).toEqual({ kind: "pattern", values: ["?"] });
  expect(taskParams(input, { ids: "A B ?" }).params.ids).toBeUndefined();
  expect(taskParams(input, { ids: "， ; " }).problems).toEqual({});
  expect(taskParams(input, { ids: "C;A，C" }).params.ids).toEqual(["C", "A"]);
});

test("multiline and advanced are presentation choices, preserving drafts, parameter order and scalar quoting", () => {
  const input: SkillTask = { ...task, fields: [
    { id: "note", label: "Note", type: "text", required: false, multiple: false, multiline: true, advanced: true, max_length: 3 },
    { id: "fast", label: "Fast", type: "switch", required: false, default: false },
  ] };
  const values = restoreForm(input, { note: " 📦\nB " });
  expect(values.note).toBe(" 📦\nB ");
  const { params, problems } = taskParams(input, values);
  expect(problems).toEqual({});
  expect(params).toEqual({ note: "📦\nB", fast: false });
  expect(taskPrompt("test", input, params)).toContain('  note: "📦\\nB"\n  fast: false');
  expect(taskParams(input, { note: "📦\nBC" }).problems.note).toEqual({ kind: "too_long", limit: 3 });
});
