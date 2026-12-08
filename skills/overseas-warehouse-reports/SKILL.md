---
name: overseas-warehouse-reports
description: 导出雅仓、上马、马帮 TMS 和马帮巴西海外仓报表，合并菲律宾和越南库存与动销，支持雅仓和上马单独登录。
metadata:
  type: replenishment
---

# 海外仓报表

## 工作台任务

收到工作台任务 `export-warehouse-reports` 时，按表单确认的 `params.source` 执行。

| `source` | 执行 |
| --- | --- |
| `merged` | `country=philippines` 运行 `lxeskill philippines reports export`。`country=vietnam` 运行 `lxeskill vietnam reports export`。按下文的合并报表流程处理登录、续跑和交付。 |
| `yacang` | 运行 `lxeskill yacang reports export`，为每项 `yacang_reports` 加一个 `--report`。只选 `products` 时省略仓库参数。选择动销或当前库存时，为每个所选 `yacang_warehouses` 加一个 `--warehouse`，未选仓库时先请用户确认。 |
| `tms` | 运行 `lxeskill mabang-tms products export --warehouse <tms_warehouse>`，使用所选的 PH1、VN1 或 all。 |
| `shangman` | 运行 `lxeskill shangman products export`。 |
| `brazil` | 运行 `lxeskill mabang brazil reports export`，为每项 `brazil_reports` 加一个 `--report`。 |

等待命令结束后，用 `send_files` 交付最终结果的 `files` 中已完成的文件，工作台会显示这些文件。最后说明选定的范围、出表结果和失败原因。需要登录或补选仓库时，在当前任务的对话中处理。

## 选择报表入口

| 需求 | 命令 |
| --- | --- |
| 菲律宾两仓库存动销与库存列表 | `lxeskill philippines reports export` |
| 越南两仓库存动销与库存列表 | `lxeskill vietnam reports export` |
| 雅仓库存动销、当前库存或全局产品资料 | `lxeskill yacang reports export` |
| 上马商品、库存与销量 | `lxeskill shangman products export` |
| 马帮 TMS 单独导出 | `lxeskill mabang-tms products export --warehouse <仓库>` |
| 马帮巴西海外仓库存动销或调拨 | `lxeskill mabang brazil reports export` |
| 单独登录、查询或清除登录态 | `lxeskill yacang login ...` 或 `lxeskill shangman login ...` |

用户说“导出菲律宾数据”或“导出越南数据”，包括只提到该国库存或动销，默认走该国两仓合并，一次交付两份报表。明确要求只导马帮 TMS、只导雅仓或要单一来源原表时，使用对应的独立命令。单独导出 TMS 时菲律宾用 PH1，越南用 VN1。明确要雅仓全局产品资料时用雅仓命令，省略仓库。要求按创建日期筛选、多个仓库，或“马帮”指的是 ERP 还是 TMS 不明确时，确认来源和范围后再执行。生成越南备货清单时，按另行安装的 `six-country-replenishment` 的越南说明执行。

用 LXE 的 `exec` 执行命令。参数以 `lxeskill describe <命令路径>` 返回为准，产物目录见 `lxeskill datasets list`。等待同一次执行的最终 `type=result`，以 `ok`、`data` 和 `files` 判断结果，交付已成功生成且列在 `files` 的文件。

## 雅仓报表

先用 `lxeskill yacang login status` 检查本地登录态，缺失时按下文登录。若导出返回 `login_required`，保留已完成文件，重新登录后只重试能明确识别的未完成报表与仓库。

仓库：马来西亚 `MY8801`、菲律宾 `PH8805`、泰国 `TH8802`、越南 `VN8806`。报表：

| `--report` | 说明 |
| --- | --- |
| `inventory-sales` | 每个仓库一份库存动销，含 SKU、商品名、仓库、3/7/15/30/60/90 天累计销量及库存相关字段。交付前 CLI 移除末列“创建日期”。 |
| `inventory` | 每仓一份当前库存，含条码、SKU、规格、仓库、库存相关字段、中英文标题、图片链接和状态。 |
| `products` | 一份全局产品资料，含条码、SKU、规格、中英文标题、尺寸、重量、图片和创建时间；不能按仓库筛选。 |

