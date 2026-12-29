# 会话数据流与架构

同一段回答从屏幕上逐字出现，到重新打开会话后从历史读出，始终使用同一个展示项 ID。Runtime 决定这段内容是什么，Gateway 交付更新，Dashboard 把更新合到读者眼前的那一行。

## 整体数据链路

```mermaid
flowchart TD
    log["Transcript JSONL · 只追加"] --> index["SQLite 展示索引 · 可重建"]
    log --> history["storage.ts 按组读历史<br/>conversation-projection.ts 生成展示项"]
    index --> history
    tools["tool-display.ts · 工具预览<br/>脱敏、截断、图片占位与 exec 命令"] --> history
    tools --> stream["final-answer-streamer.ts · 实时输出"]
    tools --> exec["后台 exec · 任务快照与输出预览"]
    history --> detail["agentcli · dashboardSessionDetailPreview"]
    exec --> detail
    detail -->|sessions.detail| controller["ConversationDisplayController · 窗口预算<br/>历史记下回合结束后交接"]
    stream -->|DesktopStreamBatchRequest| gateway["Gateway · local-conversation.ts<br/>调度队列与内存回合快照"]
    gateway -->|桌面增量与 activity| controller
    exec -->|background_task.changed| gateway
    exec -->|exec_finished| history
    exec -->|桌面任务事件与 sessions.execTasks| controller
    stream -->|EmitRequest| feishu["Gateway 渠道分发 → 飞书"]
    controller --> rows["presentation.ts 排列展示行<br/>image-view-groups.ts 对读图记录去重，conversation-layout.ts 整理步骤摘要"]
    rows --> layout["conversation-layout.ts 排列相邻行，连接工具卡片"]
    layout --> window["virtual-window.tsx 管理虚拟滚动<br/>ConversationRows.tsx 绘制可见行"]
```

| 层 | 拥有的状态和职责 | 与其他层怎样交接 |
| --- | --- | --- |
| Runtime（由 agentcli 提供 RPC 入口） | JSONL 是会话内容的事实源，记录消息、工具调用与结果、回合事件。SQLite 中的展示索引可从 JSONL 重建，用来定位每组内容的字节位置。Runtime 也管理运行状态和用量。 | 历史由 `sessions.detail` 分页提供，生成中的内容由桌面流推送。工具预览和最终回答的判定在这里完成。 |
| Gateway | 按会话调度发送、排队、追加指令和停止。在内存中保留排队、运行和最近结束的回合，供 `sessions.activity` 读取。 | 校验路由、批次顺序和版本，更新快照，原样转发已校验的桌面增量。工具预览沿用 Runtime 的脱敏结果。飞书沿用轻量的 `EmitRequest`，按渠道配置展示工具。 |
| Dashboard | 保存当前阅读窗口、待确认的发送、可见组、跟随位置和展开状态。 | 通过 RPC 和事件取得数据，按稳定 ID 合并后渲染。原始 transcript 和 SQLite 由 Runtime 读写。 |

## 统一展示契约

`sessions.detail` 用 `items` 返回内容，用 `turns` 返回回合信息，用 `messages_page` 返回游标。实时流按批发送展示项和回合状态的变化。类型定义见[共享契约](../../packages/foundation/protocol/src/generated/contracts.ts)和[桌面 RPC](../../packages/foundation/desktop-protocol/src/dashboard-rpc.ts)。

**一条内容是一个 `ConversationItem`。** 六种 `kind` 共用 `id`（展示项身份）、`display_group_id`（所属展示组）、可选的 `turn_id`、`created_at`（Unix 时间戳，毫秒）和 `revision`（版本）。历史和实时的 `revision` 是两种计数，只能在同一来源内比较，见下文交接一节。

| `kind` | 内容 |
| --- | --- |
| `user` | 用户文字，可带附件、客户端和服务端消息 ID。回合中途追加的输入可带 `steering: true`。 |
| `thinking` | 执行过程中的思考文字、状态和 `redacted_count`（已隐藏的思考块数）。 |
| `text` | 助手正文、状态和 `presentation`。`process` 显示为中间说明，`final` 显示为回答。 |
| `tool` | `call_id` 关联一次调用，`tool` 保存这次调用的 `ToolStep`，包括状态、耗时和可用的输入、结果或错误预览。 |
| `compaction` | 上下文压缩标记，可带 `compacted_count`。所有压缩标记都按发生顺序显示在时间线上。 |
| `error` | 回合错误，用 `message` 携带错误文字。 |

