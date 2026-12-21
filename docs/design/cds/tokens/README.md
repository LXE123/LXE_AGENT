# 设计变量

dashboard 的字号、字重、颜色、圆角、阴影、过渡时长、间距、层级、控件高度和图标尺寸都只在 [base.css](../../../../apps/dashboard/src/styles/base.css) 定义一次，组件按用途引用变量。亮暗主题用同一组名称：暗色只在 `:root[data-theme="dark"]` 里改值，组件不用写暗色规则。变量都在根元素上，所以移到 portal 的弹层也能取到。图标尺寸另有一份 TS 常量 [icon-size.ts](../../../../apps/dashboard/src/shared/icon-size.ts)，给组件的 `size` 用。

每类变量各有一个测试，新代码写死数值时测试会失败并指出文件和行号。控件高度例外：布局也用高度，测试只检查变量的定义和引用。改值去 `base.css`，图标尺寸还要同步改 `icon-size.ts`，测试会核对两处的值；确实需要新的一档，先在 `base.css` 加变量，再在组件里用。

## 变量分类

| 类别 | 变量 | 怎么选 | 不受限的写法 | 测试 |
| --- | --- | --- | --- | --- |
| 字号 | `--font-size-caption/small/ui/body-sm/body/title-sm/title/display`，行高 `--line-height-tight/ui/read` | 按文字角色：徽标 caption，按钮和列表 ui，对话正文 body，页面标题 title | 无 | `type-scale.test.ts` |
| 字重 | `--font-weight-read` 370 / `regular` 400 / `medium` 500 / `semibold` 600 | 标题、按钮、表头、加粗 semibold；行内的名称、数值、标签 medium；其余 regular；渲染出来的 Markdown 正文 read | `inherit` | `font-weight-scale.test.ts` |
| 颜色 | 见下方颜色用途表 | 按用途，不按看起来的颜色 | 代码高亮的文字色（`code-highlight.css`）、模型品牌色（`models.css`）、遮罩 | `color-palette.test.ts` |
| 圆角 | `--radius-xs` 4 / `sm` 6 / `md` 8 / `lg` 12 / `xl` 16 / `full` | 徽标 xs，按钮和输入框 md，卡片和弹层 lg，对话框 xl | 嵌套圆角用 `calc(外层 - 间距)` | `radius-scale.test.ts` |
| 阴影 | `--shadow-sm` / `md` / `lg` | 静置的卡片 sm；菜单、弹层、提示、悬停抬起的卡片 md；对话框和浮在页面上的面板 lg | 焦点环、`0 0 0 Npx` 描边、inset 边框不算阴影 | `shadow-scale.test.ts` |
| 焦点 | `--focus-shadow`、`--focus-shadow-inset`、`--focus-glow-shadow` | 普通按钮向外画，滚动列表和标签页向内画；有边框的控件用原边框画线，外侧加光晕 | 菜单项用背景高亮。高对比度模式用 1px 透明 outline 显示系统焦点色 | `focus-usage.test.ts` |
| 动效 | `--duration-fast` 120ms / `base` 160ms / `slow` 240ms，曲线 `--ease-out` | 悬停、菜单和淡出用 fast，开关、箭头、侧栏和设置弹窗入场用 base，展开区块和图表入场用 slow | 循环动画（加载转圈、骨架屏）的周期；100ms 以下的错开延迟 | `motion-scale.test.ts` |
| 间距 | `--space-2/4/6/8/10/12/16/20/24/32/40/48` | 图标与文字 4，控件之间 8，按钮和行内边距 12，卡片和对话框 16，分区 24，页面边距 32 | 1px 细线；聊天 markdown 里的 rem 段距；`calc()` 对齐计算；48px 以上用于避让其他元素的距离 | `spacing-scale.test.ts` |
| 层级 | `--layer-raised/frame/overlay/dialog/toast/system` | 吸顶栏和输入框底座用 raised，窗口外框和导航用 frame，菜单、候选列表和全屏预览侧栏用 overlay，对话框和遮罩用 dialog，提示消息用 toast，Windows 标题栏菜单和窗口按钮用 system | 组件内部的 0–5、`auto` | `layer-scale.test.ts` |
| 控件高度 | `--control-xs/sm/md/lg` | 行内操作 xs，菜单和密集列表 sm，常规表单和弹窗按钮 md，主导航和首次设置入口 lg | 图标、布局、内容卡片、开关和嵌套的小控件按各自用途定尺寸 | `control-scale.test.ts` |
| 图标尺寸 | `ICON.xs/sm/md/lg/xl`、`--icon-xs/sm/md/lg/xl` | 控件内箭头 xs，小字旁 sm，列表行 md，主导航 lg，文件占位图 xl | SVG 填满容器用 `100%`，按比例确定尺寸用 `auto` | `icon-scale.test.ts` |

