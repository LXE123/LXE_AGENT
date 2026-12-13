// A realistic two-turn conversation for visual review captures. Placeholder
// data only: no real store, SKU or account names.
import { answer as textItem, detail, meta, thinking, tool, user } from "../features/sessions/conversation-fixture";

export function showcaseMessages(directory: string) {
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
  const one = { turn_id: "one", display_group_id: "r1", created_at: 1764550000000 };
  const two = { turn_id: "two", display_group_id: "r2", created_at: one.created_at + 180000 };
  const input = (value: object) => ({ language: "json" as const, content: JSON.stringify(value, null, 2) });
  const output = (content: string) => ({ language: "text" as const, content });
  const command = "python scripts/return_rate.py --month 2026-11";
  const retry = ["uv run python scripts/return_rate.py "+String.fromCharCode(92), "  --month 2026-11"].join("\n");
  return detail([
    user("showcase-0","帮我汇总一下 11 月的退货数据，看看哪些款式退货最多、为什么退。", {...one,display_group_id:"u1",
      attachments:[{attachment_id:"showcase-orders",name:"orders.csv",media_type:"text/csv",size_bytes:248512}]}),
    textItem("showcase-1:0","我先看一下订单文件的结构。",{...one,presentation:"process"}),
    thinking("showcase-1:1","先核对订单号和退货状态，避免同一笔订单被重复统计。",one),
    thinking("showcase-1:2","再按 SKU 汇总退货数量和原因。",one),
    tool("c1","read",{detail:"orders.csv",input_block:input({path:"orders.csv",limit:20}),
      result_block:output("order_id,sku,status,return_reason,created_at\n100231,SKU-A102,returned,尺码偏小,2026-11-02\n…")},one),
    tool("c2","exec",{detail:command,status:"error",input_block:input({command,cwd:directory}),
      error_block:input([{type:"text",text:"Traceback (most recent call last):\n  File \"scripts/return_rate.py\", line 4\nModuleNotFoundError: No module named 'pandas'"},{exit_code:1}])},one),
    textItem("showcase-5:0","脚本缺少 pandas，我换用项目自带的 Python 环境重新运行。",{...one,presentation:"process"}),
    tool("c3","exec",{detail:retry,input_block:input({command:retry,cwd:directory}),result_block:output("SKU-B215 0.064\nSKU-A102 0.061\nSKU-C330 0.017")},one),
    tool("c4","write",{detail:directory+"/reports/退货汇总.xlsx",input_block:input({file_path:directory+"/reports/退货汇总.xlsx",content:"(binary)"}),result_block:output("wrote reports/退货汇总.xlsx")},one),
    textItem("showcase-7:0",answer,one),
    user("showcase-8","好的，再把 SKU-A102 的差评原文列出来，按出现次数排序。",{...two,display_group_id:"u2"}),
    tool("d1","grep",{detail:"SKU-A102",input_block:input({pattern:"SKU-A102",path:"reviews/"}),result_block:output("reviews/2026-11.jsonl: 27 matches")},two),
    textItem("showcase-11:0",[
      "SKU-A102 共有 27 条差评，出现最多的说法：",
      "",
      "1. “比平时穿的小一码”——11 次",
      "2. “袖子偏短”——7 次",
      "3. “面料比图片薄”——4 次",
      "",
      "其余 5 条各不相同，没有明显规律。",
    ].join("\n"),two),
  ], [meta("one",{elapsed_ms:48000,forkable:true,artifacts:[{artifact_id:"showcase-report",name:"退货汇总.xlsx",turn_id:"one",tool_call_id:"c4"}]}),
    meta("two",{elapsed_ms:48000,forkable:true})]);
}