**一个回合共用一份 `ConversationTurnMeta`。** `turn_id` 关联各展示项。`status` 表示排队、运行、停止中或终态，也可为 `null`。`phase` 表示当前执行阶段，`started_at` 是开始时间（毫秒），两者都可省略。`elapsed_ms` 未知时为 `null`，`forkable` 为真时可从这里创建分支。`revision` 和可选的 `persisted_revision` 是读取时已索引的 transcript 事件数，用来判断两次历史读取谁更新。

产出文件随回合信息返回。Runtime 按回合汇总文件，跳过重复的 `artifact_id` 和同一回合内的重复路径，把公开字段写入 `artifacts`。前端直接把这份列表放在回合内容尾部，展开或收起工具组时仍能看到文件。

**实时更新有三种。** 每个 `DesktopStreamBatchRequest` 用 `seq` 标明批次顺序，`mutations` 中的每个 `DesktopStreamMutation` 表达一次变化。

| `kind` | 接收方如何应用 |
| --- | --- |
| `item_upsert` | 按 `item.id` 插入或更新整个展示项。例如工具完成时，原行获得结果。 |
| `item_delta` | 按 `item_id` 把 `delta` 追加到已有思考或正文的 `text` 字段，同时更新 `revision`。 |
| `turn_updated` | 更新流的 `state`（`delta`、`final`、`error`）、`display_metrics` 和 `revision`。有写入回执时还带 `persisted_revision`。 |

请求前或溢出重试时，模型开始生成历史摘要后，`display_metrics.phase` 为 `compacting_context`，桌面显示“正在压缩上下文”。

输入框的上下文面板从 `display_metrics.context_breakdown` 读取各类占用和压缩预留。面板将对话与附件（`messages`）和工具返回结果（`tool_results`）合计为「消息」，分段条也只显示一段。每项百分比都以整个窗口为分母。重开会话时读取 `context_display` 快照，旧快照没有分类时只展示已有的总占用和剩余空间。

下方的缓存命中率按一轮内各次请求的输入量累计计算，等于缓存读取量除以新增输入、缓存读取和缓存写入之和。没有输入数据时显示“—”。输出量单独列出。回合结束后保留最近一轮的结果。

**最终回答由 Runtime 标记。** 历史投影和实时流共用 `textPresentation`。最后一次生成中的非空白正文才可能标为 `final`。这次生成还必须没有工具调用、没有报错或中止，回合也没有失败或取消。即使只读到较早的一页，历史投影也会检查同一回合后面是否还有生成。前端直接读取 `presentation`。[历史投影](../../packages/agent/runtime/src/display/conversation-projection.ts) · [实时流](../../packages/agent/runtime/src/engine/final-answer-streamer.ts)

**工具预览也由 Runtime 生成。** 历史和实时都通过 `conversationToolStep` 使用 `buildToolDisplayStep`，传入 `showInput: true, showResultDetails: true`。它遮盖已识别的凭据，用占位文本替换图片数据，并截断过长的预览。`exec` 的命令保留完整长度和换行，照常脱敏。Runtime 在裁剪模型上下文前生成结果或错误预览，随工具结果保存。旧记录可以从调用和结果重建预览。[工具预览](../../packages/agent/runtime/src/tooling/tool-display.ts)

`ask_user_question` 会解开单个文本块里的答案 JSON，在预算内保留可解析的问答，供前端绘制摘要。历史页对结果和错误还设有整页字节预算，分配时优先给问答 JSON 留空间。[历史页预览](../../apps/agent-cli/src/dashboard-service.ts)

## 展示项 ID 与分页游标

同一项跨路径合并用 `id`，翻页用 `display_group_id`。历史组 ID 由 Runtime 将 `[sessionId, groupNumber]` 序列化为 JSON，做 base64url 编码后加上 `dg1_` 前缀。普通历史消息的 `display_id` 是 `<组 ID>:<组内序号>`，序号从 0 开始。实时内容在取得写入回执前可暂用回合 ID 作组 ID，持久化后仍靠展示项 ID 对齐。[分组、索引与游标](../../packages/agent/runtime/src/state/storage.ts)