在「设置 → 外观」中用「动态效果」控制整个界面。默认选「开」。选「跟随系统」时，由 `shared/motion.ts` 监听系统的「减少动态效果」偏好。选「开」或「关」时，以应用里的选择为准。切换立即生效，重新打开应用时沿用上次的选择。

[动效管理](../../../../apps/dashboard/src/shared/motion.ts)把[每帧时长](../../../../apps/dashboard/src/shared/ui/activity-motion.ts)写入 `--activity-frame`。助手动作、扫光、加载图标、会话状态点和加载占位动画按每秒 24 帧播放。循环元素用 `ref={observeActivity}`，滚出视野或隐藏窗口就停止，重新可见时跟上当前节奏。短过渡按屏幕刷新率播放。

左右侧栏切换时，聊天区先采用最终宽度，再用位移过渡，避免长消息每帧重新换行。拖动分隔线时直接跟随指针。设置弹窗和菜单关闭时立即释放焦点，淡出期间不接收操作。关闭「动态效果」后，直接切换到最终状态。

对话里的新附件和引用播放入场动效，恢复草稿或滚动浏览历史时跳过。发送和停止按钮立即切换操作，图标交替淡入淡出。点开步骤摘要时只旋转箭头，内容直接展开，保持阅读位置稳定。

运行中的思考行和工具行共用一种文字扫光。预览文字固定在开头，亮光从左到右扫过可见文字，停一小会儿再重复。扫光按每秒 24 帧播放，思考行和工具行每轮约 2.67 秒，进度短标签每轮约 1.67 秒。展开的详情和计时不参与扫光。关闭「动态效果」或启用强制颜色模式时，停止扫光。

「跳到最新」按钮和选区引用浮层退出时立即停止接收操作。图片预览的缩放只作用于图片，关闭按钮保持原位。

同一层里需要分先后时，用 `calc(var(--layer-dialog) + 1)` 这样的写法，偏移可取 1–9。只给组件内部的元素排顺序时，可以直接写 0–5，比如让旋钮盖住轨道。

圆角和间距用 px：用户调整文字大小时，半径和间距保持不变。字号用 rem，跟随文字大小设置一起缩放。带文字的控件用 `min-height`，文字变大时会跟着长高。

## 控件高度

| 变量 | 高度 | 用途 |
| --- | --- | --- |
| `--control-xs` | 28px | 行内图标操作、消息复制、语言和日期范围按钮 |
| `--control-sm` | 32px | 打开方式菜单、引用候选、会话列表、设置弹窗的外观选项 |
| `--control-md` | 36px | 常规表单、搜索框、弹窗的确认和取消按钮 |
| `--control-lg` | 40px | 设置导航、侧栏新建对话、桌面路径输入框、首次设置的外观选项 |

有可见文字的控件用 `min-height`。把字号调到「大」或标签换行时，文字、上下内边距和边框可以撑高整行。纯图标方按钮的 `height` 和 `width` 用同一档，图形本身按需要留白。输入框和按钮拼接时，旁边的按钮随行拉伸。

面板和标题栏的高度由窗口布局决定，多行编辑器的上限由滚动需要决定。内容卡片要放下标题和说明，开关要让滑块贴合轨道。标签内的关闭键、候选行里的目录箭头和缩略图上的移除键还要给相邻操作留出空间。这些尺寸可以保留原值。控件高度测试检查变量定义、引用和使用量，允许上述像素高度。

## 图标尺寸

组件用 `ICON.*`，CSS 用 `--icon-*`。同一图标只在一处设尺寸。比如消息复制按钮在组件里用 `size={ICON.sm}`，样式只管按钮的布局和颜色。图标用固定像素，用户调大文字时图标保持原尺寸。

