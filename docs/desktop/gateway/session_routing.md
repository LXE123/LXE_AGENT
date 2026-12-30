# Session Routing

## 目的

Session Router 是平台事件进入调度器前的控制面。它解析稳定 session source，维护 binding 与 response route，处理 `/stop`、`/clear` 和 steering，最后创建字段完整的 `AgentJob`。

## 事实来源

- [`router.ts`](/apps/gateway/src/orchestration/router.ts)：消息路由和控制命令。
- [`session-bindings.ts`](/apps/gateway/src/state/session-bindings.ts)：稳定 source-to-session 映射。
- [`session-state.ts`](/apps/gateway/src/state/session-state.ts)：进程内 steering 状态。
- [`channel.ts`](/apps/gateway/src/channels/feishu/channel.ts) 管理各机器人的连接和回传。
- [`owner.ts`](/apps/gateway/src/channels/feishu/owner.ts)：飞书所有者配对与准入。

## 飞书入口边界

一台电脑可以同时连接多个飞书机器人。每个机器人都是个人助手，只响应自己绑定的一个飞书账号。不同机器人各有一段对话历史。同一机器人的私聊和群内 @ 共用上下文。所有机器人仍共用这台电脑的 Agent、工具权限和用量归属，绑定时要确保使用者可以操作这台电脑。

**添加机器人**。进入「设置 → 飞书集成」，填写 App ID 和 App Secret，点击「保存并连接机器人」。App ID 以 `cli_` 开头，后接 16 位十六进制字符。再接入一个应用时，点「添加机器人」。直接修改所选机器人的 App ID 会替换它，需要填写新密钥。

桌面配置从 v12 起保存应用列表，密钥单独加密保存在 `secrets.bin`。源码开发时首个应用可以使用环境变量 `FEISHU_APP_SECRET`。新增机器人必须提供自己的密钥。移除首个应用后，剩余应用不会继承它的环境变量密钥。

**绑定账号**。选中机器人，等长连接就绪后，在「账号绑定」里点击「生成配对码」。用你的飞书账号私聊这个机器人，发送 6 位配对码，10 分钟内有效。Gateway 把发送人的 open_id 和应用 ID 存在 `db/feishu-owner-<App ID>.json`。每个机器人单独生成和验证配对码。重新绑定期间，旧账号在新码被使用前照常可用。

**移除和重新添加**。移除会断开连接并删除该机器人的凭据，保留绑定和历史记录。重新添加相同 App ID 会恢复它们。重新绑定同一机器人的所有者也会沿用原会话。

**从单机器人升级**。Gateway 只把旧 `db/feishu-owner.json` 和 `agent:main:feishu:personal` 绑定迁给文件里登记的 App ID，沿用原 session id。无法确认归属时，其他机器人不会接手这段历史。

**群聊识别**。每个机器人启动时通过 `GET /open-apis/bot/v3/info` 查询自己的 open_id，用于判断群里的 @。如果查询失败，私聊照常可用。之后收到群消息时会补查，并发消息共用一次查询。仍查不到时丢弃该条群消息并记录 `group_bot_identity_missing`，下次再试。单个机器人启动失败不影响其他机器人。排除原因后可在设置中选中它并点击「重新连接」。

Feishu adapter 在进入 Router 前按顺序检查：

1. 事件声明的 App ID 与接收它的机器人一致。缺失时使用这条连接的 App ID。
2. 不是重复或超过 5 分钟的旧消息。
3. 群聊消息明确 @ 当前 Bot；私聊无需 @。
4. 发送人 open_id 存在。
5. 所有者准入：配对码消息完成绑定；还没有所有者时拒绝并提示去设置里绑定；发送人不是所有者时拒绝并回复「这是个人助手」。

这些检查都在转换消息内容之前完成，被拒绝的消息不会下载附件，也不会去查引用消息。被拒绝的消息不会创建 session、response route 或 pending job；需要回复的拒绝直接回复原消息。

## Session source 与 binding

`SessionSource` 只保留平台、chat id、chat type、发送人、消息 id 和 bot 信息（`extra`），随 job 传给 Agent。飞书用 `extra.bot_app_id` 构造 `agent:main:feishu:personal:<App ID>`。不同机器人的排队、插话、`/stop` 和 `/clear` 互相独立。回复仍按每条消息自己的 response route 回到它来的那个聊天。

