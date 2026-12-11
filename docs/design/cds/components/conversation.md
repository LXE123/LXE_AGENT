# 会话消息

从仓库根目录运行 `bun run cds:preview`，打开终端给出的地址，选择「会话消息」。也可以在地址末尾加上 `?component=conversation`。

左右两边是独立的浅色和暗色会话。可以分别切换场景、字号和栏宽，也可以单看一个主题。「窄栏」把滚动区域限制在 360 px 以内。切换场景会重新加载该段对话。

## 怎么试

| 场景 | 检查方法 |
| --- | --- |
| 完整对话 | 从最新回答往上滚动，展开执行过程和工具详情，再跳回最新消息。 |
| 用户消息 | 点引文查看原文，展开再收起长消息。切换到大字号和窄栏，检查附件、评论和正文是否完整可读。 |
| 助手回答 | 对照标题、表格、图片和代码块。试着在窄栏里阅读整条回复。 |
| 执行过程 | 展开两个月的检查记录。11 月的记录多了空思考和空白正文，两组工具卡应当一样紧凑。 |
| 问答与异常 | 查看问答摘要、压缩提示和读文件失败的提示，展开失败的工具查看详情。 |
| 产出文件 | 对照单文件和多文件。切到单个主题看宽栏排列，切到窄栏看长文件名。悬停文件卡时，对应回答的页脚应当显示。 |

[示例数据](../../../../apps/dashboard/test/behavior/gallery-conversation-data.ts)只在展示页使用。图片来自内存，打开文件、定位文件和创建分支只显示提示。展示页不会请求模型或读写工作区。

## 消息怎么排列

[展示页](../../../../apps/dashboard/test/behavior/gallery-conversation.tsx)复用桌面端的[会话窗口](../../../../apps/dashboard/src/features/sessions/virtual-window.tsx)。[消息入口](../../../../apps/dashboard/src/features/sessions/ConversationRows.tsx)按类型选择[行组件](../../../../apps/dashboard/src/features/sessions/rows/)，其中 `MessageMeta` 供用户气泡和回答页脚共用。

- [消息整理](../../../../apps/dashboard/src/features/sessions/presentation.ts)按回合放置状态、产出文件和回答页脚。空思考不占位置，错误与隐藏提示仍然显示。
- [执行过程](../../../../apps/dashboard/src/features/sessions/process.ts)管理展开和收起。展开后，[布局规则](../../../../apps/dashboard/src/features/sessions/conversation-layout.ts)根据相邻的可见消息连接同一回合的工具卡，遇到有内容的正文或思考就分开。
- 回答后有产出文件时，回答行与文件区相隔 14 px，文件区与页脚行相隔 12 px。这里量的是元素边缘，字形本身还有留白。

## 自动检查

从仓库根目录运行 `bun test apps/dashboard/test/behavior/cds-gallery.test.ts`。[会话检查](../../../../apps/dashboard/test/behavior/gallery-conversation.cjs)在两个主题下测量布局，检查展开、收起和悬停反馈。测试日志中的 `conversation` 是两个主题合计的消息检查耗时，包含加载样本的时间。