| 档位 | 尺寸 | 用途 |
| --- | --- | --- |
| xs | 12px | 控件里的展开箭头、徽标里的标记、小于 28px 的按钮图标 |
| sm | 14px | 搭配 11–13px 文字的小按钮、提示、复制按钮、统计标签和菜单项 |
| md | 16px | 默认档，适合 28–32px 的纯图标按钮、14px 及以上的文字、树和列表行 |
| lg | 20px | 主导航栏、标题和分类、提示和确认弹窗、图标块 |
| xl | 24px | 空状态、图片和文件占位图 |

## 字重

字体是可变字体，100 到 900 之间的任意值都能渲染。但在界面常用的 11–14px，相差不到 100 的两档肉眼分不出，600、650、700 看起来几乎一样，所以只留四档，也不设 700。浏览器默认把标题、`strong`、`b` 和表头画成 700，`base.css` 把它们统一成 semibold；这条规则不加权重，组件自己写的字重照样生效。Markdown 的标题和加粗也是 semibold，对话、文件预览和技能详情一致。

## 颜色用途

| 用途 | 变量 | 说明 |
| --- | --- | --- |
| 页面底色 | `--bg` | 导航、会话列表等低层表面 |
| 内容面 | `--surface` | 卡片、面板、对话栏 |
| 浮层 | `--surface-popover` | 菜单、弹层；暗色下比内容面更亮，靠亮度表达层级 |
| 外框 | `--surface-chrome` | 标题栏、图表画布等不透明浅色 |
| 中性填充 | `--fill`（5%）/ `--fill-strong`（10%）/ `--fill-selected` | 悬停、静音块、轨道、表头、持续选中 |
| 输入框 | `--field`，开关滑块 `--control-thumb` | 配合边界、焦点和错误状态 |
| 边框 | `--border`（10%）/ `--border-strong`（20%） | 中性透明度色 |
| 文字 | `--text` / `--text-soft` / `--text-muted` / `--text-disabled` | 主文字 / 必须读懂的说明 / 时间戳和占位符 / 禁用 |
| 主操作 | `--accent`、`--accent-hover`、`--accent-soft`，上面的字 `--text-on-accent` | LXE 为蓝色方案，不等于原文 `fill-primary` |
| 焦点 | `--focus-color`、`--focus-glow`，出错时 `--focus-invalid-color`、`--focus-invalid-glow-shadow` | 照搬 CDS：1px 饱和蓝 `#2a78d6` 细线紧贴控件，外侧 6px 模糊光晕（浅色 `#cde2fb`，深色 `#184f95` 的 60%）；`--focus-shadow` 在控件里侧再画 1px 页面底色，让焦点线和实心按钮分开。出错的控件换成红色同款（`#d03b3b` 细线）。焦点色不跟 `--accent` 走，因为主题色在深色下偏浅偏灰 |
| 状态 | `--success` / `--warning` / `--danger`，各带 `-soft` 底色和 `-border` 边界 | 浅底、文字、边界成组使用 |
| 危险操作 | 浅底用 `--danger` 与 `--bg` 混色，实心底用 `--danger-fill` / `--danger-fill-hover` 和白字 `--text-on-danger` | 两种按钮的 `--focus-danger-shadow` 都保留 1px 内侧留白，红色细线和光晕与错误字段共用色值 |
| 遮罩与阴影色 | `--scrim`、`--shadow-soft/medium/strong` | 阴影色只用来组成 `--shadow-sm/md/lg`，组件直接用阴影档位 |
| 图表 | `--chart-blue`、`--chart-grid`、`--chart-baseline` | 活动页图表和热力图 |
| 两种主题都不变 | `--paper`、`--paper-ink` | 文档预览始终是白纸黑字 |

## 最小使用示例

```css
.connection-note {
  padding: var(--space-8) var(--space-12);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text-soft);
  font-size: var(--font-size-small);
  transition: background var(--duration-fast) ease;
}
.connection-note:hover { background: var(--fill); }
```

亮暗切换不需要额外代码。字体、布局、输入错误及无障碍行为仍要页面自己实现。

