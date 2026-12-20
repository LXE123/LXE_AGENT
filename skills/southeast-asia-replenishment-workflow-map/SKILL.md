---
name: southeast-asia-replenishment-workflow-map
description: 东南亚备货与报表导航。海外仓报表和登录使用 overseas-warehouse-reports，越南备货使用另行安装的 six-country-replenishment。
metadata:
  name_zh: 东南亚备货流程导览
  type: replenishment
---

# 东南亚备货能力导航

- 生成越南备货清单、查询已有结果或解释计算参数时，按另行安装的 `six-country-replenishment` 的越南说明执行。生成清单需要配套执行端、本轮模板和当前数据。
- 导出菲律宾或越南的库存、动销或仓库数据，使用 `overseas-warehouse-reports`。默认合并菲律宾雅仓 PH8805 与马帮 TMS PH1，或越南雅仓 VN8806 与马帮 TMS VN1，一次交付库存动销和库存列表两份报表。
- 明确要导出某个 ERP 的原始报表，或单独登录上马、雅仓，使用 `overseas-warehouse-reports` 内对应的入口。仓库、筛选和登录规则见该 Skill。
- 只问流程或支持范围时直接解释。只说“备货”且上下文不足时，先确认是 Amazon 还是东南亚。Amazon 使用 `amazon-replenishment`。