因为同一机器人的所有聊天共用一个 session，Router 在每条消息开头标明来源，例如 `[来自飞书私聊]`，或 `[来自飞书群聊 chat_id=…：群成员都能看到回复，不要透露私聊或其他聊天中的内容]`。附件消息的第一个文本块也带上同样的标记。

`SessionBindingStore` 使用原子 UTF-8 JSON 保存 session key 到 session id 的映射，每条只有 key、session id 和创建/更新时间；消息来自哪个聊天不记在这里，跟着每条消息走。旧版本写入的 `origin`、`platform`、`chat_type` 字段读取时忽略，下次保存时去掉：

- 已有 binding 且 SQLite session 存在时复用并用最新 source ensure。
- binding 存在但 session 丢失时创建新的 session，避免悬空引用。
- `/clear` 在无 active work 时旋转到新 session。
- 无效根结构或重复/残缺 entry 不会被默默接受。

Desktop 将 binding 文件设为实际数据目录下的 `db/sessions.json`，与 Gateway 数据库同目录；数据根位置见 [程序与用户数据](../data-location.md)。独立装配可显式传入 `bindingsPath`，其次使用 `AGENT_SESSION_BINDINGS_PATH`；其余回退规则见 [Gateway composition](../../../apps/gateway/src/orchestration/composition.ts)。

## Response route

每条可回复入站事件都会保存独立 `response_route_id`。route 包含 platform、source message、conversation、thread、sender 和平台 delivery handle 等信息，使 Runtime 只需要携带 route id。

飞书 route 在 `extra_data.bot_app_id` 记录接收消息的应用。回传只使用对应的机器人，缺少标识或该应用已移除时报告投递失败。

Router 在 enqueue 前 upsert route；CardKit 创建后可 patch `platform_message_id` 或其它 delivery metadata。Emitter 必须重新读取 route，不能依赖过期内存对象。route delivery 失败只影响该次发送，不回滚已经完成的 turn 或其它 route。

## 普通消息路由

完成平台身份和 source 校验后，Router：

1. ensure session。
2. 保存 response route。
3. 把文本、附件 blocks、source 和 raw metadata 组装成 `AgentJob`。
4. 交给 `SessionScheduler.enqueue()`。

用户消息不直接调用 Runtime。即使当前没有并发压力，也必须经过 scheduler，以保持 stop 和 steering 语义一致。

## 控制命令

### `/stop`

停止命令清除该 session 的 pending queue，以 `user_stop` 原因取消 active run。停止说明由 Runtime 独立写入历史，不拼到下一条用户消息，详见 [取消与失败](../../harness/runtime/turn_execution.md#cancel-与失败)。

### `/clear`

存在 active 或 queued work 时拒绝 clear，避免把进行中的结果写入错误 session。空闲时创建新 session binding，并保留旧 transcript 作为历史记录。

### Steering

飞书的 `/steer` 是 session 级开关。启用后，纯文本插话在当前回复和本批工具调用结束后生效。飞书附件仍作为普通 job 排队。正在执行的回复只在它自己的聊天里作答，所以来自另一个聊天的消息总是排队，不会插进去。若 run 已进入 closing 或不存在，消息回退到队首，不能丢失。

## Skill 与 connector 权限

云端设备权限下发的 allowed skill types 和本地 connector enabled state 共同影响：

- Runtime system prompt 中可见 skill。
- 可随 Skill 激活的工具。
- Dashboard skill catalog 与 connector 控件。

正在运行的 turn 使用启动时固定的工具 exposure snapshot。

Electron 从设备权限读取 `skill_type_catalog`，将完整目录保存在权限快照中。Dashboard 通过 Electron 读取服务器提供的类型名称，无目录时显示原始代码。Gateway 只将授权类型和目录里的 ID 传给 `agent-cli`。已登记类型需要对应授权，未登记类型按 `default` 判断。缺少目录时严格匹配原始类型，`*` 授权允许全部类型。运行外部命令时，`exec` 通过 `LXE_AGENT_SESSION_ID` 传入当前会话标识。

## 失败语义

Adapter 对单条坏消息记录稳定拒绝原因，不终止 ingress。停止说明或 feedback 写入失败不撤销已经执行的取消，实际错误仍需记录。任何异常都必须保留 session 串行不变量，不能绕过 scheduler 直接重试 turn。
