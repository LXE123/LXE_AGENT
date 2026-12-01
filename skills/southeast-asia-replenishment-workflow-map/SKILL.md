---
name: southeast-asia-replenishment-workflow-map
description: 东南亚备货与报表导航。按用户需求分清备货计算、库存动销合并和指定来源导出。
type: replenishment
---

# 东南亚备货能力导航

- 明确要生成越南备货清单时，使用 `vietnam-replenishment`，按其九表模板、三份雅仓报表和计算规则交付。
- 导出菲律宾或越南的库存、动销或仓库数据，使用 `overseas-warehouse-reports`。默认合并菲律宾雅仓 PH8805 与马帮 TMS PH1，或越南雅仓 VN8806 与马帮 TMS VN1。
- 明确要导出某个 ERP 的原始报表，或单独登录上马、雅仓，使用 `overseas-warehouse-reports` 内对应的入口。仓库、筛选和登录规则见该 Skill。
- 只问流程或支持范围时直接解释。只说“备货”且上下文不足时，先确认是 Amazon 还是东南亚。Amazon 使用 `amazon-replenishment`。
