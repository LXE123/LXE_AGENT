# lxeskill 命令手册

**lxeskillCLI 是一个集成多个业务模块的命令行程序，通过统一的 `lxeskill` 命令入口提供业务自动化能力。**

**配套 Skill 为 Agent 提供任务知识、工作上下文和命令使用指引。**

**目前业务命令按用途分为 FBA、备货、运营三类。**

下方命令清单与终端帮助使用同一份定义。分组中的命令省略共同前缀 `lxeskill`；例如，发货单下载归入 FBA，执行时仍使用 `lxeskill mabang delivery export`。

- [整体入口](#整体入口)
- [FBA](#fba)
- [备货](#备货)
- [运营](#运营)
- [公共能力与维护](#公共能力与维护)
- [典型调用示例](#典型调用示例)
- [查看具体参数](#查看具体参数)
- [飞跨店铺接管](#飞跨店铺接管)

<!-- BEGIN GENERATED COMMAND REFERENCE -->

## 整体入口

```text
$ lxeskill --help

LXE 业务命令行工具

业务分组：
  help fba            FBA：发货、采购、装箱、货件及相关单据
  help replenishment  备货：库存与销量采集、分析和补货计算
  help operations     运营：Listing、关键词、竞品和评价分析

公共能力：
  help common  浏览器操作与共用认证维护

查询与检查：
  list           查看可用命令及结构化定义
  describe       查询指定命令的结构化定义
  datasets list  查看数据集目录
  doctor         检查命令目录结构
  cloud-context  查看云端身份与授权范围
  cloud-status   检查云端接入状态

用法：
  lxeskill help <业务分组>      按业务用途查找现有命令
  lxeskill <命令前缀> --help    查看该前缀下的命令
  lxeskill <完整命令> --help    查看参数和示例

帮助为只读查询，无需业务账号；list、describe 仍返回结构化 JSON。
```

## FBA

```text
$ lxeskill help fba

FBA：发货、采购、装箱、货件及相关单据

发票、报关与退税：
  fba customs preview              预览报关资料与缺货情况
  fba customs fill                 使用已确认的预览生成报关资料
  fba export-tax delivery-summary  汇总发货单退税产品
  fba export-tax products-import   维护退税产品白名单
  fba invoice fill                 填写发票模板

发货数据采集：
  mabang delivery msku export           下载发货单 MSKU 明细
  mabang delivery export                下载马帮 FBA 发货单原始 SKU CSV
  mabang delivery packing-list export   下载马帮 WMS 托运单装箱 Excel
  mabang delivery inventory-sku export  按本地发货单 CSV 下载库存 SKU 数据

采购、备货与对账：
  fba stock-shipment create      用 ERP 留存库存为已有 SP 独立创建发货单
  fba purchase summary-create    生成采购汇总、备货单和合同
  fba purchase files-regenerate  按已有采购批次重新生成文件
  fba restock workbook-create    生成单 SP 备货单（兼容入口）
  fba erp packing-upload         预览 SP 实发量（指定发货单 CSV 或申报待装箱 SP 整单不发），确认后上传到 ERP

亚马逊货件创建：
  fba shipment confirm-own-carrier   确认自选承运人
  fba shipment enter-tracking-codes  填写追踪号
  fba shipment prepare-multi-box     准备多包装箱文件
  fba shipment prepare-upload        准备货件上传

以上为现有完整命令路径，执行时加 lxeskill 前缀；不需要再加业务分组名。
使用 lxeskill <完整命令> --help 查看参数和示例。
```

## 备货

```text
$ lxeskill help replenishment

备货：库存与销量采集、分析和补货计算

东南亚及巴西备货：
  philippines reports export    取数并合并菲律宾库存动销和库存列表
  vietnam reports export        取数并合并越南库存动销和库存列表
  mabang brazil reports export  导出马帮巴西海外仓报表
  mabang order-import generate  根据巴西、马来西亚、越南、菲律宾、印尼或泰国备货清单生成马帮订单导入模板
  mabang-tms products export    导出马帮 TMS 商品、库存和销量
  yacang reports export         导出雅仓报表
  shangman products export      导出上马商品、库存和销量

雅仓登录：
  yacang login  管理雅仓验证码登录与本地登录态

上马数据采集的登录准备：
  shangman login prepare  准备登录并获取验证码
  shangman login submit   提交验证码
  shangman login status   查询登录状态
  shangman login clear    清除登录状态

马帮采购：
  mabang purchase inventory-sku export  按商品编码导出马帮深圳仓库存数据

Amazon 备货：
  replenish template                      管理备货算法参数方案
  replenish calculate                     按版本生成 Amazon V1/V2 备货建议
  mabang store msku export                下载店铺 MSKU 数据
  mabang store shenzhen-inventory export  生成深圳仓真实库存报告
  replenish sales analyze                 分析销量
  replenish store resolve                 解析马帮店铺名称与 ID
  mabang store unlinked-shipments export  下载未关联货件并生成快照

以上为现有完整命令路径，执行时加 lxeskill 前缀；不需要再加业务分组名。
使用 lxeskill <完整命令> --help 查看参数和示例。
```

## 运营

```text
$ lxeskill help operations

运营：Listing、关键词、竞品和评价分析

Amazon 运营：
  amazon listing analyze       分析 Listing
  amazon reviews analyze       分析商品评价
  amazon keywords research     研究关键词
  amazon competitors research  查找与分析竞品

以上为现有完整命令路径，执行时加 lxeskill 前缀；不需要再加业务分组名。
使用 lxeskill <完整命令> --help 查看参数和示例。
```

## 公共能力与维护

```text
$ lxeskill help common

公共能力与维护：浏览器操作与共用认证维护

飞跨浏览器：
  feikua doctor        检查飞跨主控、登录接口、Mac 辅助功能和驱动缓存，不启动店铺。
  feikua store list    列出当前账号的飞跨店铺，可按店名筛选。
  feikua store status  核对飞跨店铺状态、进程和调试端点，不启动店铺或下载驱动。
  feikua store open    打开或复用飞跨店铺，用 Selenium 确认网页，检测通过后自动点击打开店铺。首次使用按需下载驱动。
  feikua store close   仅在用户明确要求关闭时停止已确认的飞跨自动化店铺。
  feikua script run    在已运行的飞跨店铺执行 Selenium 脚本，按需从 Google 下载驱动，归档下载和截图。

浏览器操作：
  browser store       管理紫鸟店铺浏览器
  browser script run  运行紫鸟浏览器自动化脚本

马帮认证维护：
  mabang auth refresh         强制刷新已配置账号的马帮 ERP 登录态
  mabang auth browser bind    绑定独立 CLI 的认证浏览器
  mabang auth browser status  查询认证浏览器绑定状态
  mabang auth browser unbind  移除认证浏览器绑定

以上为现有完整命令路径，执行时加 lxeskill 前缀；不需要再加业务分组名。
使用 lxeskill <完整命令> --help 查看参数和示例。
```

## 典型调用示例

执行前将尖括号内容替换为实际值，单号等示例值也应按任务修改。

### 下载马帮 FBA 发货单原始 SKU CSV

```bash
lxeskill mabang delivery export --delivery-no SP260919007
```

### 管理备货算法参数方案

```bash
lxeskill replenish template list
```

### 按版本生成 Amazon V1/V2 备货建议

```bash
lxeskill replenish calculate --version v1 --store-name <店铺名> --msku-source-xlsx-path <MSKU源表.xlsx> --shenzhen-inventory-report-xlsx-path <深圳库存报告.xlsx> --unlinked-shipments-snapshot-path <货件快照.xlsx>
```

### 分析 Listing

```bash
lxeskill amazon listing analyze --asin <ASIN>
```

<!-- END GENERATED COMMAND REFERENCE -->

## 查看具体参数

```bash
# 按命令前缀逐层查找
lxeskill mabang --help
lxeskill mabang delivery --help

# 查看完整命令的参数、必填项、已声明的默认值、可选值和示例
lxeskill mabang delivery export --help

# 程序需要结构化定义时使用
lxeskill describe mabang delivery export
```

`lxeskill help fba` 按业务用途列出全部 FBA 命令，包括 `mabang delivery …`；`lxeskill fba --help` 只查看 `fba` 这个命令前缀下的下一层。业务分组不是额外的命令前缀。

帮助输出只读文本，不执行业务、不联网，不初始化业务目录或日志，也不要求配置业务账号。`list`、`describe`、`datasets list` 返回结构化 JSON，业务命令的结果同样通过 stdout 返回 JSON，诊断输出到 stderr。

`list` 列出全部非 `internal` 命令。知道完整路径的调用方也可通过 `describe` 查询内部命令。服务器管理 Skill 可见性、服务端 API 权限和 Web 界面权限。业务调用需要相应账号和文件写入权限。日志容错与诊断规则见 [日志与诊断](../logging.md)。

## 飞跨店铺接管

先在 Windows 或 macOS 启动飞跨客户端，登录并保持主控运行。Mac 还需要为启动 CLI 的应用授予辅助功能权限。运行 `lxeskill feikua doctor` 检查 `ready`、可见店铺数量和本机驱动缓存。主控端口默认从 10039 开始，自动识别受飞跨进程持有的本机监听端口。多端口无法唯一确定时可用 `FEIKUA_CONTROL_PORT` 指定。

```bash
lxeskill feikua doctor
lxeskill feikua store list --keyword Shopee
lxeskill feikua store status --name "示例店铺"
lxeskill feikua store open --shop-id <ID>
lxeskill feikua store status --shop-id <ID>
# 只在明确需要关闭时执行
lxeskill feikua store close --shop-id <ID>
```

`open` 和 `close` 需要 LXE 会话，桌面端会传入 `LXE_AGENT_SESSION_ID`，手动执行可传 `--session-id`。店铺操作用飞跨的 `--shop-id` 或唯一完整的 `--name` 二选一。Windows 按飞跨店铺进程参数识别，Mac 按原生窗口标题识别，Mac 上同名店铺无法安全区分时会拒绝操作。

`list` 只读取飞跨报告的状态。`status` 核实进程和调试端点，不启动店铺、连接 Selenium 或下载驱动。`browser.attachable=true` 表示本次身份、进程和端点检查通过。

`store open` 通过 Selenium 检查新启动或已运行的店铺。只有飞跨内置检测页时，最多轮询 45 秒，核对店名、环境安全、线路优化、网络安全、IP 和按钮状态。通过后复核店铺身份，点击一次「打开店铺」，最多轮询 25 秒确认网页。单次查询另有超时。勾选了自动打开选项时，等待飞跨自行打开，保留用户设置。

- `data.action` 表示窗口启动（`opened`）或复用（`reused`）。`data.page.state` 表示点击后出现网页（`opened`）或已有网页（`existing`，包括飞跨自动打开）。`page.host` 只返回主机名，请核对是否为目标站点。网页出现不保证账号已登录。
- 检测失败（`store_check_failed`）或超时（`store_check_timeout`）时，查看 `data.detection` 和实际错误。窗口保留，不切换线路。点击后未确认网页（`store_page_timeout`）或出现 `click_attempted=true` 时先核实网页。多个网页（`store_page_ambiguous`）时不代选。登录或验证提示（`verification_required`）需人工处理。

若手动打开的窗口没有可用调试端口，或实际进程与主控状态不一致，先让用户核实并处理原窗口。Windows 遇到空的进程启动参数会有限次重新读取，始终无法确认身份时返回实际错误。`open` 启动后最多等待 30 秒轮询进程就绪，单次查询另有超时。只发一次启动请求。`close` 只对身份、进程和端口都已核实的实例发出一次停止请求，并复核退出状态。

耗时操作在 stdout 逐行输出 `type=progress`，最后一条 `type=result` 的 `ok` 表示成败。失败时查看 `error.code`、`error.message` 和 `data.stage`，以及本次已确认的事实。例如 `start_accepted=true` 表示启动请求已被接受，先用 `status` 复查窗口。`script_dispatched=true` 表示脚本已交给 Node.js，重试前需要核实业务结果。

`store open` 和 `script run` 按实际 Chromium 版本前三段匹配驱动。缓存未命中时，直连 [Chrome for Testing 官方源](https://github.com/GoogleChromeLabs/chrome-for-testing#json-api-endpoints) 查询版本并下载，校验 ZIP 并仅提取当前平台的驱动，再检查实际版本。下载进度包含已收字节数，已知总长度时提供总字节数与百分比。驱动保存在 `<数据目录>/feikua/webdriver/`，按平台和版本复用，不持久化店铺与端口的映射。驱动下载失败时保留窗口，解决错误后重新执行原命令。

### 在已运行的飞跨店铺执行脚本

`feikua script run` 与紫鸟的 `browser script run` 共用 Node.js 控制脚本和 Selenium 页面操作。先用 `store status` 确认店铺可接管。只有飞跨检测页时，先执行 `store open`。脚本命令需要 LXE 会话，只连接已运行的店铺，退出后保留窗口。独立安装 CLI 时，确保 PATH 能找到 Node.js。控制脚本拥有本地进程权限，只运行可信文件。

```bash
lxeskill feikua script run --shop-id <ID> --script-file workflow.js
lxeskill feikua script run --name "示例店铺" --tab-host seller.example.com --script-file workflow.js --params-file params.json --timeout-sec 120
```

按店铺 ID 或唯一全名指定店铺。省略 `--tab-host` 时选择唯一的 HTTP(S) 网页，只有在没有普通网页时才接受唯一的 `about:blank`。指定主机名时精确匹配，省略协议、端口和路径。匹配多个标签时保留一个目标页再执行。检测页、扩展页和已识别的验证码页均不能作为脚本起点。

`workflow.js` 是异步函数体，直接使用 `await` 和 `return`。例如读取网页标题并保存一张截图。

```js
const title = await browser.evaluate(() => document.title);
const screenshot = await browser.screenshot();
return { title, screenshot };
```

- `params` 来自可选的 JSON 对象文件，默认值为 `{}`。`browser.navigate(url)` 切换页面，`browser.evaluate(fn, args)` 和 `browser.runScriptFile(path, args)` 执行页面脚本。`browser.uploadFile(selector, path)` 选择本地文件。页面脚本与上传文件的相对路径均从控制脚本所在目录解析。
- 用 `await browser.download(() => browser.runScriptFile("./download.js", params))` 等待一个文件。回调期间，飞跨店铺浏览器的下载临时指向本次独立目录，结束时恢复默认设置。避免同一店铺的其他标签同时下载。若关闭店铺时出现下载确认框，先核对下载状态，再决定是否退出。
- `data.result` 是脚本返回的 JSON 值，`files` 汇总 `data.downloads` 和 `data.screenshots`。文件归档到 `feikua_store_agent` 数据集，按会话和运行隔离。默认总时限 360 秒，包含驱动下载，可调范围 1～600 秒。报错或超时后，先核对已执行的操作，再决定是否重试。

## 维护这份手册

命令名称、参数、分组、用途和示例维护在 [Catalog](../../python/lxeskill_cli/lxeskill/catalog.json)，终端帮助与本文清单共用 [帮助实现](../../python/lxeskill_cli/lxeskill/help.py)。新增或修改命令后，在仓库根运行以下命令，将生成的手册变更一起提交：

```bash
uv run --frozen python scripts/generate-lxeskill-command-docs.py
```

生成脚本只更新标记区域。Skill 负责介绍任务知识和工作流程，具体命令用法在这里查阅。
