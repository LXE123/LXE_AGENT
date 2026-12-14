# LXE 如何适配 CDS

本页主体记录 `d40cc1b8`（设置页）与 `7e2bef2d`（能力页、共享变量）的历史设计决定。它们是 CDS-inspired 实现，没有安装或调用官方 `@ant/cds` 组件库。**当前状态**请先看[适配总表](current-adaptation.md)与下方生产源码入口，不要把历史设计记录当成今天的全貌。

## 覆盖范围

生产共享主题现在用于设置、能力、活动、工作台、首页、定时任务、部分会话控件与运行状态；并非所有对话元素都已迁移。首批当前总表逐项核对输入框、会话导航行、工具调用条。定时任务的页面和控件状态单独记录于[定时任务适配与验收](automations.md)。其余页面从生产源码和实际界面核对，尚未完成全站状态审计。

- 会话导航行选中使用不透明混色：浅色背景 94% + 前景 6%，暗色背景 90% + 前景 10%；选中标题为 400 字重（2026-10-23 调整）。设置导航暗色选中仍为白 15%，两者是不同局部适配。
- 会话单条工具调用及展开详情接入共享主题：alpha 边框、panel 表面、主次文字、中性复制按钮与蓝色焦点；错误状态保留语义红色。命令和已知语言的源文件结果复用回答正文的高亮配色，普通执行输出不猜测语言。布局和操作方式保持原样；这些是 LXE 适配，不代表 Claude 工具详情的完整规范。
- 原变量快照仍对应 `7e2bef2d`，作为历史证据保留。当前生产源码是维护入口。

首页分组、MCP 表单和权限审批使用共享 Panel，对应 CDS surface-panel。文件或指标等单项使用 Card，对应 surface-1。工作台目录、能力目录和活动统计保留连续行与分隔线。设置弹窗里的本地模型凭证使用平面布局，首次配置时同一组字段放在 Card 内。用法见[卡片与面板](components/surface.md)。

权限审查面板的操作标题、权限与原因层级、命令区及左右按钮是 LXE 适配；Claude 审批卡专用完整规则仍未确认。源码见下方入口。

活动页的技能和工具用量、工作台的文件检查结果共用 Table。CDS 样式中能看到 Table、DataTable 和数据行变淡的状态。这里的表头、行间细线、数字对齐和滚动沿用 LXE 的统计页设计。消息里的 Markdown 表格保留逐格底色。见[页面数据表格](components/table.md)。

会话进度提示使用 16 px 的 LXE 动态标志和次要文字，计时颜色更淡。提示随当前步骤组或新正文移动，成功后消失。开启「减少动态效果」时标志保持静止。工具摘要在悬停时提亮文字和箭头，键盘聚焦时显示蓝色轮廓，失败次数标红。

删除会话与删除工作区共用确认弹窗样式：使用弹层表面、alpha 边框、主／次文字和危险操作按钮 token。会话删除保留永久删除历史但不删除附件与产物的说明；工作区删除分别说明从列表移除，以及保留文件夹与会话、会话归入“未分组”的结果。440px 最大宽度、24px 内边距、18px 标题和 32px 按钮是 LXE 的布局选择，不代表已取得 Claude 删除弹窗的完整规范。样式位于 `conversation-theme.css`；重命名和权限弹窗沿用各自样式。

右侧工具侧栏通过 `tool-sidebar-theme` 接入共享 CDS 色板：侧栏底色、标签栏、开始页入口、文件树、阅读与浏览器工具栏统一表面、文字、alpha 边框、悬停、禁用与蓝色键盘焦点；文件打开失败时，共享轻提示显示原因，可展开查看错误原文。终端的底色、普通文字、光标与选区随主题更新，复用已有终端实例和输出缓冲，保留 ANSI 语义色。网页、PDF 和表格原始内容保留自身颜色。工具开始页入口使用可点击 Card，键盘聚焦时整张卡片出现轮廓。

文件预览的源码与 Markdown 代码块和对话共用 [`styles/code-highlight.css`](../../../apps/dashboard/src/styles/code-highlight.css) 中的亮暗语法色板，包括注释样式、TypeScript 与 JSON 的专用 token 规则，不再借用界面的强调色、警告色等用途变量。预览的行号、字号、换行规则、背景和工具栏布局保持原样；纯文本仍不猜测语言。

文件打开菜单另做了比例调整：portal 显式使用 0.8125rem（默认 13px）菜单字号，常规行高约 30px；“默认”在右侧用较小、较弱的文字显示，文件管理器入口用独立细线分组。菜单随内容定宽，最大 300px，长应用名可换行；保留原有打开、键盘导航和焦点行为。它是 LXE 的局部排版选择，其余工具侧栏布局不变。

## 实现入口

工作台和能力页用 ViewNav 打开其他页面，ERP 设置用 Tabs 在账户表单间切换。两者沿用 LXE 的 2px 下划线与主文字色，窄窗口允许横向滚动。设置值使用分段单选组。见[标签页与页面导航](components/tabs.md)。