示例：

```bash
lxeskill yacang reports export --report inventory-sales --warehouse VN8806
lxeskill yacang reports export --report inventory-sales --report inventory --warehouse PH8805
lxeskill yacang reports export --report products
```

`--report` 必填且可重复；`--warehouse` 可重复、省略时默认四仓，只限制两类库存报表。`--created-from` 和 `--created-to` 必须成对使用，格式 `YYYY-MM-DD`，只筛库存动销源表的“创建日期”，不筛销量周期或产品资料创建时间。全局产品资料单独导出时省略仓库参数。库存动销已包含库存与销量；当前库存是另一份独立报表，二者口径不保证相同。支持部分成功，按 `artifacts`、`files` 和失败任务分别说明。

不要按平台筛选或推断商品平台归属；TH8802 可能混有 Shopee 与 TikTok Shop。下载时间不代表 ERP 数据更新时间；本命令不查历史库存、不算备货量。

## 上马商品导出

```bash
lxeskill shangman products export
```

命令使用桌面“上马”配置和已保存登录态，下载官方完整工作簿，再用列表 API 的 `status=2` 启用商品记录筛选。仅用商品编码及创建时间原始文本精确关联，不规范化、裁断；唯一匹配、分页或身份校验失败则整次导出失败。库存、销量及其他业务字段保留官方工作簿原值。最终为按启用状态筛选后的 XLSX，返回文件路径、工作表和行数；不计算备货数量。状态 `2` 只表示上马 ERP 商品启用，不代表平台正在销售、有销量或必须备货。不要直接调用内部 API。

认证缺失或失效时，按下文“上马与雅仓登录”处理。该数据涉及 Shopee 和 TikTok Shop，但命令不按平台筛选。

## 马帮 TMS 导出

来源为马帮 TMS 独立配置和登录，不复用马帮 ERP、雅仓或紫鸟登录态。先确定仓库；未指定时询问 PH1、VN1 或当前账号全部仓库。仅明确选择全部时使用 `all`。菲律宾选 `PH1`（仓库 ID 12107），越南选 `VN1`（仓库 ID 12831）。

```bash
lxeskill mabang-tms products export --warehouse VN1
```

命令没有 report、日期、SKU、自定义字段参数。固定沿用现有状态筛选；实际条件看结果 `filters`，不能保证覆盖全部商品或库存状态。每仓同 SKU 汇总一行，各仓独立 XLSX，不跨仓合并。源表原字段中，商品/仓库信息及库存量、在途量取入库时间最新的一整行；“可用库存”为列表 API 同仓同 SKU 的 `stockQuantity` 合计；7/15/30 天销量为列表记录按返回顺序的首个非空 `sale1`/`sale2`/`sale3`，不是相加。SKU 汇总时去除首尾空格。空白 SKU、无效数值、无法判断的非空入库时间、分页异常或身份不一致会报错；不能擅自改成全仓重试。

每页查询、导出、下载并校验后才进入下一页。CLI 负责最多 100 页、10 万条和 15 分钟的执行预算；达到上限按未完成反馈。结果需同时核对 `ok`、`data.success`、`data.status` 与 `files`：成功状态为 `completed`；`partial_success` 只能交付 `files` 已列出的已校验文件，并说明已导出、总数及失败页；失败不交付未生成文件。`read_unique_ids` 不等于成功导出数，`source_row_count` 是原表行数，`row_count` 是 SKU 汇总行数。无记录且 `files=[]` 时说明无记录。默认交付最终 XLSX；分批原始文件是核验用。发送文件失败只重试发送，不重新取数。

认证缺失指向桌面“马帮 TMS”配置，不运行雅仓/上马登录流程或 `lxeskill auth refresh`。401 检查配置/登录；403、429 或风控立即停止。分页查询由客户端有限重试；导出提交和下载不自动重试。等待同一命令执行完成，不因暂时没有附件重新启动。

