# Agent 统计上传

服务器按已验证的账号或设备记录用量。每批回合含 `protocol_version`、`gateway_id`、`hostname` 和 `turns`。带有官方 Skill 中文名或团队版本时还会发送 `client_version`。客户端不再发送 `machine_id`，这个 ID 只用于桌面身份和激活。

Electron 将 Gateway 本次启动的 `boot_id` 通过 `LXE_GATEWAY_ID` 传给 agentcli，作为上传批次的 `gateway_id`。独立运行时缺省生成随机 ID。这个字段用于标记上传实例。飞书机器人的 App ID 仍可作为回合来源信息记录。

本地按 `LXE_USAGE_OWNER` 区分设备和各登录账号，按上传身份和用量类型分别保存进度，服务器地址只决定请求发往哪里。身份去掉首尾空白后完整保留，空值按 `device` 处理。账号尚未确认时标为 `unattributed`，暂停上传。服务端通过请求认证确认统计归属，切换机器人不会改变归属。

## 启用与数据范围

安装版、预览版和开发版都自动上传，都使用 agentcli 的定时上传服务。只要有公司服务器地址，Electron 就把 `LXE_DATA_SERVER_ENABLED` 设为 `1`：导入过接入包的目录用接入包里的地址，其他目录用公司默认地址 `http://10.88.0.1:8000`。只有切换绑定期间地址为空，上传暂停。没连 WireGuard 时上传失败，回合留在本地，按退避间隔重试。见 [桌面云端接入](../../desktop/cloud-access.md)。

agentcli 从自己的数据库读取当前身份的回合，使用原生 HTTP 请求并带上 `X-LXE-Client: cli`。设备通过 WireGuard 接入，账号通过桌面本机代理接入。上传不跟随重定向。

