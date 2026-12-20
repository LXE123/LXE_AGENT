# 会话侧栏

在仓库根运行 `bun run cds:preview`，打开终端给出的地址，选择「会话侧栏」，也可以在地址末尾加上 `?component=navigation`。亮暗主题各用一份[样本](../../../../apps/dashboard/test/behavior/gallery-navigation.tsx)，搜索、置顶和删除只影响当前样本。

## 怎么试

- 在 260 px 窄栏与自适应宽度之间切换。普通长标题末尾渐隐，悬停后可以点右侧的更多按钮。带分支或等待徽标的标题会提前截断，给箭头和徽标留出位置。
- 用 Tab 聚焦分支箭头，按 Enter 收起再展开。搜索「订单」时，结果平铺并显示工作区路径。清空搜索后回到分支树。
- 等待审批或回答时，徽标占用更多按钮的位置。右键或按 Shift + F10 仍能打开菜单，按 Esc 后焦点回到会话行。

## 状态与交互

[输入框和侧栏](../../../../apps/dashboard/src/features/sessions/session-waiting.ts)都优先提示审批。进入停止中时，侧栏隐藏等待徽标。状态同步失败时，圆点提示同步错误，已知的等待徽标仍可显示。

[会话行状态](../../../../apps/dashboard/src/features/sessions/session-row-state.ts)分别判断能否创建分支和删除会话。运行、排队、停止中或等待用户处理时不能从侧栏创建分支。删除操作沿用工作区传入的限制，提交操作期间菜单项暂时禁用。

[会话列表](../../../../apps/dashboard/src/features/sessions/SessionsIndex.tsx)管理搜索、分页和菜单焦点。[分支树](../../../../apps/dashboard/src/features/sessions/SessionBranches.tsx)管理层级和展开状态，[会话行](../../../../apps/dashboard/src/features/sessions/SessionRow.tsx)显示标题、圆点和徽标。菜单和删除确认见[会话操作](../../../../apps/dashboard/src/features/sessions/SessionActions.tsx)。

## 自动检查

运行 `bun test apps/dashboard/test/behavior/cds-gallery.test.ts`。[侧栏检查](../../../../apps/dashboard/test/behavior/gallery-navigation.cjs)用 Electron 验证长标题、按钮位置、等待徽标、选中与悬停、分支折叠及键盘焦点。日志中的 `navigation` 包含两个主题的样本加载和检查用时。
