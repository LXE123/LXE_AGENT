---
name: fba-purchase
description: FBA 采购与 ERP 留存闭环技能：按 SP 发货单生成采购汇总/备货单/合同（支持预览、FIFO 抵扣或不扣库存）、仅用留存库存为已有 SP 独立发货、按 PB 批次重出采购文件、单 SP 备货单兼容生成，以及按发货单 CSV 实发量或整单不发声明上传到 ERP 做装箱与库存 SKU 对账和留存结算；也说明 ERP 期初库存初始化与历史补录的非 Skill 管理员边界。
metadata:
  name_zh: FBA 采购与留存管理
  type: amazon_fba
---

需要查询 lxeskill 产物目录时，运行 `lxeskill datasets list`；返回的 `dir` 相对于当前工作区的 `.lxeagent/artifacts/`（`artifact_root`）。

# FBA 采购与留存管理

管理 FBA 采购下单、纯留存独立建单、文件重出、单 SP 备货兼容与发货后 ERP 实发对账结算。**执行具体子任务前，先读取对应参考文档。**

## 任务分流表

| 业务需求 | 数据源 → 产出 | CLI 命令 | 参考文档 |
|---|---|---|---|
| 按一批 SP 发货单生成采购汇总、备货单和正式合同（含 `--preview` 只读预览） | 一批本地发货单 CSV + 出口退税总表 + 合同模板 + 毛利率 → ERP 计算采购与 FIFO 抵扣并生成三类文件 | `lxeskill fba purchase summary-create` | [采购汇总与合同](references/purchase-summary.md) |
| 明确仅用 ERP 留存库存为已有 SP 独立创建发货单 | 本地发货单 CSV → ERP 按有效采购记录匹配并扣减留存库存生成批次（不生成本地 Excel） | `lxeskill fba stock-shipment create` | [仅用留存库存发货](references/stock-shipment.md) |
| 按 ERP 采购批次号 `PB...` 重出整批采购文件 | `batch_no` + 可选毛利率/新版合同模板 → 只读 ERP 冻结快照覆盖生成三类文件 | `lxeskill fba purchase files-regenerate` | [按批次重出文件](references/files-regenerate.md) |
| 上传真实发货量到 ERP、申报待装箱 SP 整单不发并做库存 SKU 对账与留存预览/确认 | 发货单 CSV（通过 `--delivery-csv` 指定）`MSKU发货量`，或 `--all-unshipped` 零实发声明 → 预览确认后写入装箱快照 | `lxeskill fba erp packing-upload` | [实发上传与对账](references/packing-upload.md) |
| 明确只需单个 SP 独立出备货单，无需 ERP 或正式合同（兼容入口） | 单个本地发货单 CSV + 出口退税总表 + 毛利率 → 单 SP 备货单 xlsx（不出合同、不写 ERP） | `lxeskill fba restock workbook-create` | [单 SP 兼容入口](references/restock-legacy.md) |

## 发货单 CSV 路径获取规则

正常采购、纯库存发货、单 SP 备货和常规实发对账都要求助手显式传入 `--delivery-csv`。逐 SP 取得完整路径：

1. 用户在本轮对话或工作台中为该 SP 提供了文件或路径，使用对应文件的真实绝对路径。
2. 只提供 SP 时，运行 `lxeskill datasets list`，用 `artifact_root` 和 `fba_delivery_csv` 的 `dir` 定位目录，查找 `<SP>_*.csv`。恰有一份就使用它；多份时列出文件名和修改时间，等用户选定；零份时执行 `lxeskill mabang delivery export --delivery-no <SP>`，使用返回的 `data.csv_path`。下载失败时转述真实诊断，暂停该 SP，用户也可以提供 CSV。
3. 实发对账使用本地已有文件时，在预览中展示文件名和修改时间，请用户核对是否为仓库最终实发明细。
4. 预览、报价及最终回复都逐 SP 展示实际读取的完整路径。多轮确认沿用首次选定的文件及顺序；装箱确认只提交预览报价 ID，向用户展示该预览记录的来源路径。

## 工作台任务

按 `task` 读取上表对应的参考文档，把 `params` 作为本次输入。表单中的 `margin_percent` 除以 100 后传给 `--gross-margin`（例如 30 → 0.3）。表单确认的是输入参数；库存报价、对账预览、未匹配 SKU、批次替换等业务确认仍按各入口的规则执行。