桌面保存结果和文件操作失败共用右下角的 Toast 区域。每条都使用 Notice 的色调与图标，加上中等阴影。打开设置时，保存结果仍显示在表单内。见[轻提示](components/toast.md)。

顶部标题栏与最左侧主导航共用应用外框配色：浅色 `#f7f7f6`，暗色 `#1a1a19`，与会话列表保留轻微层次差。图标使用 CDS 主／次文字，悬停为 5% alpha，选中为浅色主文字 6%／暗色白色 10%，键盘焦点使用蓝色。Windows 原生标题栏同步同一底色与图标色。具体数值是 LXE 适配，不代表 Claude 标题栏的完整规范。

外框只从共享主题取得色板，在标题栏控件内映射旧变量；不会把 `--bg`、`--text` 等别名覆盖到整个应用。几何尺寸、圆角、分隔线位置和主导航动效仍由原实现管理。

| 职责 | 当前源码 |
| --- | --- |
| 设计变量（字号、颜色、圆角、阴影、动效、间距）与亮暗主题 | [base.css](../../../apps/dashboard/src/styles/base.css)，说明见[设计变量](tokens/README.md) |
| 标题栏与主导航外框 | [app-chrome.css](../../../apps/dashboard/src/shared/app-chrome.css)、[navigation-rail.css](../../../apps/dashboard/src/shared/navigation-rail.css)、[window-options.ts](../../../apps/desktop/src/main/app-shell/window-options.ts) |
| 面板、卡片与整卡主操作 | [surface.tsx](../../../apps/dashboard/src/shared/ui/surface.tsx)、[surface.css](../../../apps/dashboard/src/shared/ui/surface.css) |
| 页面数据表格与滚动区域 | [table.tsx](../../../apps/dashboard/src/shared/ui/table.tsx)、[table.css](../../../apps/dashboard/src/shared/ui/table.css) |
| 设置页 | [settings-theme.css](../../../apps/dashboard/src/desktop/settings-theme.css) |
| 能力页与详情 | [theme.css](../../../apps/dashboard/src/features/capabilities/theme.css) |
| 定时任务列表、详情与编辑器 | [AutomationsPage.tsx](../../../apps/dashboard/src/features/automations/AutomationsPage.tsx)、[theme.css](../../../apps/dashboard/src/features/automations/theme.css) |
| 会话输入框、工具栏与草稿附件 | [composer.css](../../../apps/dashboard/src/features/sessions/composer/composer.css) |
| 消息与已发送的附件 | [conversation-theme.css](../../../apps/dashboard/src/features/sessions/conversation-theme.css)、[attachments.css](../../../apps/dashboard/src/styles/attachments.css) |
| 控件的名称与补充说明 | [tooltip.tsx](../../../apps/dashboard/src/shared/ui/tooltip.tsx)，用法见[提示气泡](components/tooltip.md) |
| 加载进度、空态与行内错误 | [spinner.tsx](../../../apps/dashboard/src/shared/ui/spinner.tsx)、[feedback.tsx](../../../apps/dashboard/src/shared/ui/feedback.tsx)，用法见[加载、空态与错误](components/feedback.md) |
| 会话侧栏 | [sidebar-theme.css](../../../apps/dashboard/src/features/sessions/sidebar-theme.css) |
| 浏览器工具栏 | [browser-toolbar.tsx](../../../apps/dashboard/src/shared/ui/browser-toolbar.tsx)、[browser-toolbar.css](../../../apps/dashboard/src/shared/ui/browser-toolbar.css)。对话侧栏与团队技能页共用工具栏。导航按钮组和地址栏以无描边的圆角底色区分，键盘聚焦时显示蓝色焦点环。工具栏使用导航表面色，深色模式比窗口外框略深，浅色模式比外框略浅。团队技能页的目录 Logo 位于最右侧。 |
| 右侧工具侧栏与文件打开菜单 | [sidebar.css](../../../apps/dashboard/src/features/file-preview/sidebar.css)、[Sidebar.tsx](../../../apps/dashboard/src/features/file-preview/Sidebar.tsx)、[PreviewPanel.tsx](../../../apps/dashboard/src/features/file-preview/PreviewPanel.tsx)、[PreviewTabs.tsx](../../../apps/dashboard/src/features/file-preview/PreviewTabs.tsx)、[ToolPanels.tsx](../../../apps/dashboard/src/features/file-preview/ToolPanels.tsx)、[OpenFileButton.tsx](../../../apps/dashboard/src/features/file-preview/OpenFileButton.tsx) |
| 权限审批 | [permissions.tsx](../../../apps/dashboard/src/features/sessions/permissions.tsx)、[permissions.css](../../../apps/dashboard/src/features/sessions/permissions.css) |
| 新对话起始页 | [conversation-workspace.css](../../../apps/dashboard/src/styles/conversation-workspace.css) |
| 活动与工作台 | [stats/activity.css](../../../apps/dashboard/src/features/stats/activity.css)、[workbench/detail-theme.css](../../../apps/dashboard/src/features/workbench/detail-theme.css) |

