// A realistic two-turn conversation for visual review captures. Placeholder
// data only: no real store, SKU or account names.
import type { SessionMessage } from "../../src/api/payloads";

const turn = (turn_id: string, status: "completed" | "error" = "completed") =>
  ({ turn_id, status, elapsed_ms: 48_000, forkable: true });

export function showcaseMessages(directory: string): SessionMessage[] {
  const one = turn("one"), two = turn("two");
  const answer = [
    "已汇总示例店铺 **11 月**的退货数据，主要结论如下：",
    "",
    "## 退货概况",
    "",
    "- 总订单 **4,812** 单，退货 **163** 单，退货率 **3.4%**，比上月下降 0.6 个百分点。",
    "- 退货集中在 `SKU-A102` 和 `SKU-B215` 两个款式，合计占退货量的 41%。",
    "- 主要原因是**尺码偏小**（52 单）和**颜色与图片不符**（31 单）。",
    "",
    "| SKU | 订单数 | 退货数 | 退货率 | 主要原因 |",
    "| --- | ---: | ---: | ---: | --- |",
    "| SKU-A102 | 620 | 38 | 6.1% | 尺码偏小 |",
    "| SKU-B215 | 455 | 29 | 6.4% | 颜色不符 |",
    "| SKU-C330 | 1,204 | 21 | 1.7% | 物流破损 |",
    "",
    "> 注意：有 12 单退货原因为空，没有计入原因统计。",
    "",
    "## 建议",
    "",
    "1. 在 `SKU-A102` 详情页补充尺码对照表。",
    "2. 重新拍摄 `SKU-B215` 的主图，校正色差。",
    "",
    "完整明细已导出到 [退货汇总.xlsx](./reports/退货汇总.xlsx)，计算脚本如下：",
    "",
    "```python",
    "import pandas as pd",
    "",
    "orders = pd.read_csv(\"orders.csv\")",
    "returns = orders[orders.status == \"returned\"]",
    "rate = returns.groupby(\"sku\").size() / orders.groupby(\"sku\").size()",
    "print(rate.sort_values(ascending=False).head(10))",
    "```",
  ].join("\n");
  const messages: Array<Pick<SessionMessage, "role" | "content" | "attachments" | "artifacts"> & { group: string; turn: typeof one }> = [
    { group: "u1", turn: one, role: "user", content: "帮我汇总一下 11 月的退货数据，看看哪些款式退货最多、为什么退。",
      attachments: [{ attachment_id: "showcase-orders", name: "orders.csv", media_type: "text/csv", size_bytes: 248_512 }] },
    { group: "r1", turn: one, role: "assistant", content: [
      { type: "thinking", thinking: "先读订单文件看看列名，再按 SKU 汇总退货数和退货原因。" },
      { type: "text", text: "我先看一下订单文件的结构。" },
      { type: "tool_call", id: "c1", name: "read", arguments: { path: "orders.csv", limit: 20 } },
    ] },
    { group: "r1", turn: one, role: "tool", content: [{ type: "tool_result", tool_call_id: "c1",
      content: "order_id,sku,status,return_reason,created_at\n100231,SKU-A102,returned,尺码偏小,2026-11-02\n…" }] },
    { group: "r1", turn: one, role: "assistant", content: [
      { type: "tool_call", id: "c2", name: "exec", arguments: { command: "python scripts/return_rate.py --month 2026-11", cwd: directory } },
    ] },
    { group: "r1", turn: one, role: "tool", content: [{ type: "tool_result", tool_call_id: "c2", is_error: true,
      content: [
        { type: "text", text: "Traceback (most recent call last):\n  File \"scripts/return_rate.py\", line 4\nModuleNotFoundError: No module named 'pandas'" },
        { exit_code: 1 },
      ] }] },
    { group: "r1", turn: one, role: "assistant", content: [
      { type: "text", text: "脚本缺少 pandas，我换用项目自带的 Python 环境重新运行。" },
      { type: "tool_call", id: "c3", name: "exec", arguments: {
        command: ["uv run python scripts/return_rate.py \\", "  --month 2026-11"].join("\n"), cwd: directory,
      } },
      { type: "tool_call", id: "c4", name: "write", arguments: { file_path: directory + "/reports/退货汇总.xlsx", content: "(binary)" } },
    ] },
    { group: "r1", turn: one, role: "tool", content: [
      { type: "tool_result", tool_call_id: "c3", content: "SKU-B215 0.064\nSKU-A102 0.061\nSKU-C330 0.017" },
      { type: "tool_result", tool_call_id: "c4", content: "wrote reports/退货汇总.xlsx" },
    ], artifacts: [{ artifact_id: "showcase-report", name: "退货汇总.xlsx", turn_id: "one", tool_call_id: "c4" }] },
    { group: "r1", turn: one, role: "assistant", content: [{ type: "text", text: answer }] },
    { group: "u2", turn: two, role: "user", content: "好的，再把 SKU-A102 的差评原文列出来，按出现次数排序。" },
    { group: "r2", turn: two, role: "assistant", content: [
      { type: "tool_call", id: "d1", name: "grep", arguments: { pattern: "SKU-A102", path: "reviews/" } },
    ] },
    { group: "r2", turn: two, role: "tool", content: [{ type: "tool_result", tool_call_id: "d1", content: "reviews/2026-11.jsonl: 27 matches" }] },
    { group: "r2", turn: two, role: "assistant", content: [{ type: "text", text: [
      "SKU-A102 共有 27 条差评，出现最多的说法：",
      "",
      "1. “比平时穿的小一码”——11 次",
      "2. “袖子偏短”——7 次",
      "3. “面料比图片薄”——4 次",
      "",
      "其余 5 条各不相同，没有明显规律。",
    ].join("\n") }] },
  ];
  return messages.map(({ group, turn, ...message }, index) => ({
    ...message, display_id: `showcase-${index}`, display_group_id: group, created_at: 1_764_550_000 + index * 20,
    turn: { ...turn, forkable: message.role === "assistant" && turn.forkable },
  }));
}
