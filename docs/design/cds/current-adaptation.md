# 当前 CDS 适配总表

本表记录共享表单字段与选择控件、会话输入框、会话消息、会话导航行、右侧文件预览和工具调用条在 LXE 中的表现。定时任务页面的独立状态矩阵与实测见[定时任务适配](automations.md)。

本表直接手工维护；当前样式以链接的生产源码为准，历史变化通过 Git 查阅。

## 如何打开与验证

从仓库根执行 `bun run cds:preview`，打开输出的本地网址。页面并排展示亮暗主题，可输入、选择、Tab 聚焦和展开工具结果；预览 10 分钟后自动关闭，也可 Ctrl+C 结束。

CI 每次都运行 [cds-gallery.test.ts](../../../apps/dashboard/test/behavior/cds-gallery.test.ts)，在亮暗两种主题下用真实鼠标和键盘检查选择控件、会话输入框、会话消息、会话导航行、右侧文件预览和工具调用条。共享字段的状态在[定时任务页面测试](../../../apps/dashboard/test/features/automations)里检查。不再提交截图和实测记录。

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
| 焦点／悬停＋焦点 | S1、S5-field | 原有 1px 边框变为 `--focus-color`，外侧显示 `--focus-glow-shadow`。 | LXE 适配 |
| 禁用 | S1 | 背景使用 --fill，文字使用 --text-disabled，控件保持不透明。 | 已适配 |
| 错误／错误＋焦点 | S5-field | 错误字段使用 `--danger` 边框。聚焦后显示统一的主题色边框和光晕，错误说明继续可读。 | LXE 适配 |
| 勾选／禁用 | S1 | 复选框、选项块和开关勾选时使用 --accent。禁用时使用 --fill，透明度为 1。 | LXE 适配 |
| 分段单选 | 无专用上游依据／本地接口 | 当前项使用 --control-thumb，方向键切换同组的原生单选项。 | LXE 适配 |

核对位置与验收：

- **field-default**：`.ui-control`。读取默认背景、文字与边框，检查能否输入。
- **field-hover**：`.ui-control:hover:not(:disabled, :focus-visible, [aria-invalid="true"], :user-invalid)`。移入鼠标，比较普通、禁用和错误字段的边框。
- **field-focus**：`.ui-control:focus-visible`。用 Tab 聚焦，核对悬停和聚焦时的宽高。
- **field-disabled**：`.ui-control:disabled`。检查背景区别于普通字段，透明度为 1，Tab 跳过，悬停时背景与边框保持稳定。
- **field-invalid** 检查 `.ui-control:is([aria-invalid="true"], :user-invalid)` 的静止边框，再用 Tab 聚焦，核对边框和光晕与普通字段一致。
- **choice-checked**：`.ui-check-input / .ui-chip-body / .ui-switch-input`。分别读取三个控件可见部分的选中背景、禁用背景和禁用透明度，与当前主题的颜色对照。
- **choice-segment**：`.ui-segment-input:checked + .ui-segment-body`。用 Tab 进入当前项，按方向键后检查选中值、焦点和选中项背景。

尚未查清：

- Claude 字段在所有表面上的最终计算样式未抓取。
- 占位符、禁用文字的实际合成对比度尚未专项审计。

## 会话输入框

[展示页样本](../../../apps/dashboard/test/behavior/gallery-composer.tsx)直接使用桌面端的输入框。可以并排对照两种主题，也可以单独查看一个主题。自动检查在 300 px 宽的输入框里选用大字号，同时加入长引用、图片和文件，核对移除按钮和工具栏的位置。状态切换与草稿恢复的手动检查方法见[会话输入框](components/composer.md)。

## 会话消息

[会话样本](../../../apps/dashboard/test/behavior/gallery-conversation.tsx)用桌面端的消息行和滚动窗口展示六种场景。[自动检查](../../../apps/dashboard/test/behavior/gallery-conversation.cjs)对比有无空思考时的工具间距，检查大字号窄栏下的长引文、图表、文件卡和页脚。更多操作见[会话消息](components/conversation.md)。

## 导航行

[会话侧栏](components/session-sidebar.md)复用生产 [SessionsIndex](../../../apps/dashboard/src/features/sessions/SessionsIndex.tsx)。普通会话行高 30 px，标题用满行宽，末尾渐隐。悬停、键盘聚焦或打开菜单时，渐隐终点内收，给菜单按钮留出空间。带分支或等待徽标的长标题使用省略号。

分组和搜索列表使用靠右的 8 px 滚动条轨道，与行背景间隔 2 px。滚动或拖动时显示滑块，停止约 800 ms 后隐藏。鼠标移入或单纯聚焦不会触发。实现见 [sidebar-theme.css](../../../apps/dashboard/src/features/sessions/sidebar-theme.css)、[session-tree.css](../../../apps/dashboard/src/features/sessions/session-tree.css) 和 [use-sidebar-scrollbar.ts](../../../apps/dashboard/src/features/sessions/use-sidebar-scrollbar.ts)。