## 旧变量名对照

2026 年 12 月起，原来的 `cds-theme.css` 和分散在各页面的别名合并进 `base.css`。阅读旧提交或下面的快照时可按此对照：

| 旧名称 | 现名称 |
| --- | --- |
| `--cds-surface-nav`、`--surface-subtle` | `--bg` |
| `--cds-surface-panel`、`--bg-soft` | `--surface` |
| `--cds-surface-popover` | `--surface-popover` |
| `--cds-alpha-1`、`--surface-muted`、`--row-hover` | `--fill` |
| `--cds-alpha-2` | `--border` 或 `--fill-strong`（按用途） |
| `--cds-alpha-3`、`--accent-muted` | `--border-strong` |
| `--cds-selected` | `--fill-selected` |
| `--cds-field` | `--field` |
| `--cds-thumb` | `--control-thumb` |
| `--cds-ink`、`--text-strong` | `--text` |
| `--cds-secondary`、`--muted` | `--text-soft` |
| `--cds-muted`、`--muted-light` | `--text-muted` |
| `--cds-disabled-ink` | `--text-disabled` |
| `--cds-accent`、`--cds-primary`、`--accent-strong`、`--info` | `--accent` |
| `--cds-accent-hover`、`--cds-primary-hover` | `--accent-hover` |
| `--cds-accent-tint`、`--info-soft` | `--accent-soft` |
| `--cds-primary-ink` | `--text-on-accent` |
| `--cds-danger-action` / `--cds-danger-hover` | `--danger-fill` / `--danger-fill-hover` |
| `--cds-focus` | `--focus-shadow` |
| `--rate-good` / `--rate-good-soft` | `--success` / `--success-soft` |
| `--shadow-card` | `--shadow-sm` |

## 历史快照

下面保存两类历史数据：CDS 证据中的原始／派生变量，以及 **LXE 在提交 7e2bef2d 时采用的适配变量快照**。它们使用上表左列的旧名称，不要把它们当成当前实现或官方主题。

| 文件 | 性质与用途 |
| --- | --- |
| [CDS 基础色表](../sources/cds-base-palette.csv) | 从原资源提取的 315 个基础色声明；它不是组件直接使用的完整用途层 |
| [桌面声明 JSON](../sources/desktop-cds-declarations.json) / [TSV](../sources/desktop-cds-declarations.tsv) | 原样保留的静态解析结果，含选择器、偏移与内部变量 |
| [LXE CSS 快照](lxe-theme.snapshot.css) | 与实现提交 7e2bef2d 中共享主题逐字相同，可查亮暗覆盖和别名 |
| [LXE 变量 JSON](lxe-theme.tokens.json) | 从本快照派生的声明及别名解析结果，方便检索或转换 |

### 7e2bef2d 快照变量表

下表由归档 CSS 自动整理。显示的是在该文件内递归展开别名后的值，**不是浏览器实际合成像素**；没有计算 alpha 与底色的混合，也没有包含其他文件的覆盖。原声明、暗色是否继承亮色表达式，见变量 JSON。

<!-- generated-token-table -->

共 58 个变量。

