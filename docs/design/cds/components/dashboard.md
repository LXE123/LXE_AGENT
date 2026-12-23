# 设置与业务页面

在仓库根运行 `bun run cds:preview`，选「设置与业务页面」，或在地址末尾加上 `?component=dashboard`。两个主题各有一份[本地样本](../../../../apps/dashboard/test/behavior/gallery-dashboard.tsx)，不会写入桌面配置、切换实际模型或启动任务。

## 怎么试

- **设置**。搜索一个不存在的名称，再清空搜索，检查原来的选中项和未保存圆点是否还在。示例故意把「通用」的标题加长，方便检查窄标题的截断效果。关掉「正在保存模型凭据」，点击「保存工作区」，按钮和蓝点应一起消失。搜索「语言」可以找到「通用」，搜索「版本」可以找到「运行状态」。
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

## 查找设置

[页面清单](../../../../apps/dashboard/src/desktop/settings-pages.tsx)把十个页面分成偏好设置、账号与模型、业务集成、系统四组。从侧栏打开设置进入「通用」，在「系统」组可查看「运行状态」。从输入框配置个人密钥或手动检查更新时，直接进入对应页面。

[搜索](../../../../apps/dashboard/src/desktop/settings-search.ts)只查页面和字段名称、状态、服务商名称与常用关键词。输入时保留当前页面。按回车打开第一项，按 Esc 清空搜索。搜「雅仓」可切到对应的 ERP 账号，搜「驱动」可展开紫鸟高级设置，搜服务商名称可以直接输入密钥。

## 设置的保存范围

「通用」放界面语言和默认工作区，「外观」放主题、字号、动态效果和助手形象。这些偏好选中即生效。「运行状态」用于排查后台服务。「关于 LXE」显示版本号和受支持平台的更新入口，点字标可以看六只助手的合影。

默认从叉叉开始，新建对话时轮换形象。「固定」会一直使用选中的那一只。每只的眼睛、颜色和最近 128 个会话对应的形象保存在本机。切换工作区时带走草稿也会带走当前形象。

六只助手保留矢量图形，动效按每秒 24 帧播放。工作时，进度行里的助手会持续做自己的招牌动作，和文字扫光共用时钟。进度行在工具组和正文之间移动时，动作会接着之前的节奏。停止任务、滚出视野或隐藏窗口时，循环随即停止。

「设置 → 外观 → 动态效果」有「跟随系统」「开」「关」三项，默认选「开」。选「跟随系统」时，系统开启「减少动态效果」后，应用也会关闭动画。关闭后，助手、文字扫光和加载图标立即停止，侧栏、弹窗和菜单直接切到目标状态。对话内容仍会实时更新，视频照常播放。

只在改动过的区域显示取消和保存。取消、保存与清除都只作用于当前区域。ERP 每个账号标签独立编辑，保存失败时就地显示错误并保留草稿。切换页面保留草稿，侧栏蓝点在该页最后一处修改保存或撤销后消失。关闭设置前若仍有修改，需要确认放弃。开启排障日志的确认只在保存日志设置时出现。

「模型与额度」集中展示云端模型状态、本地密钥和 DeepSeek 余额。每个服务商独立保留本次编辑的草稿，收起后仍显示未保存状态。只显示已有密钥的配置状态。更换时输入新密钥，删除时先展开危险操作并确认。保存位置和可用的缓存清理入口收在高级设置里。

[设置流程测试](../../../../apps/dashboard/test/desktop/settings-shell.cjs)同时修改密钥、工作区和日志，验证保存工作区后其他草稿还在。测试还模拟设备绑定失败和重试。绑定成功后再次打开弹窗，文件和密码应当清空，其他分区的草稿保留。

## Phase 3 复查结论

输入框、消息列表、会话侧栏和文件预览已经各自管理交互状态。其余区域沿用同一原则。能独立判断的规则用单元测试验证，依赖浏览器布局、焦点或输入的行为再放进画廊。

[工作台路由](../../../../apps/dashboard/src/features/workbench/WorkbenchPage.tsx)只负责选择工具页面和返回路径，[活动入口](../../../../apps/dashboard/src/features/stats/ActivityPage.tsx)只负责页面容器和标题，继续保留。各页面的数据来源、权限判断和更新时机不同，暂时没有合并为通用页面控制器的需要。

运行 `bun test apps/dashboard/test/behavior/cds-gallery.test.ts`，日志中的 `dashboard` 包含两个主题加载样本和执行[页面检查](../../../../apps/dashboard/test/behavior/gallery-dashboard.cjs)的时间。完整设置流程和任务执行见[渲染交互测试](../../../../apps/dashboard/test/behavior/renderer.test.ts)，真实账号登录和外部服务不在画廊的验证范围内。
