# Agent 统计上传

服务器按已验证的账号或设备记录用量。每批回合含 `protocol_version`、`gateway_id`、`hostname` 和 `turns`。带有官方 Skill 中文名或团队版本时还会发送 `client_version`。客户端不再发送 `machine_id`，这个 ID 只用于桌面身份和激活。

Electron 将 Gateway 本次启动的 `boot_id` 通过 `LXE_GATEWAY_ID` 传给 agentcli，作为上传批次的 `gateway_id`。独立运行时缺省生成随机 ID。这个字段用于标记上传实例。飞书机器人的 App ID 仍可作为回合来源信息记录。

本地按 `LXE_USAGE_OWNER` 区分设备和各登录账号，按身份和服务器地址分别保存上传进度。账号尚未确认时标为 `unattributed`，暂停上传。服务端通过请求认证确认统计归属，切换机器人不会改变归属。

## 启用与数据范围

安装版、预览版和开发版都自动上传，都使用 agentcli 的定时上传服务。只要有公司服务器地址，Electron 就把 `LXE_DATA_SERVER_ENABLED` 设为 `1`：导入过接入包的目录用接入包里的地址，其他目录用公司默认地址 `http://10.88.0.1:8000`。只有切换绑定期间地址为空，上传暂停。没连 WireGuard 时上传失败，回合留在本地，按退避间隔重试。见 [桌面云端接入](../../desktop/cloud-access.md)。

agentcli 从自己的数据库读取当前身份的回合，使用原生 HTTP 请求并带上 `X-LXE-Client: cli`。设备通过 WireGuard 接入，账号通过桌面本机代理接入。上传不跟随重定向。

