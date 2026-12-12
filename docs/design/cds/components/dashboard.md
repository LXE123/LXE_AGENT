# 设置与业务页面

在仓库根运行 `bun run cds:preview`，选「设置与业务页面」，或在地址末尾加上 `?component=dashboard`。两个主题各有一份[本地样本](../../../../apps/dashboard/test/behavior/gallery-dashboard.tsx)，不会写入桌面配置、切换实际模型或启动任务。

## 怎么试

- **设置**。搜索一个不存在的名称，再清空搜索，检查原来的选中项和未保存圆点是否还在。示例故意把「模型设置」的标题加长。关掉「正在保存模型凭据」，点击「保存工作区」，按钮和蓝点应一起消失。搜索「语言」可以找到「外观」，搜索「版本」可以找到「运行状态」。
- **模型**。上下两张卡片来自不同的凭据来源。切换云端卡片的版本，查看不可用原因。本机选择保持原样，当前模型标记只跟随实际使用的来源和版本。
- **技能任务**。先全选店铺，再清空，检查必填提示。示例直接使用任务字段，清空时就展示错误。真实任务在提交时校验。
- **活动**。切换柱状图和折线图。用 Tab 进入图表，按左右键逐日移动，用 Home 和 End 跳到两端，按 Esc 收起提示。

## 维护时从哪里改

| 区域 | 规则和职责 |
| --- | --- |
| 设置中心 | [分区模型](../../../../apps/dashboard/src/desktop/settings-model.ts)判断哪些区域有改动。[区域表单](../../../../apps/dashboard/src/desktop/settings-section-form.tsx)只在有修改时显示保存按钮。[提交规则](../../../../apps/dashboard/src/desktop/settings-input.ts)只提交当前区域的字段，接口要求的工作区路径沿用已保存值，只有「保存工作区」会提交新路径。 |
| 账号与云端 | [绑定操作](../../../../apps/dashboard/src/desktop/use-cloud-enrollment.ts)管理绑定文件、密码、激活和重试。桌面状态订阅仍归[设置入口](../../../../apps/dashboard/src/desktop/use-desktop-settings.ts)管理。[账号登录](../../../../apps/dashboard/src/desktop/use-cloud-account.ts)和[身份判断](../../../../apps/dashboard/src/desktop/cloud-identity.ts)沿用各自的实现。 |
| 模型管理 | [模型规则](../../../../apps/dashboard/src/features/models/model.ts)按凭据来源和供应商定位分组。[模型卡片](../../../../apps/dashboard/src/features/models/ModelProviderCard.tsx)展示正在浏览的版本，[分组页面](../../../../apps/dashboard/src/features/models/view.tsx)保留各组的浏览选择。 |
| 工作台 | [任务字段](../../../../apps/dashboard/src/features/workbench/skill-task-field.tsx)负责输入和提示。[进度查询](../../../../apps/dashboard/src/features/workbench/use-task-run-progress.ts)分开处理当前记录与历史记录，切换任务后清理计时器。[运行规则](../../../../apps/dashboard/src/features/workbench/skill-task-run.ts)按最新任务判断能否再次启动，即使用户正在看历史记录也一样。 |
| 统计与活动 | [统计页](../../../../apps/dashboard/src/features/stats/view.tsx)管理查询、日期范围和显示模式。[图表](../../../../apps/dashboard/src/features/stats/UsageDailyChart.tsx)负责动画、焦点和提示。[计算规则](../../../../apps/dashboard/src/features/stats/usage-chart-model.ts)按本地日历补零并确定刻度。 |

## 设置的保存范围

外观、字号和界面语言选中即生效。版本号和受支持平台的更新入口放在「运行状态」。

本地密钥和默认工作区各自保存，ERP 每个账号标签单独保存。侧栏蓝点表示该页还有未提交的修改。切换页面保留草稿，恢复原值或成功保存最后一处修改后，蓝点消失。关闭设置前若仍有修改，需要确认放弃。切换模型服务前只确认放弃当前密钥草稿，开启排障日志的确认只在保存日志设置时出现。

[设置流程测试](../../../../apps/dashboard/test/desktop/settings-shell.cjs)同时修改密钥、工作区和日志，验证保存工作区后其他草稿还在。测试还模拟设备绑定失败和重试。绑定成功后再次打开弹窗，文件和密码应当清空，其他分区的草稿保留。

## Phase 3 复查结论

输入框、消息列表、会话侧栏和文件预览已经各自管理交互状态。其余区域沿用同一原则。能独立判断的规则用单元测试验证，依赖浏览器布局、焦点或输入的行为再放进画廊。

[工作台路由](../../../../apps/dashboard/src/features/workbench/WorkbenchPage.tsx)只负责选择工具页面和返回路径，[活动入口](../../../../apps/dashboard/src/features/stats/ActivityPage.tsx)只负责页面容器和标题，继续保留。各页面的数据来源、权限判断和更新时机不同，暂时没有合并为通用页面控制器的需要。

运行 `bun test apps/dashboard/test/behavior/cds-gallery.test.ts`，日志中的 `dashboard` 包含两个主题加载样本和执行[页面检查](../../../../apps/dashboard/test/behavior/gallery-dashboard.cjs)的时间。完整设置流程和任务执行见[渲染交互测试](../../../../apps/dashboard/test/behavior/renderer.test.ts)，真实账号登录和外部服务不在画廊的验证范围内。
