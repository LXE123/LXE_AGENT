# 当前 CDS 适配总表

整理日期：2026-10-20。本表：共享表单字段与选择控件、会话导航行、工具调用条；定时任务页面的独立状态矩阵与实测见 [定时任务适配](automations.md)。不是全站审计，也不是 Claude 全组件规范。

本表直接手工维护；当前样式以链接的生产源码为准，历史变化通过 Git 查阅。

## 如何打开与验证

从仓库根执行 `bun run cds:preview`，打开输出的本地网址。页面并排展示亮暗主题，可输入、选择、Tab 聚焦和展开工具结果；预览 10 分钟后自动关闭，也可 Ctrl+C 结束。

自动检查在普通测试里，CI 每次都跑：[cds-gallery.test.ts](../../../apps/dashboard/test/behavior/cds-gallery.test.ts) 在亮暗两种主题下用真实鼠标和键盘检查选择控件、会话导航行和工具调用条；共享字段的状态在[定时任务页面测试](../../../apps/dashboard/test/features/automations)里检查。不再提交截图和实测记录。

入口源码：[展示页](../../../apps/dashboard/test/behavior/cds-gallery.tsx)、[布局样式](../../../apps/dashboard/test/behavior/cds-gallery.css)、[预览脚本](../../../scripts/cds-gallery.ts)、[交互检查](../../../apps/dashboard/test/behavior/cds-gallery-runner.cjs)。

## 证据等级

- **原规则**：已取得文档明确说明；不外推到所有 Claude 页面。
- **实现证据**：归档资源的具体代码与位置；没有抓取到的 Claude 运行时行为仍待验证。
- **LXE 实测**：当前本地组件在示例数据下的计算样式与行为；不证明上游规则。
- **探针**：为了暴露缺口而附加的原生属性；不代表生产流程已经支持。

上游版本：Claude.app 2.42304.0（已归档资源；未重新抓取当前安装版本）。

- **S1 · 原规则**：[原文件](sources/cds-tokens-vanilla.original.md)，定位 `Token rule / Muted text rule / Purpose tokens`。生成的 CDS 文档；适用范围见 evidence.md。
- **S5-field · 实现证据**：[原文件](sources/ion-settings/evidence-excerpts.json)，定位 `entries[id=field-states]`。字段的 hover 排除 focus、invalid、disabled；错误焦点使用 shadow-focus-danger。字符位置可复核，未验证 Claude 运行时最终像素。
- **S5-nav · 实现证据**：[原文件](sources/ion-settings/evidence-excerpts.json)，定位 `entries[id=settings-row-states]`。Claude 设置导航的选中与悬停。不能直接等同会话导航的全部行为。

## 表单字段与选择控件

展示页使用生产组件，覆盖表单字段、复选框、多选项块、开关和分段单选组。

复用方式：**共享表单字段、选择控件及其生产样式**。在普通字段中输入，用 Tab 跳过禁用项并聚焦错误字段。移动鼠标比较字段的边框和焦点环。勾选执行日，再用方向键切换时间范围。

源码：[field.tsx](../../../apps/dashboard/src/shared/ui/field.tsx)、[field.css](../../../apps/dashboard/src/shared/ui/field.css)、[choice.tsx](../../../apps/dashboard/src/shared/ui/choice.tsx)、[choice.css](../../../apps/dashboard/src/shared/ui/choice.css)

| 状态 | CDS 依据 | LXE 当前实现 | 分类 |
| --- | --- | --- | --- |
| 默认 | S1、S5-field | 填充使用 --field，文字使用 --text，1px 边框使用 --border。 | 已适配 |
| 悬停 | S5-field | 普通字段悬停时使用 --border-strong。禁用、键盘焦点和错误状态保留各自样式。 | 已适配 |
| 焦点／悬停＋焦点 | S1、S5-field | 透明边框配 --focus-shadow 蓝色焦点环，尺寸保持稳定。 | LXE 适配 |
| 禁用 | S1 | 背景使用 --fill，文字使用 --text-disabled，控件保持不透明。 | 已适配 |
| 错误／错误＋焦点 | S5-field | 错误字段显示 --danger 边框，悬停保留错误色，键盘聚焦时显示红色焦点环。 | 已适配 |
| 勾选／禁用 | S1 | 复选框、选项块和开关勾选时使用 --accent。禁用时使用 --fill，透明度为 1。 | LXE 适配 |
| 分段单选 | 无专用上游依据／本地接口 | 当前项使用 --control-thumb，方向键切换同组的原生单选项。 | LXE 适配 |

核对位置与验收：