新回合上传回合和模型用量，明细为 `tool` 和 `skill_use`。每个回合中，每个用过的 Skill 上传一项，字段为 `kind`、`name`、`module` 和 `calls`（固定为 1）。显式或隐式来源只保存在本地。工具项还上传 `errors` 和 `duration_ms`。升级前记录、还没上传的回合没有 `skill_use`，这些回合照旧上传读取和命令调用记录；服务端按同一口径每回合每个 Skill 计一次，所以升级不会丢数据，也不会重复计数。lxeskillCLI 从自己的数据库单独上传业务命令调用。Skill 目录的使用判定见 [Skill 使用与本地调用统计](../skill/README.md#skill-使用与本地调用统计)。

## 聊天和生图的密钥来源

个人与公司密钥产生的用量都会同步。每个聊天回合按选中模型的实际凭据写入 `credential_source`，每次生图按图像服务返回的来源单独记录。个人为 `personal`，公司为 `company`，旧回合或无法确认的来源为 `unknown`。可以在活动页的 Token 消耗和图像生成中分别筛选。统计来源不决定数据归属，也不用于结算。

图像和回合共用 `POST /api/v1/agent-data/turn-usage/batches`，分别发送和确认。图像批次包含 `protocol_version: 1` 与 `images`。每条只上传序号、稳定事件标识、时间、供应商、模型、密钥来源、输入和生成张数、耗时、状态和供应商报告的用量。事件标识是对回合 ID 与工具调用 ID 组成的 JSON 数组计算的 SHA-256 摘要。不发送原始工具调用 ID、会话 ID、密钥、提示词、路径或图片。

图像首次同步范围与回合一样为最近一年。已有图像记录按原回合和会话匹配上传身份，已有的回合确认进度不会跳过这些图像。无法确认归属的旧图像保留在本地。新记录在调用返回时即可同步，回合中断不影响已记录的图像。每批最多 200 条且不超过 1 MiB，重试按事件标识去重。

先部署支持两类用量的服务端及数据库迁移，再升级客户端。旧服务若拒收新增字段，相应批次保留待传，升级后自动补传。不会删掉已知来源来换取确认。

## 共享技能的安装与用量

LXE 用户技能目录里带有效 `metadata.team-skills-id` 和 `metadata.team-skills-version` 的技能参与统计。安装清单包含已停用但仍在目录中的技能，不含仓库预置、外部共享目录和没有有效标记的个人技能。统计仅反映本机声明的版本，不能证明文件内容没有被修改。

在同一用量接口单独发送 `team_skill_inventory`。每个本地 Agent 数据库保存一个随机 `installation_id` 和递增 `revision`，切换登录账号、WireGuard 设备通道或重启时沿用。清单只发技能 ID 和版本，不发路径、文件、授权名单或会话内容。启动和目录变化后合并短时间内的变更，每小时重新核对。卸载最后一个技能也发送空清单。目录未初始化、遍历失败、同 ID 对应多个版本或超过 2,000 项时不发送部分清单。停用上传或身份未确认时暂停。

使用统计在回合取得技能快照时确定版本。显式选择和隐式使用共用 `skill_use`，保存 `team_skill_id` 和 `team_skill_version`，离线补传不按当前版本改写。没有标记的旧记录保持原样。先升级服务器，旧服务拒收安装清单不影响回合上传。

## Skill 展示名

组装请求时，以英文 `name` 在 [Skill 目录](../../../packages/agent/runtime/src/tooling/skills.ts) 的内存快照中查找预置 Skill，将 `SKILL.md` 中的 `metadata.name_zh` 写入明细的 `name_zh`。按 [desktop-release.json](../../../config/desktop-release.json) 取三段版本号。只处理 `skill_use`、`skill_activation` 和 `skill_execution`。同名工具、未知 Skill、个人和共享目录的 Skill 都不会附带中文名。SQLite 中的原始记录保持不变。

服务器按每个英文标识比较三段数字版本。更高版本会更新名称和版本号，同版本采用最后写入的有效名称，同版本同名跳过更新。较低版本的用量照常入库，不能覆盖名称。名称和版本号来自客户端的明文配置，可以修改。版本号只用于排序，不能证明安装包来源。上报的名称只参与展示，不参与统计分组、筛选和权限判断。

先升级服务端。旧服务器若以 HTTP 422 明确指出只多出了客户端版本、名称或团队版本字段，Agent 去掉这些可选字段重试一次。单条回合若仅因可选字段超出 1 MiB，也只发送原始数据。两种情况都需要收到有效 ACK 才推进进度。

## 调度、确认与失败恢复

启用后首次延迟五分钟，之后每小时执行；积压批次另行调度，同一轮上传合并执行。关闭运行时时清理定时器、取消在途请求，并等待正在结束的任务。

本地按服务器地址保存已确认的序号。换到新地址会重发最近一年内的历史回合，切回用过的地址会从原进度继续。已经进入待传范围的回合即使超过一年也会继续上传。服务器按 `turn_id` 全局去重。重新导入接入包、重连 WireGuard 或重新激活桌面都会保留本地回合和各地址的进度。

只有收到完整的确认响应（ACK），且 `accepted_count` 和 `accepted_through_sequence` 与本批数量和末尾序号一致时，客户端才推进进度。ACK 超过 1 MiB 或格式无效都会报错。批量上限见 [上传服务](../../../packages/agent/runtime/src/operations/turn-usage-sync.ts)。

部署时先升级服务器。仍要求 `machine_id` 的旧服务器会返回 HTTP 422。与 401、403、409、网络故障或无效 ACK 一样，客户端保留回合、原进度和实际诊断。首次失败后等 30 秒再试，之后依次等 60、120、240 秒，最多 5 分钟。下次成功确认后恢复正常调度。

## 维护与验证

统计采集和导出见 [statistics](../../../packages/agent/runtime/src/statistics/) 和 [usage-store.ts](../../../packages/agent/runtime/src/state/usage-store.ts)。历史实例归属修复见遥测服务器仓库的 `docs/native-statistics-upload.md`。

实现见 [turn-usage-sync.ts](../../../packages/agent/runtime/src/operations/turn-usage-sync.ts)和 [cloud-http.ts](../../../packages/agent/runtime/src/tooling/cloud-http.ts)；定向验证入口为 [上传服务测试](../../../packages/agent/runtime/test/operations/turn-usage-sync.test.ts)。

历史结果见 [2026-09-21 迁移验收](../../acceptance/native-statistics-acceptance-2026-09-21.md)和 [2026-09-22 恢复行为验收](../../acceptance/cloud-migrations-20260922.md#统计上传失败恢复)。
