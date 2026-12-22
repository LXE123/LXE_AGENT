# Gateway ↔ agent-cli JSON-RPC 2.0

Electron Main 中的 Gateway 启动独立的 agent-cli 子进程：

```text
agent-cli serve --input-format stream-json --output-format stream-json
```

`serve` 使用标准 [JSON-RPC 2.0](https://www.jsonrpc.org/specification) 封装，stdin/stdout
仍按 JSONL 分帧：一行一个 JSON 对象或 batch 数组，正文中的换行由 JSON 转义。
stdout 只写协议消息，日志写 stderr。桌面 Renderer ↔ Electron 的 IPC 不变。
独立的单次执行接口 `agent-cli exec` 见 [Agent CLI exec](../../harness/runtime/agent_cli_exec.md)。

## 启动握手

`jsonrpc: "2.0"` 表示通信规范版本；业务协议版本由共享包中的
[`AGENT_PROTOCOL_VERSION`](../../../packages/foundation/desktop-protocol/src/index.ts) 单独管理。
`initialize.params` 在资源路径、数据目录、工作区和技能权限之外必须携带对应的
`protocol_version`；成功结果返回相同版本，不能从旧文档复制固定数字。

业务协议 v28 移除了后台任务唤醒接口。`run_turn` 只接受带有消息 ID 的普通回合。

业务协议 v36 新增 `run_turn.job.response_stream`。需要实时回复时，调用方同时提供响应路由和流式设置。仅提供路由时，agent-cli 交付最终答复或错误。v35 会拒绝带有新字段的任务，因此两端在初始化时检查版本。

agent-cli 在创建 runtime host 前验证业务版本；Gateway 核对响应并完成产品 MCP 配置同步后才标记 ready。
版本不匹配立即失败，不自动重启同一不兼容程序。初始化期间复用同一个 Promise，
完成后重复初始化返回当前健康信息；初始化前只允许 `initialize` 与 `shutdown`。
两端随桌面应用一起更新，不接收原来的 `version/command/payload/ok` wire 封装。

桌面在每次 Harness 启动（包括重启）后调用 `sync_mcp_server_presets`，参数为 `{ servers: [...] }`。
每项使用 MCP 添加接口的 `name`、`transport` 和连接字段，可用 `connector_description` 提供模型可见的服务简介。`enabled` 指定新条目的默认开关。
Harness 在配置文件锁内补齐条目、更新传入的连接字段和简介，保留已有开关和未传入的用户字段，返回 `{ added: string[], updated: string[] }`。
多个条目一起校验和写入，配置损坏或名称冲突时返回实际错误且不写文件。桌面记录该错误（`mcp_preset_sync_failed`）后继续启动，不因此阻止 Harness 就绪。接口只同步配置，不建立连接。
产品服务清单由 Electron 提供，用户配置的读写归 Harness；未传预置清单的独立 Harness 不执行这一步。

## Host MCP

从业务协议 v35 起，Electron 可以在启动时给 agentcli 提供多个进程内 MCP 服务。Electron 持有服务端实例，agentcli 持有客户端。两端复用现有子进程的标准输入输出，每个服务有自己的逻辑通道。[定时任务](../automations.md#桌面-mcp-接口)与[侧边栏浏览器](../file-preview.md#侧边栏浏览器-mcp)分别注册为 `scheduler` 和 `browser`，各自允许桌面和飞书回合使用。

### 接入一个服务

1. 在 Electron 中用 [desktopHostMcp](../../../apps/desktop/src/main/gateway/host-mcp.ts) 注册服务清单、MCP 工具声明和调用处理函数。将返回值加入 `DesktopGatewayOptions.hostMcpServers`。依赖 Gateway 实例的服务（如 `scheduler`）在实例创建后、`composition.start()` 前加入同一份清单。两个服务可以各自声明同名工具。
2. Gateway 把清单放在 `initialize.params.host_mcp_servers`。每项包含 `name`、`title`、`description`、`enabled` 和可选的 `platforms`、`tool_timeout_ms`。清单在本次进程生命周期内固定，重启时重新发送。服务名中的连字符和下划线会映射到相同的工具命名空间。
3. agentcli 用当前回合的 `job.source.platform` 筛选服务。首个允许使用该服务的会话触发连接，后续会话共享连接。开关和配置冲突见 [MCP 配置](../../harness/runtime/tools/mcp.md#配置来源与启停开关)。

省略 `platforms` 等同于 `["desktop", "feishu"]`。只允许桌面时写 `["desktop"]`，只允许飞书时写 `["feishu"]`，空数组表示两个平台都不可用。握手时会拒绝重复或未知的平台。这个列表控制服务对哪些回合可见和可调用，`enabled` 控制服务的全局开关。

从业务协议 v37 起，Host MCP 可以用 `tool_timeout_ms` 声明单次工具调用的超时，单位为毫秒，取值为 1 到 2,147,483,647 的整数。agentcli 对未声明的服务沿用 30 秒，包括 `scheduler`。`browser` 声明 45 秒，给最长 30 秒的条件等待留出检查和返回时间。各服务的连接启动超时仍为 10 秒。升级时需同步更新 Electron 和 agentcli。

处理函数收到 `name`、`arguments`、`caller`、`signal` 和 `assertCurrent()`，返回 MCP 的 `CallToolResult`。agentcli 从当前回合生成 `_meta["lxe.desktop/caller"]`，其中包含平台、会话、回合和工具调用 ID。Electron 逐次检查工具名和服务允许的平台，并核对调度器中该会话的活跃回合 ID、真实来源平台及取消状态。服务还要校验具体参数、资源归属和业务权限，把 `signal` 传给可取消操作，异步等待后在写入前调用 `assertCurrent()`。处理函数抛出的异常经脱敏和限长后以工具错误返回。

### 给模型的使用说明

注册 `desktopHostMcp` 时可与 `description` 一起传入可选的 `instructions` 字符串。简介说明服务能做什么，使用说明交代选择工具、复用现有状态和与用户协作的原则。具体参数仍写在工具的 `description` 和 `inputSchema` 中。示例见 [browser 的注册代码](../../../apps/desktop/src/main/gateway/browser-mcp.ts)。

Electron 在 MCP 的 `server/discover` 握手中返回使用说明，Gateway 启动清单保持原样。agentcli 在[服务目录](../../harness/runtime/tools/mcp.md)里保留简介，完整说明由 CodeMode 按需提供。只有当前会话能发现该服务的工具时，才能通过 `describeNamespace` 读取指南。说明是服务级静态文本，所有使用同一连接的会话都能读到，请勿放入账号、页面或其他会话数据。

### 消息和生命周期

| 外层通知 | 方向 | 用途 |
| --- | --- | --- |
| `host_mcp.open` | agentcli → Electron | 为已注册服务建立通道，携带 `server` 和递增的 `channel` 编号 |
| `host_mcp.message` | 双向 | 同一地址加 `message`，原样携带一条 MCP JSON-RPC 请求、响应或通知 |
| `host_mcp.close` | 双向 | 释放对应通道，其他服务保持连接 |

外层通知没有 `id`。内层请求由每条通道的 SDK 独立匹配，单条内层消息上限为 10 MiB。工具结果超限时返回带原请求 ID 的错误。Gateway 将这些通知直接交给 [HostMcpBridge](../../../packages/foundation/desktop-protocol/src/host-mcp-bridge.ts)，即使展示事件还在等待，工具处理函数也可以反向发起 `dashboard_call`。

同一服务收到编号更大的 `host_mcp.open` 时，先释放残留的旧通道，再建立新通道。重复或过期的打开请求、旧通道迟到的消息和关闭通知都会被忽略，其他服务的通道不受影响。

回合取消通过 SDK 的 `notifications/cancelled` 送达对应调用。停用服务会释放共享连接，空闲会话在恢复执行时重新检查开关和连接。子进程退出时 Gateway 关闭该进程的所有通道。示例见 [跨进程测试](../../../apps/desktop/test/host-mcp.test.ts)。

## 请求、响应与通知

```json
{"jsonrpc":"2.0","id":"request-1","method":"resolve_workspace_directory","params":{"session_id":"session-1"}}
{"jsonrpc":"2.0","id":"request-1","result":{"found":true,"path":"/work"}}
{"jsonrpc":"2.0","id":"request-2","error":{"code":-32000,"message":"run not found","data":{"code":"RunUnavailable"}}}
{"jsonrpc":"2.0","method":"session.changed","params":{"thread_id":"session-1","payload":{"changes":["messages"]}}}
```

MCP 设置页通过 `dashboard_call` 的 `mcp.servers.list/add/update` 查看配置、添加服务和切换开关，不建立连接或发起登录。登录由 Harness 的 `agent-cli mcp login <name>` 发起，Harness 负责打开授权页、处理回调、保存凭据、续期与重连。设置页配置变更通过原有 Dashboard 操作刷新列表，独立登录不发送连接状态事件。

命令和展示事件以 [`AgentCommandPayloads` 与 `AgentEvent`](../../../packages/foundation/desktop-protocol/src/index.ts) 为准，Host MCP 通知见 [`HostMcpNotification`](../../../packages/foundation/desktop-protocol/src/host-mcp.ts)。执行与控制使用 `run_turn`、`cancel_turn`、`steer_turn`，会话状态使用 `session_status`。Dashboard 查询使用 `dashboard_call` 携带 `{ operation, input }`。方法只接受对象参数，省略 params 按空对象校验。

永久删除会话前，桌面通过 `session_attachment_paths` 取得该会话的历史附件路径。删除成功后，通过 `unused_attachment_paths` 分批核对待清理的粘贴文件。agent-cli 只返回所有会话历史都没有引用、且桌面上报的接收会话都已删除的路径。文件由 Electron 清理。

桌面问题通过 `sessions.questions` 查询当前快照、`sessions.answer` 提交答案，均由专用 Dashboard operation 到达 Runtime，不进入普通消息队列。`session.changed` 的 `questions` 变化只通知客户端重新查询，详见 [结构化提问](../../harness/runtime/tools/ask-user-question.md)。

Gateway 生成 UUID 请求 ID；通用解析器接受字符串、有限数值与 null，并原样回传。
成功响应只有 result，失败响应只有 error。无 id 的调用是通知，即使未知方法、
非法业务参数或执行失败，也不会回送响应，只记录诊断。

主要服务端通知包括：`item.completed`、`conversation.stream.delta`、`typing.changed`、
`background_task.changed`、`managed_llm.authentication_failed`、`session.changed`、
`system.ready`、`system.status`、`thread.started`、`turn.started`、`turn.completed`、`turn.failed`。
原事件的路由字段与 payload 放进 params；Gateway 校验后转成内部 AgentEvent，
其 type、路由和 payload 保持，内部事件不包含协议版本。

`conversation.stream.delta.params.payload` 按 `seq` 交付展示更新。`item_upsert` 写入完整
`ConversationItem`，`item_delta` 追加文本，`turn_updated` 更新状态和展示指标。
同一条流的 `revision` 单调递增。`persisted_revision` 是已写入 transcript 的事件计数，
可与 `sessions.detail` 返回的 `turns[].persisted_revision` 对照。历史页的 `items`
沿用流式条目 ID，`created_at` 使用毫秒。分页游标覆盖含内部消息的展示组。
`context_source` 允许省略或取 `estimated`、`usage_calibrated`。协议 batch 与展示 batch
是两个不同层次：前者合并 RPC 消息，后者承载一轮展示更新。

RPC batch 并发处理各项，只汇总有响应的条目；全通知 batch 不写响应，空数组返回
Invalid Request。Gateway 正常业务仍逐行发送单条请求，响应可乱序到达。

## 错误与连接生命周期

### 业务契约的维护来源

`@lxe/protocol` 中的 `AgentJob`、`EmitRequest`、`DesktopStreamBatchRequest` 以
`packages/foundation/protocol/schemas` 下的 JSON Schema 为唯一来源。工具步骤、过程块、
展示指标与 JSON 值等共享定义集中在 `common.schema.json`，三个入口通过本地 `$ref` 引用。
其他 RPC 方法和事件的手写校验暂不在此生成范围内。

修改契约时，从仓库根运行 `bun run protocol:generate`，把 Schema 与生成的
`src/generated/contracts.ts` 一起提交。原有类型名称、包导出路径和 Ajv 校验入口保持不变。
生成文件禁止手改；`bun run protocol:check` 只检查、不写文件，已接入 `bun run verify`。
检查同时比较生成内容和 Schema 指纹，因此只修改长度或数值限制也需要重新生成。

生成器是精确锁定的开发依赖，不进入 agent-cli 打包产物。发布版生成器输出的普通
interface 由生成脚本转换为等价 type 别名，遇到未支持的声明形式直接失败。
TypeScript 检查字段结构和判别联合；长度、数值范围等约束仍由 Ajv 在运行时检查。
Ajv 显式注册本地共享 Schema，不下载引用文件。展示流报错按 `kind`、`item.kind` 选择实际
分支，避免将其他分支缺少的字段误报为当前消息错误。业务契约变化时同步更新共享版本和两端校验，不能只更新文档或生成类型。

### 错误码

| 数值码 | 含义 |
| --- | --- |
| -32700 | JSON 解析失败 |
| -32600 | 非法协议封装或空 batch |
| -32601 | 未知方法 |
| -32602 | 业务参数校验失败 |
| -32603 | 协议内部处理错误 |
| -32000 | 业务执行异常 |
| -32001 | 尚未初始化 |
| -32002 | 业务协议版本不匹配 |

原字符串错误码放进 `error.data.code`。Gateway 保留字符串 code 和数值 rpcCode；
message 保留实际异常，脱敏后最多 8 KiB，截断时明确标记。错误不携带原始请求、
凭证、SDK 对象或堆栈。流式联合 Schema 的诊断按 mutation.kind 定位分支，指出
实际字段路径，例如 `turn_updated.display_metrics` 中的具体字段。

`run_turn` 在任务结束后响应，期间继续推送通知；取消和 steering 独立分发。
Gateway 顺序交付通知，但独立匹配响应，慢回调不会堵住取消请求。消费者异常只记录，
不伪装成供应商或子进程失败。终态通知用于展示，run_turn 响应用于调度结算。

超时只结束本地等待，不自动重发任务；迟到和重复响应只记录诊断。子进程退出、
损坏响应、非法通知或无法关联的 null-id 协议错误，会拒绝待处理请求并结束连接。
恢复沿用现有有界退避配置，不重放已发送任务。进程代次隔离旧输出、退出回调与
排队通知，旧进程不能影响新连接。已经开始执行的消费者回调无法撤销，但不会继续
分发该事件的后续回调。

`shutdown` 等待初始化清理、取消工具并停止 runtime，写出 system.status 和响应，
stdout flush 完成后退出。重复 shutdown 等待同一次清理，不提前退出。
会话表、历史和用量仍属于 Bun runtime，通信迁移不修改数据库或 transcript。

## 验证

协议、agent-cli 服务端及 Gateway 子进程测试覆盖请求、通知、batch、
版本握手、并发取消、错误脱敏、乱序响应、断连恢复和 context_source。
展示、IPC 和历史交接沿用相关定向回归。

从仓库根启动浏览器验收 fixture：

```sh
bun apps/dashboard/test/features/sessions/jsonrpc-fixture-server.ts
```

打开 `http://127.0.0.1:5198/test/features/sessions/jsonrpc-fixture.html`。
它使用真实 ProcessAgentRuntime、AgentProtocolServer、调度器、会话控制器与展示组件；
runtime host 和会话存储为内存 fixture。HTTP 仅用于验收页面桥接，不属于生产通信。
不调用模型、不读写生产数据库。退出 fixture 服务会关闭子进程。

该 fixture 验证消息、展示交接和取消；原生 IPC 与窗口行为另用 Electron fixture。问题卡片的真实窗口验收入口见 [结构化提问](../../harness/runtime/tools/ask-user-question.md#验证)。

## 定时任务相关接口

以下接口自桌面协议 v26 引入。`automations.*` 由 Electron 处理，Agent dashboard 入口明确拒绝；`sessions.turn.lookup` 由 Agent 返回某个 session/turn 的事实状态。`sessions.detail` 可用 `message_turn_id` 定位历史窗口，它与前后分页游标互斥。具体调度、MCP 与存储约定见 [定时任务](../automations.md)。