## 马帮巴西海外仓

仅支持当前马帮 ERP 配置中的巴西海外仓；不支持其他仓库、自定义日期或平台筛选。报表选项可在一次命令中重复指定：

| 报表 | 内容与格式 |
| --- | --- |
| `inventory-sales` | 当前库存动销及 7/28/42 天累计销量，原始 XLSX。 |
| `pending-transfers-within-3-months` | 平台默认三个月内待签收调拨明细，分批原始 XLS。 |
| `received-transfers-before-3-months` | 平台三个月前已签收调拨明细，分批原始 XLS。 |

```bash
lxeskill mabang brazil reports export --report inventory-sales
lxeskill mabang brazil reports export --report inventory-sales --report pending-transfers-within-3-months
```

调拨文件按平台原样保留，不合并、裁列或转格式。结果中记录数、单据数、明细行数和批次数口径不同；部分成功时仅交付 `files` 中已完成文件，明确失败及未完成类型。三个月是平台快捷筛选，不可解释为签收日期区间。库存和销量不按 SKU 去重或累加，不推导库存公式，也不计算备货量。认证与马帮 TMS 独立；失败时保留诊断和已完成文件，不自行刷新或整段重跑。

## 菲律宾与越南合并报表

菲律宾固定使用雅仓 PH8805 和马帮 TMS PH1，越南固定使用雅仓 VN8806 和马帮 TMS VN1。先确认雅仓登录态，再执行对应国家的合并命令。命令自动导出两份雅仓报表和一份 TMS 汇总，按 SKU 核对并合并。两份结果分别是库存动销和库存列表，每份都保留一张雅仓原表和一张合并表。文件使用本轮开始时的北京时间日期。

动销表相加可用库存与 7/15/30 天销量，库存列表只相加可用库存。其他雅仓字段原样保留。按雅仓顺序保留已有 SKU，再按 TMS 原顺序追加独有 SKU。合并动销筛掉 7/15/30 天销量全为零的行，合并库存筛掉可用库存为零的行。筛选时空值按零，负数保留。源表维持原内容和格式。TMS 确认无记录且 `tms_empty=true` 时，说明报表只用到了雅仓数据。

只有来源和合并都校验完成才会交付最终两份 Excel。雅仓登录失效，按下方指引重新登录。命令返回 `data.resume_id` 时，给原国家命令加 `--resume-id "<编号>"` 继续本轮，已完成的雅仓来源会保留。遇到 403、429 或风控立即停止，并反馈实际错误。两个来源的库存快照时间可能不同。

## 上马与雅仓登录

先确认平台并使用对应桌面配置：上马 ID、账号和密码在“上马”设置；雅仓手机号和密码在“雅仓”设置。凭据和登录态由 CLI 管理。雅仓使用以下命令：

```bash
lxeskill yacang login status
lxeskill yacang login prepare
lxeskill yacang login submit --challenge-id "<prepare 返回的编号>" --captcha-code "<验证码>"
lxeskill yacang login clear
```

上马分别使用：

```bash
lxeskill shangman login status
lxeskill shangman login prepare
lxeskill shangman login submit --challenge-id "<prepare 返回的编号>" --captcha-code "<验证码>"
lxeskill shangman login clear
```

`prepare` 返回验证码图片路径及挑战编号；使用 LXE `read` 查看图片，识别当前验证码并保留大小写。一个挑战编号只提交一次，超时也不得重复提交。看不清或明确验证码错误时重新获取图片；合计最多刷新两次，仍失败就停止。最终检查 `login_succeeded` 和 `persisted`：只有均为 true 才表示登录态已保存。上马 `expires_at` 按用户当地时间报告；无有效期限时本地默认 300 秒。雅仓 token 有效期未知。状态只查询本地登录态，不代表平台在线验证；清除本地态也不代表平台注销。`login_succeeded=true` 但 `persisted=false` 时如实报告，不重复登录。缺少配置时说明实际缺项。401 后可重新登录；403、429 或明显风控立即停止。