- **field-default**：`.ui-control`。读取默认背景、文字与边框，检查能否输入。
- **field-hover**：`.ui-control:hover:not(:disabled, :focus-visible, [aria-invalid="true"], :user-invalid)`。移入鼠标，比较普通、禁用和错误字段的边框。
- **field-focus**：`.ui-control:focus-visible`。用 Tab 聚焦，核对悬停和聚焦时的宽高。
- **field-disabled**：`.ui-control:disabled`。检查背景区别于普通字段，透明度为 1，Tab 跳过，悬停时背景与边框保持稳定。
- **field-invalid**：`.ui-control:is([aria-invalid="true"], :user-invalid):not(:disabled) / .ui-control:is([aria-invalid="true"], :user-invalid):focus-visible`。比较普通与错误字段的静止边框和焦点环，并核对悬停时错误样式保持稳定。
- **choice-checked**：`.ui-check-input / .ui-chip-body / .ui-switch-input`。分别读取三个控件可见部分的选中背景、禁用背景和禁用透明度，与当前主题的颜色对照。
- **choice-segment**：`.ui-segment-input:checked + .ui-segment-body`。用 Tab 进入当前项，按方向键后检查选中值、焦点和选中项背景。

尚未查清：

- Claude 字段在所有表面上的最终计算样式未抓取。
- 占位符、禁用文字的实际合成对比度尚未专项审计。

## 导航行

会话侧边栏的 SessionsIndex。30px 会话行、10px 工作区间距与文字层级是 LXE 适配；标题用满行宽，尾部以 20px 渐隐代替省略号。悬停、键盘聚焦或菜单打开时，菜单覆盖在右侧，渐隐终点内收 36px，文字位置不变。分组及搜索列表使用靠右的 8px 滚动条轨道，与行背景间隔 2px；滑块仅在滚动或拖动轨道时显示，停止约 800ms 后隐藏，鼠标移入及单纯聚焦不触发，拖动中保持显示，轨道宽度不变。这些尺寸与交互是 LXE 适配，不是已确认的 CDS 原始规则。当前实现见下方生产源码。组件状态由 cds-gallery.test.ts 自动检查，不是所有导航组件的完整审计。

复用方式：**生产 SessionsIndex**。点击切换当前会话；悬停选中与未选中的行；用 Tab / Enter 导航。更多菜单沿用生产组件，动作只修改当前样本数据。

源码：[view.tsx](../../../apps/dashboard/src/features/sessions/view.tsx)、[sidebar-theme.css](../../../apps/dashboard/src/features/sessions/sidebar-theme.css)、[use-sidebar-scrollbar.ts](../../../apps/dashboard/src/features/sessions/use-sidebar-scrollbar.ts)、[styles.css](../../../apps/dashboard/src/styles.css)、[sessions-index.css](../../../apps/dashboard/src/styles/sessions-index.css)、[workspace-sidebar.css](../../../apps/dashboard/src/styles/workspace-sidebar.css)、[conversation-extras.css](../../../apps/dashboard/src/styles/conversation-extras.css)

| 状态 | CDS 依据 | LXE 当前实现 | 分类 |
| --- | --- | --- | --- |
| 默认／悬停 | S1、S5-nav | 导航面 --bg；悬停为背景 95% + 前景 5% 的不透明混色。会话标题 13px、400 字重，默认 secondary，悬停或键盘焦点为 ink。 | LXE 适配 |
| 选中／选中＋悬停 | S5-nav | 浅色背景 94% + 前景 6%，暗色背景 90% + 前景 10%；选中标题均为 400 字重。与设置导航暗色白 15% 不同，是会话行的局部选择。 | LXE 适配 |
| 键盘焦点／选中＋焦点 | S1 | 使用现有导航焦点规则与蓝色 --focus-ring。 | LXE 适配 |
| 禁用／错误行 | 无专用上游依据／本地接口 | 当前 SessionsIndex 没有整行 disabled 或 invalid 接口；运行结果状态图标是另一维度。 | 不适用 |

核对位置与验收：

- **navigation-default**：`.app-sidebar.conversation-chrome-theme / .session-index-item:hover`。读取表面、文字和行悬停背景；点击能切换选中。
- **navigation-selected**：`.app-sidebar.conversation-chrome-theme .session-index-item.active`。选中持续显示 aria-current=page；移入鼠标保持选中背景。
- **navigation-focus**：`.session-index-open:focus-visible`。真实 Tab 聚焦、Enter 选中，读取 outline；不把程序添加 class 当成焦点。
- **navigation-na**：`SessionsIndex props`。不伪造整行禁用／错误样本；会话状态图标不在本轮范围。

尚未查清：

- 已取得的直接导航证据来自 Claude 设置页，Claude 会话导航的专用状态规则未确认。
- 菜单、工作区标题、搜索结果与状态图标未纳入本轮完整状态矩阵。

## 工具调用条