| 展示项 | ID 规则 |
| --- | --- |
| 用户输入 | `user:<标识>`。依次取 `client_message_id`、`message_id`、投影来源 ID（历史中为 `display_id`）。桌面待发送的气泡从一开始就用客户端 ID。 |
| 正文与思考 | `<msgId>:<contentIndex>`。优先用助手消息的 `id`，旧历史缺失时用 `display_id`，再回退到组 ID。通常取内容块的数组下标，`assistant_partial` 保存了原始 `contentIndex` 时沿用原值。 |
| 工具 | `tool:<owner>:<callId>`，两段分别经过 `encodeURIComponent`。优先以回合 ID 为 `owner`，缺失时用组 ID。调用和结果共用一项，旧记录缺少调用 ID 时以消息 ID 和块下标代替，并按出现顺序配对匿名调用。 |
| 压缩与错误 | 压缩标记用 `compaction:<display_id>`。展示索引按事件位置给回合内的标记补上 `turn_id`。回合错误用 `error:<turn_id>`，历史投影把该错误的 `display_id` 设为回合 ID，与实时错误一致。 |

Runtime 先划定页内展示组，再过滤技能注入、环境上下文和中止通知等内部消息。即使整组没有可见项，它仍出现在 `messages_page.group_cursors` 中，前端翻页可以越过这个组。如果工具调用和结果分在两页，Runtime 会补读同回合的相关组配对，把工具行留在首次出现的位置。

从回合输入到 `turn_end`，请求前（`pre_call`）、溢出后（`overflow`）和最终回答后（`post_turn`）的压缩都按记录顺序进入执行过程。运行中读到历史压缩标记时，它就在对应位置出现。上下文重置和记忆清空沿用原来的时间线标记。升级后首次启动会从原始记录重建一次旧会话的展示索引。

## 实时流如何交给历史

1. **先接有序的增量。** 流内每次修改的 `revision` 递增，批次 `seq` 必须连续。Gateway 将批次应用到内存快照，同时把原批次发给 Dashboard。Dashboard 忽略重复批次，遇到缺口就重新查询 `sessions.activity`，从完整快照继续。[Gateway 批次处理](../../apps/gateway/src/orchestration/local-conversation.ts)
2. **回合进行中，以实时副本为准。** 同一 ID 的项合到同一行，内容取实时那份；历史只补实时缺少的工具输入、结果、错误或图片引用。只在一路出现的内容按共有项的位置插回，保留中途追加的输入和暂未写入的块。历史确认客户端 ID 和全部附件 ID 后，控制器才撤掉待发送记录。
3. **历史记下回合结束，就交接。** Runtime 写完用户输入、每次回复、工具结果和中断时保存的正文与思考后，最后才写 `turn_end`。不论回合是完成、出错还是被停止，历史里只要出现这个回合的终态，它保存的内容就已全部在 transcript 里。控制器这时丢掉实时副本，此后这个回合只显示历史。

不要拿历史和实时的 `revision` 比大小。历史的数是整个会话已索引的 transcript 事件数，会话越长越大；实时的数是这个回合内展示修改的次数，每回合从 0 开始，回答越长越大。两者比较的结果只反映会话和回答的长短，与哪份内容更新无关。同一来源内比较仍然有效：两次历史读取之间、两份实时快照之间，都取 `revision` 较大的那份。

交接后屏幕与重新打开会话看到的一致。Runtime 会保存回复中断前的思考，交接后仍能看到。只有旧版本写的记录会在交接时丢失这些思考。写到一半的工具调用不会实时显示，也不会保存。排队中就被停止的回合从未写入 transcript，没有终态可等，它的气泡由 Gateway 的回合状态显示。[控制器](../../apps/dashboard/src/features/sessions/display-controller.ts) · [逐项合并](../../apps/dashboard/src/features/sessions/tool-state.ts)

**后台 `exec` 有自己的版本号。** 回合已结束时，命令仍可能在运行。agentcli 用同一份任务快照生成工具步骤，实时通过 `background_task.changed` 推送，读取历史时由 `dashboardSessionDetailPreview` 按回合和调用 ID 更新对应的 `exec` 行。Dashboard 先订阅更新，再用 `sessions.execTasks` 补齐快照，按会话、原回合、调用 ID 和 `exec_id` 识别任务，只接受更新的 `task.revision`。这样命令结束时可以单独更新原工具行，保留输入预览，迟到的运行中快照也不会把它改回去。[任务预览](../../apps/agent-cli/src/exec-display.ts) · [前端订阅与恢复](../../apps/dashboard/src/features/sessions/exec-live-output.ts)

**后台命令退出后，重开历史也能看到结果。** `exec` 转入后台时，Runtime 在 `tool_display` 里保存 `exec_id`。进程退出后，Runtime 追加一条 `exec_finished`，按会话、原回合、工具调用和进程标识找到原工具行。即使模型没调用 `wait`，或者退出时已经到了下一轮，单独加载原来那一页也能恢复状态和耗时。记录不重复保存输出，不增加对话消息。