组件和页面样式只在生产代码中维护，历史版本由 Git 保存。[设计变量](tokens/README.md)说明当前变量，末尾保留最初引入时的快照及其版本说明。

## 规则如何落地

| CDS 原规则 | LXE 采用方式 | 哪部分属于我们的决定 |
| --- | --- | --- |
| 组件使用用途变量 | 全应用共用根元素上的一套用途变量，没有别名层 | `--text`、`--surface`、`--fill` 等命名 |
| 表面表达层级 | 导航较暗、内容较亮、菜单独立表面 | 暗色弹层 `#232322`，并非 CDS `gray-800` |
| 正文／说明／元数据分级 | 标题、标签用主文字；说明用 secondary；计数等用 muted | 暗色三档文字经 LXE 调整 |
| alpha 边框与中性状态 | 细分隔线、导航选中、目录行悬停、字段边界 | 有些分隔线用更轻的 5%，不是所有边框都用 10% |
| 主按钮要克制 | 设置页保存为主要操作，凭证操作降低强度；技能详情突出“使用” | 蓝色主操作和各页行动优先级 |
| 状态色要有语义 | MCP 错误红、正常绿，模型可用性用语义状态 | 成功／警告／错误实际 hex 为 LXE 配方 |
| 密集列表采用行 | 技能、工具目录用连续表面和细分隔 | 两列目录、折叠分组与窄屏单列 |
| 减少视觉干扰 | 模型页去掉装饰渐变、浮动效果，保留 Logo、选择器和参数 | 模型卡片结构和标签布局 |

## 关键数值对照

以下“原规则”参照 [CDS 原文](sources/cds-tokens-vanilla.original.md)；完整 LXE 声明见[变量表](tokens/README.md)。

| 项目 | CDS 原规则／已提取映射 | LXE 当前值或做法 |
| --- | --- | --- |
| 暗色导航／内容 | `surface-1 = #151515`；`surface-2 = #1a1a19` | 使用这两个值 |
| 暗色弹出层 | `surface-3 = #20201f` | `#232322` |
| 主文字 | `text-primary → neutral-900`，按主题翻转 | 亮 `#0b0b0b`；暗 `#f5f4ed` |
| 次要文字 | `text-secondary → neutral-600` | 亮 `#52514e`；暗 `#a6a6a6` |
| 弱化文字 | `text-muted → neutral-400` | 亮 `#898781`；暗 `#9c9a92` |
| 暗色 ghost 悬停 | 白 7.5% | 白 5% |
| ghost 选中 | 亮 `alpha-2`；暗白 15% | 亮深色 10%；暗白 15% |
| Accent | blue 语义，区分 fill、text、bg、on | 亮 `#184f95`；暗 `#6da7ec`，多个用途经现有别名共用 |
| 主按钮字色 | 原文按 role 区分 `on-*` | 亮白色；暗 `#0b0b0b` |
| 焦点环 | 原文 `focus-shadow` 有 accent 环与柔光 | 字段为隔离环 + 蓝环；按钮为蓝 outline |
| 主题入口 | vanilla 原文 `data-mode`／系统偏好 | LXE `:root[data-theme="dark"]` |
| 禁用控件 | 专用 token；建议尽量避免禁用 | 保留既有禁用逻辑；设置输入仍有整体 opacity |

同色不意味着同一用途。特别是 LXE 的 `--accent` 是蓝色主操作色，而原文的 `--fill-primary` 是中性色；两者不能互相替代。

## 布局与作用域

- 设置页左侧是分组导航和搜索，常规宽度的导航为 228px。右侧按区域展示表单，修改后在对应区域显示保存按钮。
- 能力页：标题、下划线标签、内容区；最大内容宽度 1160px。技能／工具两列平面目录，MCP 连续服务行，模型平面卡片。
- 能力详情：技能、工具和用户技能弹层继承同一配色，保留源码、参数和操作。
- 当时仅作用于 `.desktop-settings-theme` 和 `.capabilities-theme`。后续覆盖范围见本页开头；引导流程没有因此整体换主题。
- 设计变量定义在根元素上，移到 portal 的弹层同样能取到；页面局部变量（如 `--sidebar-*`）仍只在各自容器内有效。

这些布局来自用户希望接近 Claude 设置页的方向和 LXE 自身的信息结构，不是 CDS 要求所有产品采用同一种排版。

## 已验证到哪里

两次实现做过定向类型／行为检查和真实 Electron 渲染检查，覆盖亮暗主题、能力四页及详情、键盘焦点、Escape、英文长文本和窄屏。历史验证记录通过 Git 查阅；当前组件检查范围见[适配总表](current-adaptation.md)。

设置任务的全量验证通过。能力任务的全量验证中有一项未改动的文件预览测试首次超时，独立重跑通过；Python 部分另行完成，2401 通过、14 跳过。不能把首次全量运行描述成零失败。

上述验证是对应实现阶段的记录；后续改变表面、文字大小或状态，需要检查受影响的实际组合，不能仅凭已有截图宣称全部通过。