| 变量 | 亮色解析值 | 暗色解析值 |
| --- | --- | --- |
| `--cds-surface-nav` | `#fcfcfb` | `#151515` |
| `--cds-surface-panel` | `#ffffff` | `#1a1a19` |
| `--cds-surface-popover` | `#ffffff` | `#232322` |
| `--cds-ink` | `#0b0b0b` | `#f5f4ed` |
| `--cds-secondary` | `#52514e` | `#bfbdb5` |
| `--cds-muted` | `#898781` | `#9c9a92` |
| `--cds-alpha-1` | `rgb(11 11 11 / 5%)` | `rgb(255 255 255 / 5%)` |
| `--cds-alpha-2` | `rgb(11 11 11 / 10%)` | `rgb(255 255 255 / 10%)` |
| `--cds-alpha-3` | `rgb(11 11 11 / 20%)` | `rgb(255 255 255 / 20%)` |
| `--cds-field` | `rgb(255 255 255 / 50%)` | `rgb(255 255 255 / 5%)` |
| `--cds-selected` | `rgb(11 11 11 / 10%)` | `rgb(255 255 255 / 15%)` |
| `--cds-thumb` | `#ffffff` | `rgb(255 255 255 / 10%)` |
| `--cds-accent` | `#184f95` | `#6da7ec` |
| `--cds-accent-hover` | `#123e77` | `#92bff2` |
| `--cds-accent-tint` | `rgb(24 79 149 / 12%)` | `rgb(109 167 236 / 14%)` |
| `--cds-primary` | `#184f95` | `#6da7ec` |
| `--cds-primary-hover` | `#123e77` | `#92bff2` |
| `--cds-primary-ink` | `#ffffff` | `#0b0b0b` |
| `--cds-danger-action` | `#b42318` | `#b42318` |
| `--cds-danger-hover` | `#912018` | `#912018` |
| `--cds-focus` | `0 0 0 1px #ffffff, 0 0 0 3px #184f95` | `0 0 0 1px #1a1a19, 0 0 0 3px #6da7ec` |
| `--bg` | `#fcfcfb` | `#151515` |
| `--bg-soft` | `#ffffff` | `#1a1a19` |
| `--surface` | `#ffffff` | `#1a1a19` |
| `--surface-muted` | `rgb(11 11 11 / 5%)` | `rgb(255 255 255 / 5%)` |
| `--surface-subtle` | `#fcfcfb` | `#151515` |
| `--row-hover` | `rgb(11 11 11 / 5%)` | `rgb(255 255 255 / 5%)` |
| `--border` | `rgb(11 11 11 / 10%)` | `rgb(255 255 255 / 10%)` |
| `--border-strong` | `rgb(11 11 11 / 20%)` | `rgb(255 255 255 / 20%)` |
| `--text` | `#0b0b0b` | `#f5f4ed` |
| `--text-strong` | `#0b0b0b` | `#f5f4ed` |
| `--text-soft` | `#52514e` | `#bfbdb5` |
| `--muted` | `#52514e` | `#bfbdb5` |
| `--muted-light` | `#898781` | `#9c9a92` |
| `--accent` | `#184f95` | `#6da7ec` |
| `--accent-strong` | `#184f95` | `#6da7ec` |
| `--accent-soft` | `rgb(24 79 149 / 12%)` | `rgb(109 167 236 / 14%)` |
| `--accent-muted` | `rgb(11 11 11 / 20%)` | `rgb(255 255 255 / 20%)` |
| `--success` | `#287342` | `#8dca8d` |
| `--success-soft` | `#eef7f0` | `#253429` |
| `--success-border` | `#c9e2d0` | `#3e5844` |
| `--rate-good` | `#287342` | `#8dca8d` |
| `--rate-good-soft` | `#eef7f0` | `#253429` |
| `--danger` | `#b42318` | `#f28e85` |
| `--danger-soft` | `#fef3f2` | `#3d2827` |
| `--danger-border` | `#fecdca` | `#693b38` |
| `--warning` | `#805c13` | `#dec77f` |
| `--warning-soft` | `#fbf5df` | `#363022` |
| `--warning-border` | `#e9d9a4` | `#685632` |
| `--info` | `#184f95` | `#6da7ec` |
| `--info-soft` | `rgb(24 79 149 / 12%)` | `rgb(109 167 236 / 14%)` |
| `--focus-ring` | `rgb(24 79 149 / 12%)` | `rgb(109 167 236 / 14%)` |
| `--scrim` | `rgb(0 0 0 / 40%)` | `rgb(0 0 0 / 50%)` |
| `--shadow-soft` | `rgb(0 0 0 / 5%)` | `rgb(0 0 0 / 20%)` |
| `--shadow-medium` | `rgb(0 0 0 / 10%)` | `rgb(0 0 0 / 28%)` |
| `--shadow-strong` | `rgb(0 0 0 / 18%)` | `rgb(0 0 0 / 42%)` |
| `--shadow-card` | `0 1px 2px rgb(0 0 0 / 5%)` | `0 1px 2px rgb(0 0 0 / 20%)` |
| `--scrollbar-thumb` | `rgb(11 11 11 / 20%)` | `rgb(255 255 255 / 20%)` |

原规则与以上适配值的差异，见 [LXE 适配说明](../lxe-adaptation.md)。
