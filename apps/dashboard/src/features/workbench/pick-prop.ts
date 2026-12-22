import type { HomePick } from "@lxe/desktop-protocol";

// Presentation only. Match the intended use before the title. Descriptions and
// department names often mention unrelated activities, so never match on them.
const purposes = [
  ["calculator", /财务|报销|核算|对账|结算|发票|薪资|工资|利润|预算|成本|会计|税务|\b(finance|accounting|expenses?|reimbursement|payroll|invoices?|budget)\b/i],
  ["parcel", /采购|物流|仓储|库容|库存|入仓|补货|备货|发货|货件|配送|装箱|包裹|履约|店铺订单|订单与售后|货源|\b(shipping|logistics|inventory|procurement|fulfillment|warehouse)\b/i],
  ["plane", /沟通|协作|通知|邮件|消息|联络|客服|回复|群发|\b(e?mail|communication|collaboration|messaging|notifications?|reply)\b/i],
  ["palette", /设计|创意|绘图|作图|生图|海报|配色|美工|修图|剪辑|\b(design|creative|illustration|poster|palette)\b/i],
  ["document", /文档|行政|人事|招聘|入职|合同|写作|文案|纪要|周报|简历|审批|商品维护|商品管理|\b(documents?|writing|minutes|contracts?|onboarding|recruiting)\b/i],
  ["chart", /分析|统计|趋势|报表|洞察|流量|商机报告|关键词研究|店铺经营|广告(复盘|投放|促销)|\b(analytics|analysis|statistics|trends?|reports?|dashboard)\b/i],
  ["lens", /搜索|搜图|查询|检索|查找|调研|选品|对标|初筛|验证竞品|商品详情|商品评论|畅销榜|\b(search|lookup|research|query|product detail)\b/i],
] as const;

export type PickProp = (typeof purposes)[number][0] | "spark";

export function propForPick({ scene, title }: Pick<HomePick, "scene" | "title">): PickProp {
  for (const label of [scene, title]) {
    const text = label.replace(/[-_]/g, " ");
    const match = purposes.find(([, pattern]) => pattern.test(text));
    if (match) return match[0];
  }
  return "spark";
}
