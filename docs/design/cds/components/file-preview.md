# 右侧文件预览

在仓库根运行 `bun run cds:preview`，打开本地地址，选「文件预览」，也可以在地址末尾加上 `?component=preview`。[样本](../../../../apps/dashboard/test/behavior/gallery-preview.tsx)只用内存里的示例文件，不会调用本机的编辑器、终端或浏览器。

## 怎么试

- 先对照浅色和暗色。文件名太长时，标题显示省略号，关闭按钮留在标签右侧。标签太多时，只有标签列表横向滚动。
- 选单个主题，把可用宽度拉到 720 px 以上。拖动分隔条，或聚焦分隔条后用左右键调宽，每次移动 20 px。展开再还原，检查分栏宽度。
- 选「窄窗」看 320 px 下的代码工具栏。可用宽度小于 720 px 时，预览自动铺满会话区域，回到宽窗后保留原来的宽度和展开偏好。
- 用 Tab 聚焦标签，按左右键、Home 或 End 切换。打开「旧版清单.txt」，检查文件缺失提示、重新检查按钮和错误详情。按 Delete 关闭当前标签后，焦点回到相邻标签。

## 代码和验证

[布局规则](../../../../apps/dashboard/src/features/file-preview/layout-state.ts)决定是否分栏、宽度范围和活动标签。[会话容器](../../../../apps/dashboard/src/features/file-preview/Sidebar.tsx)保留每个会话的布局和打开请求，聊天内容单独更新时可复用[预览面板](../../../../apps/dashboard/src/features/file-preview/PreviewPanel.tsx)。[标签栏](../../../../apps/dashboard/src/features/file-preview/PreviewTabs.tsx)负责标题、关闭按钮和键盘焦点。文件变更和手动刷新仍由[文档查看器](../../../../apps/dashboard/src/features/file-preview/DocumentViewer.tsx)处理。

运行 `bun test apps/dashboard/test/behavior/cds-gallery.test.ts` 查看[双主题检查](../../../../apps/dashboard/test/behavior/gallery-preview.cjs)。日志中的 `preview` 包含两个主题的样本加载和操作用时。图片、表格、PDF 等行为见[预览回归测试](../../../../apps/dashboard/test/features/file-preview/runner.cjs)，正文图片和源码行号跳转见[会话测试](../../../../apps/dashboard/test/behavior/conversation-contracts.cjs)。
