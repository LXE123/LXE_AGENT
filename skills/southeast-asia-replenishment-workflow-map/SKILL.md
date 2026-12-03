---
name: southeast-asia-replenishment-workflow-map
description: 介绍东南亚备货的能力、阶段关系，并在需求范围不明确时导航。菲律宾或雅仓菲律宾库存报表使用 philippines-reports-export，交付雅仓与 TMS 合并报表；明确马帮 TMS 时使用对应导出 Skill。越南备货由另行安装的 six-country-replenishment 承接。
metadata:
  type: replenishment
---

# 东南亚备货能力导航

## 当前能力

| 需求 | Skill | 支持范围与产出 |
|---|---|---|
| 越南备货 | `six-country-replenishment` | 通过六国统一备货入口，按本轮越南模板和当前数据计算并交付清单 |
| 菲律宾库存动销与库存列表 | `philippines-reports-export` | 雅仓 PH8805 两份报表加马帮 TMS PH1，按 SKU 相加对应字段；一次交付两份 XLSX，各含雅仓原表和合并结果 |
| 雅仓数据导出 | `yacang-reports-export` | 库存动销、当前库存及全局产品资料；可独立交付，也可提供越南计算输入 |
| 上马 ERP 数据导出 | `shangman-products-export` | 当前账号可见的商品、库存和销量原始 XLSX；后续备货计算尚未接通 |
| 马帮 TMS 数据导出 | `mabang-tms-products-export` | 菲律宾 PH1、越南 VN1 或明确选择的当前账号全部仓库；原字段与同仓 SKU 汇总在同一张表，全部仓库按实际仓库分别交付文件；未指定仓库先询问，后续备货计算尚未接通 |

数据范围由用户要求、账号和对应 Skill 决定，不推断平台固定对应某个国家。巴西数据另见独立的 `mabang-brazil-reports-export`，不属于东南亚能力，也不连接越南计算。

## 技能选择

- 用户要求菲律宾或雅仓菲律宾的库存动销、库存列表或仓库数据时，读取 `philippines-reports-export`，自动取得雅仓 PH8805 与马帮 TMS PH1 数据并交付完整两文件结果。明确要求马帮 TMS 时使用其独立导出 Skill；要求创建日期筛选或多个仓库时先确认需求。
- 明确要计算或生成越南备货清单，在六国 Skill 和配套执行端已安装时，按 `six-country-replenishment` 的越南说明执行。查询已有结果或解释参数也由该 Skill 说明，不能把查询当作重新生成。
- 除上述菲律宾合并流程外，明确要导出某个 ERP 的数据时读取对应导出 Skill；登录衔接由该 Skill 说明。
- 雅仓菲律宾为 PH8805、越南为 VN8806；马帮 TMS 菲律宾为 PH1、越南为 VN1。除菲律宾合并流程外，各系统数据不互相替代，马帮 ERP 与 TMS 也不混用。
- 普通越南仓库数据请求没有已确认来源时，先询问雅仓还是马帮 TMS。已明确来源后使用对应 Skill 的仓库与报表规则，不改变雅仓单仓、多仓、默认四仓和全局产品资料能力。
- 只问整体流程或支持范围时，依据本 Map 解释，不执行业务命令。
- 要准备东南亚数据但来源不明确时，先确认上马、雅仓、马帮 TMS 或所需组合，不默认导出所有平台。要计算其他地区的备货时，说明当前仅支持相应数据采集，不把原始报表当作备货建议。
- 只说“备货”且上下文无法判断业务模块时，先确认 Amazon 还是东南亚，不凭国家名称推断。Amazon 流程使用 `amazon-replenishment`。

越南仓独立导出的来源不明时，桌面复用已有 `ask_user_question` 单选；该轮只提问，等待明确选择后按对应 Skill 执行。非桌面渠道普通提问等待回复。来源已确定但 TMS 仓库不明时，使用 TMS Skill 的 PH1、VN1、全部仓库问题。

```json
{"questions":[{"id":"erp","question":"请选择数据来源","multi_select":false,"options":[{"label":"雅仓"},{"label":"马帮 TMS"}]}]}
```

## 阶段关系

- **完整越南任务**：按六国统一备货入口读取本轮模板、获取当前来源、核对头程与实发、计算并交付最终清单。细节由 `six-country-replenishment` 的越南说明决定。
- **菲律宾库存动销与库存列表**：雅仓 PH8805 取数 → TMS PH1 取数 → 本地校验与按 SKU 合并 → 交付两份报表。具体字段对应和来源口径由 `philippines-reports-export` 说明。
- **独立导出或数据准备**：所选 ERP 取数与校验 → 交付报表。除上述已定义流程外，其他东南亚来源目前到此为止，不套用 Amazon 或越南算法，也不自行跨来源合并。
- 阶段之间使用命令返回的真实文件路径和来源信息。失败时保留已完成阶段及实际错误，按对应 Skill 处理；已经完成的执行和交付不重复。

命令参数、认证、筛选、输入校验和失败恢复规则由各业务 Skill 维护。
