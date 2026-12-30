# Session Routing

## 目的

Session Router 是平台事件进入调度器前的控制面。它解析稳定 session source，维护 binding 与 response route，处理 `/stop`、`/clear` 和 steering，最后创建字段完整的 `AgentJob`。

## 事实来源

- [`router.ts`](/apps/gateway/src/orchestration/router.ts)：消息路由和控制命令。
- [`session-bindings.ts`](/apps/gateway/src/state/session-bindings.ts)：稳定 source-to-session 映射。
- [`session-state.ts`](/apps/gateway/src/state/session-state.ts)：进程内 steering 状态。
- [`channel.ts`](/apps/gateway/src/channels/feishu/channel.ts) 管理各机器人的连接和回传。
- [owner.ts](/apps/gateway/src/channels/feishu/owner.ts) 负责账号配对和消息准入，[groups.ts](/apps/gateway/src/channels/feishu/groups.ts) 管理团队助手的群授权。

## 飞书入口边界

一台电脑最多同时连接一个个人助手和一个团队助手，也可以只配置其中一个。两者使用不同的飞书应用，各自建立长连接。

| 入口 | 谁可以使用 | 会话范围 |
| --- | --- | --- |
| 个人助手 | 配对的所有者，可私聊或在群里 @ | 私聊和群聊共用个人会话 |
| 团队助手私聊 | 配对的管理员 | 每位管理员独立，换人后不会接续上一位的私聊 |
| 团队助手群聊 | 在授权群内 @ 这个助手的所有用户，包括后来入群的成员 | 每群一段历史，群内所有人和话题共享 |

**只向可信群开放。** 两个助手共用这台电脑的 Agent、工具权限、业务账号和用量归属。会话划分只区分对话历史，无法隔离本机文件、登录状态和工具操作。群回复对全群可见。

**接入机器人**。进入「设置 → 飞书集成」，选择助手，填写 App ID 和 App Secret，点击「保存并连接机器人」。App ID 以 `cli_` 开头，后接 16 位十六进制字符。替换应用时需要填写新密钥。桌面配置 v12 分开保存两个应用 ID，密钥加密保存在 `secrets.bin`。开发环境中的 `FEISHU_APP_SECRET` 仅用于个人助手。

**绑定账号**。等长连接就绪后，在「账号绑定」或「管理员绑定」里点击「生成配对码」。用要绑定的飞书账号私聊对应机器人，发送 6 位配对码，10 分钟内有效。管理员由本机配对确定，群主或飞书应用管理员不会自动获得权限。新配对成功前，旧账号仍可用。Gateway 在 `db/feishu-owner-<App ID>.json` 和 `db/feishu-team-admin-<App ID>.json` 分别保存个人与团队配对记录。

**授权群聊**。先把团队助手加入群，再在桌面「授权群聊」中刷新并打开对应群的开关。群授权默认关闭，独立于管理员配对。桌面用团队机器人身份分页查询 `GET /open-apis/im/v1/chats`，开启前重新核对群 ID，无需读取成员列表。授权记录保存在 `db/feishu-team-groups-<App ID>.json`。列表查询失败时仍能撤销原有授权。Gateway 在任务派发前和回复投递时复核团队权限。关闭授权不终止已经开始执行的本机操作。

**撤销授权和换绑**。每次派发和投递前，个人助手核对当前所有者，团队私聊核对当前管理员，团队群聊核对群 ID。失去授权的排队任务按取消处理，不计为运行故障。撤销群授权或换绑账号时，Gateway 在本地结束受影响的卡片流，不再向旧目标发送后续内容。已经发出的请求无法撤回。重新授权后，同一群的新回复无需等待旧卡片结束。

**移除和重新添加**。移除会断开连接并删除该助手的凭据，保留绑定、群授权和历史记录。相同角色重新添加同一 App ID 会恢复这些记录。个人助手重新绑定所有者后沿用原会话。

**从单机器人升级**。Gateway 只把旧 `db/feishu-owner.json` 和 `agent:main:feishu:personal` 绑定迁给文件里登记的 App ID，沿用原 session id。无法确认归属时，其他机器人不会接手这段历史。

**群聊识别**。每个机器人启动时通过 `GET /open-apis/bot/v3/info` 查询自己的 open_id，用于判断群里的 @。如果查询失败，私聊照常可用。之后收到群消息时会补查，并发消息共用一次查询。仍查不到时丢弃该条群消息并记录 `group_bot_identity_missing`，下次再试。单个机器人启动失败不影响其他机器人。排除原因后可在设置中选中它并点击「重新连接」。

Feishu adapter 在进入 Router 前按顺序检查：

1. 事件声明的 App ID 与接收它的机器人一致。缺失时使用这条连接的 App ID。
2. 不是重复或超过 5 分钟的旧消息。
3. 群聊消息明确 @ 当前 Bot；私聊无需 @。
4. 发送人 open_id 存在。
5. 个人助手核对所有者。团队助手只接受用户消息，群聊核对群授权，私聊核对管理员。配对码只在私聊内验证，配对成功的消息不会进入模型。

这些检查都在转换消息内容之前完成，被拒绝的消息不会下载附件，也不会去查引用消息。被拒绝的消息不会创建 session、response route 或 pending job；需要回复的拒绝直接回复原消息。

## Session source 与 binding

`SessionSource` 随 job 传给 Agent。Gateway 根据接收消息的应用与角色构造会话键。

