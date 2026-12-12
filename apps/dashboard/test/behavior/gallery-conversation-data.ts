import { composeQuotedMessage } from "../../src/features/sessions/message-quotes";
import { turnCompaction } from "../features/sessions/compaction-fixture-data";
import { answer, detail, meta, thinking, tool, user } from "../features/sessions/conversation-fixture";
import { showcaseMessages } from "./conversation-showcase-fixture";

export const scenes = {
  full: "完整对话", user: "用户消息", answer: "助手回答", process: "执行过程", special: "问答与异常", files: "产出文件",
};
export type Scene = keyof typeof scenes;

const start = Date.UTC(2026, 11, 1, 2);
const turn = (id: string, minute = 0) => ({
  turn_id: id, display_group_id: id, created_at: start + minute * 60_000,
});
const output = (content: string) => ({ language: "text" as const, content });
const json = (value: unknown) => ({ language: "json" as const, content: JSON.stringify(value) });

// The two turns have the same visible structure. Only the second includes empty stream items.
function checks(month: string, withBlanks: boolean) {
  const fields = turn(month, withBlanks ? 1 : 0);
  const file = "orders-" + month + ".csv";
  return [
    user(month, "检查 " + month + " 月订单。", fields),
    ...(withBlanks ? [thinking("empty-start", "", fields)] : []),
    tool("read", "read", { detail: file, result_block: output("order_id,sku,count\n1001,SKU-A102,3") }, fields),
    ...(withBlanks ? [thinking("empty-middle", " \n", fields)] : []),
    tool("check", "exec", { detail: "uv run check.py " + file, result_block: output("OK") }, fields),
    ...(withBlanks ? [thinking("empty-end", "", fields), answer("blank", " ", { ...fields, presentation: "process" })] : []),
    answer("result-" + month, month + " 月订单没有重复编号。", fields),
  ];
}

export function sceneHistory(scene: Scene) {
  const first = turn("one"), second = turn("two", 1);
  switch (scene) {
    case "full": return showcaseMessages("/fixture");
    case "user": return detail([
      user("short", "先看退货率。", first),
      user("quoted", composeQuotedMessage([
        { text: "退货集中在 SKU-A102 和 SKU-B215 两个款式，合计占退货量的 41%。其中一款的尺码反馈比较集中，另一款主要是颜色与图片不符。", comment: "分开统计这两款。" },
        { text: "有 12 单退货原因为空。", comment: "" },
      ], "缺少原因的订单也单独列出来。"), { ...second, attachments: [
        { attachment_id: "orders", name: "11 月订单.csv", media_type: "text/csv", size_bytes: 248512 },
      ] }),
      user("long", ["请按以下要求整理月报。", "按店铺和款式拆分，保留订单编号和原始退货原因。",
        "退货率按订单数计算，取消的订单不计入分母。", "找出退货率变化最大的款式，补上环比数据。",
        "用表格列出销量、退货数、占比和最常见的反馈。", "保留原文，重复的反馈合并后标注出现次数。",
        "把缺失值集中到一个工作表，方便核对。", "最后给出三条最值得跟进的建议。",
        "导出文件时，在文件名里注明月份。"].join("\n"), turn("three", 2)),
    ]);
    case "answer": return detail([answer("report", [
      "## 11 月退货分析", "4,812 单中有 **163 单**退货，退货率为 `3.4%`。",
      "### 主要原因", "![尺码偏小 52 单，颜色不符 31 单，物流破损 17 单](./reports/reasons.svg)",
      "| 原因 | 单数 | 后续建议 |\n| --- | ---: | --- |\n| 尺码偏小 | 52 | 补充尺码表和试穿反馈 |\n| 颜色不符 | 31 | 增加自然光下的实物图 |\n| 物流破损 | 17 | 核对包装批次 |",
      "### 计算方法", "```python\nrate = len(returns) / len(orders)\nprint(f'{rate:.1%}')\n```",
    ].join("\n\n"), first)], [meta("one", { forkable: true })]);
    case "process": return detail([...checks("10", false), ...checks("11", true)], [meta("10"), meta("11")]);
    case "special": return detail([
      user("scope", "按店铺核对这份月报。", turn("turn")),
      thinking("scope", "先确认需要核对的店铺范围。", turn("turn")),
      tool("scope", "ask_user_question", {
        input_block: json({ questions: [{ id: "shop", question: "要核对哪些店铺？" }] }),
        result_block: json({ answers: [{ id: "shop", selected: ["全部店铺"] }] }),
      }, turn("turn")),
      { ...turnCompaction(), created_at: start },
      tool("read", "read", { detail: "reports/11.csv", status: "error", error_block: output("ENOENT: reports/11.csv") }, turn("turn")),
      { ...turn("turn"), kind: "error", revision: 1, id: "missing", message: "ENOENT: no such file or directory, open 'reports/11.csv'" },
    ], [meta("turn", { status: "error" })]);
    case "files": return detail([
      answer("summary", "已导出退货汇总表。", first),
      user("split", "再按原因拆分一下。", second),
      answer("split", "已分别导出明细，并附上缺失原因的订单。", second),
    ], [
      meta("one", { artifacts: [{ artifact_id: "summary", name: "11 月退货汇总.xlsx", turn_id: "one", tool_call_id: "export" }] }),
      meta("two", { forkable: true, artifacts: ["尺码偏小.csv", "颜色不符.csv", "物流破损.csv",
        "11 月全部店铺退货订单明细（缺少退货原因，待客服逐笔核实并补录）.xlsx"].map((name, i) =>
        ({ artifact_id: "file-" + i, name, turn_id: "two", tool_call_id: "split" })) }),
    ]);
  }
}
