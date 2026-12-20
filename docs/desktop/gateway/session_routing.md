# Session Routing

## 目的

Session Router 是平台事件进入调度器前的控制面。它解析稳定 session source，维护 binding 与 response route，处理 `/stop`、`/clear` 和 steering，最后创建字段完整的 `AgentJob`。

## 事实来源

- [`router.ts`](/apps/gateway/src/orchestration/router.ts)：消息路由和控制命令。
- [`session-bindings.ts`](/apps/gateway/src/state/session-bindings.ts)：稳定 source-to-session 映射。
- [`session-state.ts`](/apps/gateway/src/state/session-state.ts)：进程内 steering 状态。
- [`owner.ts`](/apps/gateway/src/channels/feishu/owner.ts)：飞书所有者配对与准入。

## 飞书入口边界

飞书渠道是这台电脑上 Agent 的个人远程入口：只响应一个所有者，在哪个聊天里找它都是同一个助手。

在「设置 → 飞书集成」填写机器人的 App ID 和 App Secret，点击「保存并连接机器人」。App ID 以 `cli_` 开头，后接 16 位十六进制字符。更换 App ID 时必须填写新密钥。源码开发时可从环境变量 `FEISHU_APP_SECRET` 读取初始密钥，桌面保存的密钥优先。主动清除配置后必须重新输入密钥。

保存凭据、连上飞书和绑定账号是三个步骤。飞书长连接就绪后才能生成配对码。如果 SDK 停止重试，设置页会显示错误。排除原因后，点击「重新连接」即可重试飞书长连接，正在运行的 Agent 任务不受影响。

**所有者怎么确定。** 在「设置 → 飞书集成 → 账号绑定」中点击「生成配对码」。配对码为 6 位数字，10 分钟内有效。所有者在飞书里**私聊**机器人发送这个码，Gateway 就把这条消息的发送人 open_id 记为所有者，保存在 `db/feishu-owner.json`（和 `sessions.json` 同目录）。能拿到配对码的人，就是同时能操作这台电脑和这个飞书账号的人。open_id 只在一个飞书应用内有效，所以记录里同时保存 App ID，换了应用就需要重新配对。重新配对期间，原所有者在新码被使用前照常可用。更换机器人或重新绑定账号时，共用的个人会话会保留。

**Bot 自己是谁。** 群消息的 @ 列表只写 open_id，不标明哪个是 Bot 自己，所以渠道启动时先调飞书的 `GET /open-apis/bot/v3/info` 查到 Bot 自己的 open_id。查询失败不影响启动，私聊照常可用；之后来群消息时如果还不知道，就当场再查一次，查到后记住不再查。同时到达的群消息共用一次查询；仍查不到时这条群消息丢弃（`group_bot_identity_missing`，记 warn 日志），下一条群消息再试。查询失败不能当成启动失败：渠道启动失败会让整个 Gateway 启动失败，桌面对话也会跟着不可用。

Feishu adapter 在进入 Router 前按顺序检查：

1. 事件声明的 App ID 与当前 `FEISHU_APP_ID` 一致；缺失时使用当前配置。
2. 不是重复或超过 5 分钟的旧消息。
3. 群聊消息明确 @ 当前 Bot；私聊无需 @。
4. 发送人 open_id 存在。
5. 所有者准入：配对码消息完成绑定；还没有所有者时拒绝并提示去设置里绑定；发送人不是所有者时拒绝并回复「这是个人助手」。

这些检查都在转换消息内容之前完成，被拒绝的消息不会下载附件，也不会去查引用消息。被拒绝的消息不会创建 session、response route 或 pending job；需要回复的拒绝直接回复原消息。

## Session source 与 binding

`SessionSource` 只保留平台、chat id、chat type、发送人、消息 id 和 bot 信息（`extra`），随 job 传给 Agent。session key 只由平台决定（`agent:main:feishu:personal`）：私聊、群聊和话题里的消息都进入同一个 session。回复仍按每条消息自己的 response route 回到它来的那个聊天。

因为所有聊天共用一个 session，Router 在每条消息开头标明来源，例如 `[来自飞书私聊]`，或 `[来自飞书群聊 chat_id=…：群成员都能看到回复，不要透露私聊或其他聊天中的内容]`。附件消息的第一个文本块也带上同样的标记。

`SessionBindingStore` 使用原子 UTF-8 JSON 保存 session key 到 session id 的映射，每条只有 key、session id 和创建/更新时间；消息来自哪个聊天不记在这里，跟着每条消息走。旧版本写入的 `origin`、`platform`、`chat_type` 字段读取时忽略，下次保存时去掉：

- 已有 binding 且 SQLite session 存在时复用并用最新 source ensure。
- binding 存在但 session 丢失时创建新的 session，避免悬空引用。
- `/clear` 在无 active work 时旋转到新 session。
- 无效根结构或重复/残缺 entry 不会被默默接受。

Desktop 将 binding 文件设为实际数据目录下的 `db/sessions.json`，与 Gateway 数据库同目录；数据根位置见 [程序与用户数据](../data-location.md)。独立装配可显式传入 `bindingsPath`，其次使用 `AGENT_SESSION_BINDINGS_PATH`；其余回退规则见 [Gateway composition](../../../apps/gateway/src/orchestration/composition.ts)。

## Response route

每条可回复入站事件都会保存独立 `response_route_id`。route 包含 platform、source message、conversation、thread、sender 和平台 delivery handle 等信息，使 Runtime 只需要携带 route id。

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