- 个人助手用 `agent:main:feishu:personal:<App ID>`。
- 团队群用 `agent:main:feishu:team:<App ID>:group:<chat_id>`。
- 管理员私聊用 `agent:main:feishu:team:<App ID>:admin:<open_id>`。

Router 在消息开头标记来源，例如 `[来自飞书私聊]`。团队群聊优先显示授权记录里的群名和飞书返回的发送人姓名，例如 `[来自飞书群聊「运营部」 发送人=林小雨：群成员都能看到回复，不要透露私聊或其他聊天中的内容]`。群名缺失时显示 `chat_id`。个人助手的群消息仍显示 `chat_id`。附件消息的首个文本块也带有相同标记。

群改名后，在设置中刷新「授权群聊」即可同步已授权群的名称。收消息时无需额外查询群名。同名群仍按群 ID 区分，改名不影响授权和历史会话。

只有通过准入的团队群消息才查询姓名。Gateway 以当前机器人身份读取原消息，使用 `with_sender_name=true`，核对消息 ID、群 ID 和发送人 open_id 后才采用 `sender_name`。每个机器人按群和发送人短期缓存结果，查不到姓名、请求失败或超过 1.5 秒时，沿用原有群内代号。姓名和代号只用于展示，权限和会话路由仍按原始 ID 判断。

`SessionBindingStore` 使用原子 UTF-8 JSON 保存 session key 到 session id 的映射，每条只有 key、session id 和创建/更新时间；消息来自哪个聊天不记在这里，跟着每条消息走。旧版本写入的 `origin`、`platform`、`chat_type` 字段读取时忽略，下次保存时去掉：

- 已有 binding 且 SQLite session 存在时复用并用最新 source ensure。
- binding 存在但 session 丢失时创建新的 session，避免悬空引用。
- `/clear` 在无 active work 时旋转到新 session。
- 无效根结构或重复/残缺 entry 不会被默默接受。

Desktop 将 binding 文件设为实际数据目录下的 `db/sessions.json`，与 Gateway 数据库同目录；数据根位置见 [程序与用户数据](../data-location.md)。独立装配可显式传入 `bindingsPath`，其次使用 `AGENT_SESSION_BINDINGS_PATH`；其余回退规则见 [Gateway composition](../../../apps/gateway/src/orchestration/composition.ts)。

## Response route

每条可回复入站事件都会保存独立 `response_route_id`。route 包含 platform、source message、conversation、thread、sender 和平台 delivery handle 等信息，使 Runtime 只需要携带 route id。

飞书 route 在 `extra_data.bot_app_id` 记录接收消息的应用，团队助手额外写入 `feishu_role`。回传只使用对应的机器人，缺少标识、角色不符或应用已移除时报告投递失败。

Router 在 enqueue 前 upsert route；CardKit 创建后可 patch `platform_message_id` 或其它 delivery metadata。Emitter 必须重新读取 route，不能依赖过期内存对象。route delivery 失败只影响该次发送，不回滚已经完成的 turn 或其它 route。

## 普通消息路由

完成平台身份和 source 校验后，Router：

1. ensure session。
2. 保存 response route。
3. 把文本、附件 blocks、source 和 raw metadata 组装成 `AgentJob`。
4. 交给 `SessionScheduler.enqueue()`。

用户消息不直接调用 Runtime。即使当前没有并发压力，也必须经过 scheduler，以保持 stop 和 steering 语义一致。

## 控制命令

团队群内的普通消息依次排队，禁止自动插话和 `/steer`。只有配对管理员在授权群内 @ 助手，才能用 `/stop`、`/clear` 操作该群的会话。管理员私聊里的命令只影响私聊。

### `/stop`

停止命令清除该 session 的 pending queue，以 `user_stop` 原因取消 active run。停止说明由 Runtime 独立写入历史，不拼到下一条用户消息，详见 [取消与失败](../../harness/runtime/turn_execution.md#cancel-与失败)。

### `/clear`

存在 active 或 queued work 时拒绝 clear，避免把进行中的结果写入错误 session。空闲时创建新 session binding，并保留旧 transcript 作为历史记录。

### Steering

个人助手和团队管理员私聊的 `/steer` 是 session 级开关。启用后，纯文本插话在当前回复和本批工具调用结束后生效。飞书附件仍作为普通 job 排队。正在执行的回复只在它自己的聊天里作答，所以来自另一个聊天的消息总是排队，不会插进去。若 run 已进入 closing 或不存在，消息回退到队首，不能丢失。

## Skill 与 connector 权限

云端设备权限下发的 allowed skill types 和本地 connector enabled state 共同影响：

- Runtime system prompt 中可见 skill。
- 可随 Skill 激活的工具。
- Dashboard skill catalog 与 connector 控件。

正在运行的 turn 使用启动时固定的工具 exposure snapshot。

Electron 从设备权限读取 `skill_type_catalog`，将完整目录保存在权限快照中。Dashboard 通过 Electron 读取服务器提供的类型名称，无目录时显示原始代码。Gateway 只将授权类型和目录里的 ID 传给 `agent-cli`。已登记类型需要对应授权，未登记类型按 `default` 判断。缺少目录时严格匹配原始类型，`*` 授权允许全部类型。运行外部命令时，`exec` 通过 `LXE_AGENT_SESSION_ID` 传入当前会话标识。

## 失败语义

Adapter 对单条坏消息记录稳定拒绝原因，不终止 ingress。停止说明或 feedback 写入失败不撤销已经执行的取消，实际错误仍需记录。任何异常都必须保留 session 串行不变量，不能绕过 scheduler 直接重试 turn。