| 状态 | CDS 依据 | LXE 当前实现 | 分类 |
| --- | --- | --- | --- |
| 默认／悬停 | S1、S5-nav | 导航面 --bg；悬停为背景 95% + 前景 5% 的不透明混色。会话标题 13px、400 字重，默认 secondary，悬停或键盘焦点为 ink。 | LXE 适配 |
| 选中／选中＋悬停 | S5-nav | 浅色背景 94% + 前景 6%，暗色背景 90% + 前景 10%；选中标题均为 400 字重。与设置导航暗色白 15% 不同，是会话行的局部选择。 | LXE 适配 |
| 键盘焦点／选中＋焦点 | S1 | 会话行使用 `--focus-shadow-inset`，列表滚动边界内可见完整焦点。 | LXE 适配 |
| 禁用／错误行 | 无专用上游依据／本地接口 | 当前 SessionsIndex 没有整行 disabled 或 invalid 接口；运行结果状态图标是另一维度。 | 不适用 |

核对位置与验收：

- **navigation-default**：`.app-sidebar.conversation-chrome-theme / .session-index-item:hover`。读取表面、文字和行悬停背景；点击能切换选中。
- **navigation-selected**：`.app-sidebar.conversation-chrome-theme .session-index-item.active`。选中持续显示 aria-current=page；移入鼠标保持选中背景。
- **navigation-focus** 用 Tab 聚焦 `.session-index-open`，读取计算后的内阴影，按 Enter 选中会话。
- [侧栏自动检查](../../../apps/dashboard/test/behavior/gallery-navigation.cjs)还覆盖两层分支、等待徽标、停止中状态、长标题末尾的菜单按钮和键盘关闭菜单后的焦点。

尚未查清：

- 已取得的直接导航证据来自 Claude 设置页，Claude 会话导航的专用状态规则未确认。
- 菜单、工作区标题、搜索结果与状态图标未纳入本轮完整状态矩阵。

## 右侧文件预览

[文件预览](components/file-preview.md)使用实际预览面板和文档查看器。以下均为 LXE 的交互约定，[双主题检查](../../../apps/dashboard/test/behavior/gallery-preview.cjs)使用示例文件验证。

- 标签选中时用 `--surface-popover` 做底色，键盘焦点用 `--focus-shadow-inset`。长文件名截断后仍能看到关闭按钮。
- 分栏展开再还原时保留原宽度。320 px 窄窗中，标签列表可以横向滚动，工具栏按钮留在可视范围内。
- 文件缺失时保留错误详情和重新检查入口。按 Delete 关闭标签后，焦点回到相邻文件。

## 设置与业务页面

[页面示例和维护入口](components/dashboard.md)归纳了 Phase 3 的职责划分。[双主题检查](../../../apps/dashboard/test/behavior/gallery-dashboard.cjs)直接使用桌面组件，覆盖以下 LXE 交互。

- 设置导航的选中背景使用 `--fill-selected`，键盘焦点使用 `--focus-shadow-inset`。长标题截断后保留未保存圆点。搜索命中项在页名下方显示目标名称。有改动的区域才显示取消和保存按钮。保存模型凭据时，工作区的保存按钮暂时禁用。
- 同名模型按凭据来源区分。浏览一个不可用的云端版本时，本机卡片保持原选择。
- 技能任务的多选项选中后使用 `--accent`。清空示例店铺后，字段旁显示错误。
- 活动图表切换为折线后仍能用方向键逐日查看，按 Esc 收起提示。

## 工具调用条

会话中每次工具调用占一行，依次显示动作和参数。运行时亮光从左向右扫过动作名和参数预览，完成后停止，失败时动作名变红。指向动作名可以查看执行状态，指向参数可以查看完整值。相邻的工具和思考行共用一个圆角细线框，行与行之间有一条细线。点击整行或用 Tab 聚焦后按 Enter，详情就在这一行下方展开。

单独出现的思考与工具摘要共用字号和高度，预览贴近「思考」标题，点开后下方显示正文卡片。相邻的工具调用、查看图片与思考共用一行摘要。执行时展开，结束后收起。点摘要可查看每一步，点看图行可展开缩略图。摘要中的文件名用主文字色，失败次数在箭头旁标红。收起时，正在生成的思考仍显示实时预览。

历史记录和流式调用使用相同的详情布局。展开后，超过 80 个字符或含换行的主参数会完整显示。其余简单参数用标签展示，长值和结构化参数排在下面。通用工具保留 JSON 预览，脚本保留代码预览。

工具参数、结果和回答里的代码块右上角都有复制按钮。鼠标移到代码块上才出现，用 Tab 键聚焦到按钮时也会出现；复制成功后显示对勾。失败输出也按原文显示。有截断提示或剩余 JSON 时，放在结果下方。

实现见 [UnifiedConversationRow](../../../apps/dashboard/src/features/sessions/view.tsx) 和[会话样式](../../../apps/dashboard/src/styles/conversation.css)。[组件展示测试](../../../apps/dashboard/test/behavior/cds-gallery-runner.cjs)检查悬停、焦点和展开行为，[会话示例测试](../../../apps/dashboard/test/behavior/conversation-showcase.cjs)检查亮暗两种主题下的详情。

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