UnifiedConversationRow 的 tool 分支，置于生产 conversation-feed 作用域；生产组件自身接入 conversation-chrome-theme（2026-11-03 更新）。

复用方式：**生产 UnifiedConversationRow**。五种执行状态均可悬停、用 Tab 聚焦和点击展开。示例命令只作为文本展示，不会执行。

源码：[view.tsx](../../../apps/dashboard/src/features/sessions/view.tsx)、[conversation-theme.css](../../../apps/dashboard/src/features/sessions/conversation-theme.css)、[code-block.tsx](../../../apps/dashboard/src/shared/ui/code-block.tsx)、[styles.css](../../../apps/dashboard/src/styles.css)、[conversation.css](../../../apps/dashboard/src/styles/conversation.css)、[code-highlight.css](../../../apps/dashboard/src/styles/code-highlight.css)、[conversation-workspace.css](../../../apps/dashboard/src/styles/conversation-workspace.css)、[conversation-extras.css](../../../apps/dashboard/src/styles/conversation-extras.css)

| 状态 | CDS 依据 | LXE 当前实现 | 分类 |
| --- | --- | --- | --- |
| 默认 · 五种执行状态 | S1 | pending / running / success / error / unconfirmed 保留生产图标；名称为 CDS muted，参数与普通状态图标为 secondary，错误使用语义红色，边框使用 alpha。 | LXE 适配 |
| 悬停 | S1 | 背景保持透明，普通名称及参数文字提亮；错误名称、状态图标保留原色。 | LXE 选择 |
| 键盘焦点 | S1 | 文字同悬停；调用条与复制按钮的 outline 使用 CDS accent 蓝色。 | LXE 适配 |
| 展开／收起 | 无专用上游依据／本地接口 | 保留布局和展开逻辑；详情使用 CDS panel 表面、主次文字与中性复制按钮。命令及已知语言的源文件结果和回答正文共用 CodeBlock 与会话高亮配色；普通执行输出保持原文，不猜测语言。 | LXE 适配 |
| 禁用 | 无专用上游依据／本地接口 | 这一生产分支没有 disabled prop；历史 CSS 有禁用保护，但不据此宣称存在业务禁用状态。 | 不适用 |

核对位置与验收：

- **tool-default**：`.tool-turn-group.conversation-chrome-theme / .tool-status-icon`。检查五种真实组件状态和图标标签；没有执行任何命令。
- **tool-hover**：`.tool-turn-group.conversation-chrome-theme .tool-op-summary:is(:hover, :focus-visible)`。两种主题逐一移入五种状态，比较文字、透明背景、状态色与尺寸。
- **tool-focus**：`.tool-op-summary:focus-visible / .tool-result-button:focus-visible`。Tab 聚焦，读取真实 outline；点击、Enter 展开与收起。
- **tool-expanded**：`UnifiedConversationRow / .tool-op-body / .conversation-feed .code-block`。点击、Enter 展开与收起；已展开状态再次悬停；Markdown 与工具内容定向回归。
- **tool-na**：`UnifiedConversationRow tool 分支`。不通过改 DOM 属性伪造生产禁用支持。

尚未查清：

- 没有取得 Claude tool use 专用 hover、focus、展开状态的完整规范；通用 CDS 原则仅作参考。
- 本次覆盖会话单条工具调用与展开详情，不代表其他调试页和文件预览也已迁移。

## 本轮实测的范围与限制

- 原规则、静态实现证据、LXE 实测分开记录；本地实测通过不会提高上游证据等级。
- 展示页使用示例数据；不连接真实会话、配置、账号或命令执行。
- 未进行完整对比度、读屏、触屏或所有平台审计。
- hover 与 focus 用真实浏览器交互触发；按下态可自然操作，但本轮没有独立的 pressed 视觉规范或验收断言。
- 表单样本使用共享字段和选择控件，验证输入、勾选、禁用和键盘切换。完整设置保存流程另行验证。
- 导航行与工具调用条直接导入生产 React 组件。上下文表面与主题作用域保留；样本外框、说明、检查器属于展示页。
- 展示页使用独立 iframe 隔离亮暗主题，避免把根节点主题选择器错误地套到局部容器。
- 检查包含输入框的错误＋焦点、导航的选中＋悬停／焦点、五类工具条状态的悬停／焦点／展开；禁用导航与禁用工具条标为不适用，不篡改 DOM 伪造接口。

## 待补证据清单

1. Claude 会话导航专用规则：选中叠加 hover、键盘焦点、菜单打开时的优先级。
2. Claude 工具调用条专用规则：五类执行状态、hover、focus 与展开状态的实际映射。
3. Claude 输入框运行时：错误＋焦点、禁用叠加其他状态、不同表面上的最终合成颜色。
4. LXE 工具调用条遗留变量的用途。