新回合上传回合和模型用量，明细为 `tool` 和 `skill_use`。每个回合中，每个用过的 Skill 上传一项，字段为 `kind`、`name`、`module` 和 `calls`（固定为 1）。显式或隐式来源只保存在本地。工具项还上传 `errors` 和 `duration_ms`。升级前记录、还没上传的回合没有 `skill_use`，这些回合照旧上传读取和命令调用记录；服务端按同一口径每回合每个 Skill 计一次，所以升级不会丢数据，也不会重复计数。lxeskillCLI 从自己的数据库单独上传业务命令调用。Skill 目录的使用判定见 [Skill 使用与本地调用统计](../skill/README.md#skill-使用与本地调用统计)。

## 聊天和生图的密钥来源

个人与公司密钥产生的用量都会同步。每个聊天回合按选中模型的实际凭据写入 `credential_source`，每次生图按图像服务返回的来源单独记录。个人为 `personal`，公司为 `company`，旧回合或无法确认的来源为 `unknown`。可以在活动页的 Token 消耗和图像生成中分别筛选。统计来源不决定数据归属，也不用于结算。

回合发往 `POST /api/v1/agent-data/turn-usage/batches`。媒体用量发往 `POST /api/v1/agent-data/media-usage/batches`，包含 `protocol_version: 1` 与 `events`，目前仅支持 `kind: image`。每条只上传序号、稳定事件标识、时间、供应商、模型、密钥来源、输入和生成张数、耗时、状态和供应商报告的用量。事件标识是对回合 ID 与工具调用 ID 组成的 JSON 数组计算的 SHA-256 摘要。不发送原始工具调用 ID、会话 ID、密钥、提示词、路径或图片。

图像首次同步范围与回合一样为最近一年。已有图像记录按原回合和会话匹配上传身份，已有的回合确认进度不会跳过这些图像。无法确认归属的旧图像保留在本地。新记录在调用返回时即可同步，回合中断不影响已记录的图像。每批最多 200 条且不超过 1 MiB，重试按事件标识去重。

先部署支持两类用量的服务端及数据库迁移，再升级客户端。旧服务若拒收新增字段，相应批次保留待传，升级后自动补传。不会删掉已知来源来换取确认。

## 共享技能的安装与用量

LXE 用户技能目录里带有效 `metadata.team-skills-id` 和 `metadata.team-skills-version` 的技能参与统计。安装清单包含已停用但仍在目录中的技能，不含仓库预置、外部共享目录和没有有效标记的个人技能。统计仅反映本机声明的版本，不能证明文件内容没有被修改。

通过 `PUT /api/v1/agent-data/team-skill-inventory` 单独发送 `team_skill_inventory`。每个本地 Agent 数据库保存一个随机 `installation_id` 和递增 `revision`，切换登录账号、WireGuard 设备通道或重启时沿用。清单只发技能 ID 和版本，不发路径、文件、授权名单或会话内容。启动和目录变化后合并 2 秒内的变更，每小时重新核对。卸载最后一个技能也发送空清单。目录未初始化、遍历失败、同 ID 对应多个版本或超过 2,000 项时不发送部分清单。停用上传或身份未确认时暂停。

使用统计在回合取得技能快照时确定版本。显式选择和隐式使用共用 `skill_use`，保存 `team_skill_id` 和 `team_skill_version`，离线补传不按当前版本改写。没有标记的旧记录保持原样。先升级服务器，旧服务拒收安装清单不影响回合上传。

## Skill 展示名

组装请求时，以英文 `name` 在 [Skill 目录](../../../packages/agent/runtime/src/tooling/skills.ts) 的内存快照中查找预置 Skill，将 `SKILL.md` 中的 `metadata.name_zh` 写入明细的 `name_zh`。按 [desktop-release.json](../../../config/desktop-release.json) 取三段版本号。只处理 `skill_use`、`skill_activation` 和 `skill_execution`。同名工具、未知 Skill、个人和共享目录的 Skill 都不会附带中文名。SQLite 中的原始记录保持不变。

服务器按每个英文标识比较三段数字版本。更高版本会更新名称和版本号，同版本采用最后写入的有效名称，同版本同名跳过更新。较低版本的用量照常入库，不能覆盖名称。名称和版本号来自客户端的明文配置，可以修改。版本号只用于排序，不能证明安装包来源。上报的名称只参与展示，不参与统计分组、筛选和权限判断。

先升级服务端。旧服务器若以 HTTP 422 明确指出只多出了客户端版本、名称或团队版本字段，Agent 去掉这些可选字段重试一次。单条回合若仅因可选字段超出 1 MiB，也只发送原始数据。两种情况都需要收到有效 ACK 才推进进度。

## 调度、确认与失败恢复

启动 30 秒后首次检查，之后每 10 分钟检查一次。回合和媒体各自上传、确认和重试，单个请求超时 30 秒。每批最多 200 条、请求体最多 1 MiB。每条通道一轮最多尝试 10 批，有积压则 1 分钟后继续。退出时跳过积压等待，两条通道共用最多 2 秒尝试补传。失败或限流后的退避期仍然有效。

每个身份的每类用量仅在首次建立进度时选择最近 365 天的记录。已进入队列的记录即使超过一年也会继续上传。升级时按身份和用量类型取各旧地址已确认序号的最大值。换地址、重连或重新激活都会沿用进度。迁移服务器需迁移数据库，切换前应停写或同步最后的增量，客户端不会重传已确认的历史数据。

修正回合时，客户端先去掉 `turn_id` 两端的空白，确认会话和上传身份都与原记录一致，按差额修正会话计数，再以相同 `turn_id` 和更大的序号重新排队。服务端以最新序号更新原记录，迟到的旧版本不会覆盖新版本。

服务端确认（ACK）的 `accepted_count` 和 `accepted_through_sequence` 必须与批次数量和末尾序号一致。超出 1 MiB、格式错误或字段不匹配的确认均不推进进度。HTTP 413 时将批量条数减半，本轮后续批次沿用降低后的上限，下轮恢复默认值。为定位 422 异常行而临时缩小的批次不会改变这个上限。单条超过客户端上限、解析出无效计数，或服务端明确指出某行取值越界且单独重试仍拒收时，客户端在同一事务中登记 `usage_sync_rejections` 并推进处理进度。保留原始记录和脱敏诊断，隔离的行不计入上传成功数。

网络故障和临时错误按 30、60、120、240 秒退避，最多 5 分钟。HTTP 429 优先遵守有效的 `Retry-After`，超过 24 小时则按 24 小时等待并记录警告。遇到 401、403、404、405 或不能归因到单行的 422，保留记录并在 10 分钟后再试。认证失败和接口不兼容不会触发行隔离。

## 维护与验证

统计采集和导出见 [statistics](../../../packages/agent/runtime/src/statistics/) 和 [usage-store.ts](../../../packages/agent/runtime/src/state/usage-store.ts)。历史实例归属修复见遥测服务器仓库的 `docs/native-statistics-upload.md`。

调度、组包和传输见 [usage-sync](../../../packages/agent/runtime/src/operations/usage-sync/)，进度迁移见 [usage-progress.ts](../../../packages/agent/runtime/src/state/usage-progress.ts)，安装清单见 [team-skill-inventory-sync.ts](../../../packages/agent/runtime/src/operations/team-skill-inventory-sync.ts)。定向验证入口为 [上传服务测试](../../../packages/agent/runtime/test/operations/usage-sync.test.ts)。

历史结果见 [2026-09-21 迁移验收](../../acceptance/native-statistics-acceptance-2026-09-21.md)和 [2026-09-22 恢复行为验收](../../acceptance/cloud-migrations-20260922.md#统计上传失败恢复)。