旧记录缺少退出事件时，Runtime 会查找当前加载的历史里匹配的 `wait`，只认工具返回头里的结束状态，忽略命令自己打印的内容。回合已结束、没有实时任务、也没有退出依据时，工具行显示「结果未确认」并停止扫光。仍在后台执行的命令继续跟随实时快照更新。

## 前端模块怎么找

| 模块 | 负责什么 |
| --- | --- |
| [display-controller.ts](../../apps/dashboard/src/features/sessions/display-controller.ts) | `ConversationDisplayController` 管理阅读窗口和发送状态，接收历史、activity 与后台任务更新，发布合并后的行。切换会话或窗口后丢弃旧分页响应。 |
| [model.ts](../../apps/dashboard/src/features/sessions/model.ts) | 按游标拼接前后页、刷新最新页。阅读窗口与保留的最新页合计按 60 组、16 MiB 序列化展示数据控制，优先从远离阅读位置的一端整组淘汰，可见组允许超限。 |
| [live-stream.ts](../../apps/dashboard/src/features/sessions/live-stream.ts) | 把一批 mutations 应用到 activity，报告已应用、已忽略或有缺口，供事件订阅端恢复。 |
| [presentation.ts](../../apps/dashboard/src/features/sessions/presentation.ts) | 将历史、流和待发送输入排成展示行，安排回合状态、文件和回答页脚的位置。 |
| [image-view-groups.ts](../../apps/dashboard/src/features/sessions/image-view-groups.ts) | 按回合和查看记录 ID 去重，保留每次读取的原始行。文件同名不影响区分。 |
| [conversation-layout.ts](../../apps/dashboard/src/features/sessions/conversation-layout.ts) | 把同一轮相邻的思考和工具调用整理成一条可展开的摘要。摘要和组内的读图行共用按读取顺序排列的图片列表。运行和停止中的进度提示用作最新步骤组的标题，或跟在最新正文和文件下方。成功后隐藏状态行，保留原始状态供会话列表判断已读。失败和取消状态留在本轮开头。最终回答和产出文件按回合关联页脚，找不到时按展示组查找。 |
| [view.tsx](../../apps/dashboard/src/features/sessions/view.tsx) / [virtual-window.tsx](../../apps/dashboard/src/features/sessions/virtual-window.tsx) | `SessionDetailView` 装配详情页和输入框。`ConversationWindow` 按排版结果测量和挂载可见行，处理翻页、跟随最新消息和恢复阅读位置。 |
| [ConversationRows.tsx](../../apps/dashboard/src/features/sessions/ConversationRows.tsx) | `UnifiedConversationRow` 按行类型选择组件。流式回答更新时，同一会话的文件操作回调保持稳定。行数据和操作都没变就复用原来的显示，比较时跳过共享的消息内容。 |
| [rows/](../../apps/dashboard/src/features/sessions/rows/) | 用户气泡、助手回答、思考、工具详情、过程状态和文件列表分别由独立组件绘制。用户气泡和回答页脚共用 `MessageMeta` 显示复制按钮和消息时间。 |
| [ConversationComposer.tsx](../../apps/dashboard/src/features/sessions/composer/ConversationComposer.tsx) | 组合编辑器、引用、附件和工具栏，处理发送、停止及问题和审批卡片。按钮、回车、粘贴和拖放共用 [composer-state.ts](../../apps/dashboard/src/features/sessions/composer/composer-state.ts) 算出的输入框状态。 |
| [ComposerToolbar.tsx](../../apps/dashboard/src/features/sessions/composer/ComposerToolbar.tsx) | 排列工具栏按钮。模型、思考强度和上下文用量的弹层由各自的组件处理。输入框样式见 [composer.css](../../apps/dashboard/src/features/sessions/composer/composer.css)，输入框在页面中的位置由 [conversation-workspace.css](../../apps/dashboard/src/styles/conversation-workspace.css) 控制。 |
| [useComposerAttachments.ts](../../apps/dashboard/src/features/sessions/composer/useComposerAttachments.ts) | 接收文件选择、粘贴和拖放，交给 [attachment-draft.ts](../../apps/dashboard/src/features/sessions/attachment-draft.ts) 按会话管理。草稿里的预览和移除入口见 [ComposerAttachments.tsx](../../apps/dashboard/src/features/sessions/composer/ComposerAttachments.tsx)。 |
| [SessionsIndex.tsx](../../apps/dashboard/src/features/sessions/SessionsIndex.tsx) | 展示可搜索、可分页的会话列表与分支树，提供打开、置顶、重命名等会话操作。 |
