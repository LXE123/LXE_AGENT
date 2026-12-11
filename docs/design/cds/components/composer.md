# 会话输入框

在仓库根目录运行 `bun run cds:preview`，打开终端给出的地址，选择「会话输入框」。也可以在地址末尾加上 `?component=composer`。

展示页直接使用桌面端的 [ConversationComposer](../../../../apps/dashboard/src/features/sessions/composer/ConversationComposer.tsx)。每个主题有独立的会话和草稿。发送、停止、回答问题、审批和配置模型都在页面内模拟，不会调用模型、写入工作区或更改桌面设置。

## 怎么试

- 选「并排」对照浅色和暗色。选单个主题可以看完整宽度。切换布局会保留两边各自的草稿。「重置样本」会重新开始演示。
- 在每个主题上方选择会话状态、宽度和字号。「窄栏」把输入框限制在 300 px 以内。空间不够时，工具栏可以换行。
- 选中回复里的文字，点「引用」写评论，或点「引用整段」。点引用条可以查看全文，点右侧叉号只移除这一条。
- 点回形针加入一张图和一份 CSV。试着放大图片、移除附件，或粘贴超过 5,000 字符的文本，点开生成的文本附件。示例附件只在当前页面可用。

## 按钮什么时候变化

| 状态 | 预期表现 |
| --- | --- |
| 空闲 | 没有草稿时发送按钮禁用。输入正文、加引用或附件后可以发送。 |
| 运行中、排队中 | 空草稿显示停止。有草稿时只显示发送。清空草稿后恢复停止。按 Enter 不会停止任务。 |
| 停止中 | 停止按钮忙碌且不能重复点击，仍可起草下一条消息。 |
| 等待回答、等待审批 | 卡片接管输入区，工具栏隐藏。处理完后恢复原来的正文、引用和附件。 |
| 未配置模型 | 可以写草稿、加引用、选技能和附件。通过模型菜单模拟完成配置后才能发送。 |
| 未就绪 | 保留草稿，禁用编辑、添加附件和发送。 |

状态规则集中在 [composer-state.ts](../../../../apps/dashboard/src/features/sessions/composer/composer-state.ts)。[工具栏](../../../../apps/dashboard/src/features/sessions/composer/ComposerToolbar.tsx)读取同一份状态。输入框、选择器和草稿附件的布局见 [composer.css](../../../../apps/dashboard/src/features/sessions/composer/composer.css)。

## 如何验收

运行 `bun test apps/dashboard/test/behavior/cds-gallery.test.ts`。浅色和暗色各检查一次大字号窄栏，加入长引用、图片和文件后，引用的移除按钮应能直接点到，工具栏控件和文字垂直居中，思考强度与发送按钮保留间距。附件列表可以单独横向滚动，输入框整体不能被撑宽。

[展示页样本](../../../../apps/dashboard/test/behavior/gallery-composer.tsx)与[展示页检查](../../../../apps/dashboard/test/behavior/cds-gallery-runner.cjs)复用现有 Electron 测试进程。日志里的 `including composer` 是两种主题的输入框检查合计用时，包含加载样本，不包含构建展示页和启动 Electron。其余状态在展示页手动对照，发送和草稿恢复等交互另有[会话行为测试](../../../../apps/dashboard/test/behavior/runner.cjs)覆盖。
