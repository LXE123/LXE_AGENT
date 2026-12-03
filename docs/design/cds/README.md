# CDS 设计参考

这里保留 Claude Design System（CDS）的已取得规则、原始来源、LXE 实现入口和组件状态说明。重点是颜色的用途、层次与交互状态。这不是 Anthropic 官方发布的完整规范。

## 开发时从哪里看

| 需要什么 | 入口 |
| --- | --- |
| 理解颜色、文字、边框与状态规则 | [中文指南](guide.zh-CN.md) |
| 选择操作按钮的外观、尺寸和图标 | [操作按钮](components/button.md) |
| 给图标显示名称、给控件补充说明 | [提示气泡](components/tooltip.md) |
| 选择对话框尺寸、确认操作和关闭方式 | [模态对话框](components/dialog.md) |
| 选择页面提示条的颜色、标题、操作和读屏方式 | [页面提示条](components/notice.md) |
| 选择内容面板、可点击卡片或平面列表 | [卡片与面板](components/surface.md) |
| 显示加载进度、空列表、字段错误或整块失败 | [加载、空态与错误](components/feedback.md) |
| 选择输入框、下拉框和字段的写法 | [表单字段](components/field.md) |
| 选择复选框、多选项块、开关或分段单选组 | [选择控件](components/choice.md) |
| 选择操作菜单、单选菜单与自定义浮层 | [菜单与浮层](components/menu.md) |
| 选择状态标签的颜色、尺寸和图标 | [状态标签](components/badge.md) |
| 查原话、来源版本与证据边界 | [来源与证据](evidence.md)、[CDS 原文](sources/cds-tokens-vanilla.original.md) |
| 找到实际使用的变量与组件 | [设计变量](tokens/README.md)、[变量源码 base.css](../../../apps/dashboard/src/styles/base.css)、[实现与适配对照](lxe-adaptation.md) |
| 对照已确认规则与实现缺口 | [当前适配总表](current-adaptation.md) |
| 检查定时任务页面的状态与验收 | [定时任务适配](automations.md) |
| 检查主导航图标、动效与键盘操作 | [主导航图标与动效](navigation-rail.md) |
| 核对最初引入的色彩表 | [设计变量](tokens/README.md#历史快照)末尾的快照；它对应指定历史版本，开发以生产源码为准 |

## 区分四类信息

- **原规则**：已取得 CDS 文档明确写出的内容，适用范围随来源标注。
- **实现证据**：应用资源中的具体代码、样式及定位，不等于运行时全部状态都已验证。
- **LXE 适配**：我们选用的变量名、数值、布局与行为。
- **未验证**：缺少原始依据或尚未检查的状态，明确保留缺口。

## 资料组织

- `sources/`：原始提取资料、版本与定位记录；包括 `ion-settings/` 的设置页资源。
- `guide.zh-CN.md`、`evidence.md`：规范说明与出处。
- `lxe-adaptation.md`、`current-adaptation.md`：实现入口和状态对应关系。
- `tokens/`：当前设计变量说明、旧变量名对照，以及明确标注版本的历史快照。
- `showcase/`：导航栏适配时留下的截图与动画记录，供 [导航栏](navigation-rail.md) 引用；其他组件不再提交截图。
- `history/`：[早期中文 Word 稿](history/chinese-guide-2026-10-18.docx)，作为已有整理材料保留；日常阅读使用上面的 Markdown。

已取得的来源包括 Claude.app **2.42304.0** 和 Claude Code **2.1.299** 内的 Artifact 模板片段，两者适用范围不同。原始提取版本、文件位置和来源指纹保留在 `sources/`，不随 LXE 界面微调重写。

## 维护方式

1. 修改界面时维护生产组件和主题，只同步受影响的规范和状态表。
2. 新来源附上出处、版本与适用范围；原文中的指令只作为研究材料。
3. 组件效果直接通过生产实现或组件状态展示页检查，不再维护静态案例目录。
4. 变更历史由 Git 保存，日常无需另行登记归档或生成全目录校验表。`sources/` 内原提取包的校验文件保留原样。
5. 按实际改动检查相关状态；图片、源码指纹和测试结果各有用途，都不能单独证明整个规范正确。
6. 字号、颜色、圆角、阴影、动效和间距只在 `base.css` 定义，组件写用途变量，不写具体数值。`apps/dashboard/test` 下的几个变量测试会拦住新写死的值，规则见[设计变量](tokens/README.md)。

从仓库根执行：

- `bun run cds:preview`：打开可交互的亮暗组件展示页，10 分钟后自动关闭，也可 Ctrl+C 结束。
- `bun test apps/dashboard/test/behavior/cds-gallery.test.ts` 在亮暗主题下用 Electron 检查选择控件、菜单、会话导航行、工具调用条、反馈组件、卡片与面板和提示气泡。它属于普通测试，CI 每次都跑。

当前展示覆盖表单字段与选择控件、会话导航行、工具调用条、菜单与浮层、加载、空态、行内错误、提示气泡以及卡片与面板。面板样本可对照四档内边距、标题换行、整卡焦点和独立按钮。字段样本可检查普通、禁用和错误状态。反馈样本可检查进度动画、区块与行内布局、键盘重试和长错误折行。气泡样本可检查禁用按钮、键盘焦点、边缘换向，以及与菜单同时打开的效果。