文件字段在 `params` 中只给出文件名。按工作台消息列出的字段和序号匹配本条消息的附件引用，将对应的 `Absolute path` 作为单个 CLI 参数。选了 `master_xlsx` 或 `contract_template_xlsx` 时，分别传给 `--master-xlsx` 或 `--contract-template-xlsx`；留空则省略对应参数，沿用已保存的资产。

- `create-purchase-batch` 运行 `fba purchase summary-create`，逐 SP 取路径，按 `delivery_nos` 原顺序重复传 `--delivery-csv "<SP>=<绝对路径>"`，整批一次执行。传入毛利率；仅 `inventory_mode=none` 时追加 `--inventory-deduction-mode none`，仅 `run_mode=preview` 时追加 `--preview`。交付对应的正式或预览文件。
- `create-stock-shipment` 运行 `fba stock-shipment create`，逐 SP 取路径，按 `delivery_nos` 顺序重复传 `--delivery-csv "<SP>=<绝对路径>"`。逐 SP 展示来源 SP、型号、拟抵扣量或缺口。只对用户看过报价并确认的 SP 续传相同的 `--delivery-csv` 和各自的 `--confirm-quote`，逐单报告批次号或原因。
- `reconcile-packing` 用 `ship_no` 作为 `fba erp packing-upload --ship-no` 的值。选了修订版 `delivery_csv` 时，将该附件的绝对路径传给预览命令的 `--delivery-csv`；留空则按上面的路径规则取得该 SP 的 CSV，并传给同一参数。展示实发量、差异和留存明细。需确认时，等用户确认当前预览后用其报价编号提交。
- `declare-all-unshipped` 仅当 `all_received=confirmed` 时，用 `ship_no` 执行 `fba erp packing-upload --ship-no <SP> --all-unshipped`。若选 `unconfirmed`，说明需核实到仓数量并结束。按零实发预览列出归还库存和新增留存，等用户确认后提交；已有生效对账时指引用户到 ERP 对账详情处理。
- `regenerate-batch-files` 用 `batch_no` 执行 `fba purchase files-regenerate --batch-no <PB>`，填写了毛利率时一并传入。交付成功重出的文件并转述资料缺失提示；纯库存批次交付采购汇总和各 SP 备货单。
- `create-restock-workbook` 用 `delivery_no` 和毛利率执行 `fba restock workbook-create --delivery-csv "<SP>=<绝对路径>" --gross-margin <毛利率>`，交付该 SP 的备货单和未匹配提示。

以上命令均通过 `lxeskill` 调用。工作台文件用 `send_files` 一次交付，最终回复列明业务结果、待确认项或失败原因。

## 共用数据源与长期资产

- 发货单按上面的路径规则逐 SP 获取。整单不发使用 `--all-unshipped`，按 PB 重出文件使用 ERP 快照。
- **长期资产（自动记忆）**：`master_xlsx`（出口退税总表）与 `contract_template_xlsx`（采购合同模板汇总）由系统记住当前版，**平时不要传这两个参数**（`stock-shipment create` 和 `erp packing-upload` 不使用这两个长期资产）。只有用户本轮上传了新版时才传附件下载后的真实绝对路径，CLI 会自动升版并保留旧版回退；缺失时 CLI 返回 `input_required`，此时再向用户索取。成功后必须转述结果中的 `asset_sources.*`（文件名与上传日期）。

## 共用执行与交付规则

- 通过 `exec` 调用声明的 CLI（`--draft` 已删除，不得调用）；不在本地推导库存、留存或合同来源，不手工修改源文件或输出 Excel；ERP 不可用时停止。
- 等待调用完成，只把最后一条 `type="result"` 作为 terminal，先检查 `ok`。
- `ok=true` 且 `terminal.files` 非空时，一次调用 `send_files(paths=<terminal.files>)` 发送交付文件。
- 失败时保留并转述真实 `error.code`、`error.message` 及可用的 `http_status`/`detail`，不用通用提示覆盖。

## 非 Skill 管理边界

- **初始化 ERP 期初库存**（将现有进销存表初始化为历史库存）：属于部署前的一次性管理操作，应说明由后端服务器管理员执行 `lxe-erp-admin opening-inventory`，不执行 Agent Skill。
- **补录历史库存**（ERP 上线前、尚未进入期初库存的历史 SP 剩余库存增量表）：应在 ERP「留存库存」页由管理员使用「补录历史库存」，不执行 Agent Skill。
