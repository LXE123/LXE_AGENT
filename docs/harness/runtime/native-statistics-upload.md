# Agent 统计上传

服务器每次收到回合用量，都根据 WireGuard 来源找到已登记的设备。同一台电脑的安装版、预览版和开发版上传的回合都计入这台设备。每个批次只含 `protocol_version`、`gateway_id`、`hostname` 和 `turns`。客户端不再发送 `machine_id`，这个 ID 只用于桌面身份和激活。

## 启用与数据范围

安装版、预览版和开发版都自动上传，都使用 agentcli 的定时上传服务。只要有公司服务器地址，Electron 就把 `LXE_DATA_SERVER_ENABLED` 设为 `1`：导入过接入包的目录用接入包里的地址，其他目录用公司默认地址 `http://10.88.0.1:8000`。只有切换绑定期间地址为空，上传暂停。没连 WireGuard 时上传失败，回合留在本地，按退避间隔重试。见 [桌面云端接入](../../desktop/cloud-access.md)。

agentcli 从自己的数据库读取回合，用原生 HTTP 直连服务器，请求头带 `X-LXE-Client: cli`。上传不需要 lxeskillCLI、身份文件、Authorization 或 Cookie，也不跟随重定向。

新回合上传回合和模型用量，明细为 `tool` 和 `skill_use`。每个回合中，每个用过的 Skill 上传一项，字段为 `kind`、`name`、`module` 和 `calls`（固定为 1）。显式或隐式来源只保存在本地。工具项还上传 `errors` 和 `duration_ms`。升级前记录、还没上传的回合没有 `skill_use`，这些回合照旧上传读取和命令调用记录；服务端按同一口径每回合每个 Skill 计一次，所以升级不会丢数据，也不会重复计数。lxeskillCLI 从自己的数据库单独上传业务命令调用。Skill 目录的使用判定见 [Skill 使用与本地调用统计](../skill/README.md#skill-使用与本地调用统计)。

## 调度、确认与失败恢复

启用后首次延迟五分钟，之后每小时执行；积压批次另行调度，同一轮上传合并执行。关闭运行时时清理定时器、取消在途请求，并等待正在结束的任务。

本地按服务器地址保存已确认的序号。换到新地址会重发最近一年内的历史回合，切回用过的地址会从原进度继续。已经进入待传范围的回合即使超过一年也会继续上传。服务器按 `turn_id` 全局去重。重新导入接入包、重连 WireGuard 或重新激活桌面都会保留本地回合和各地址的进度。

只有收到完整的确认响应（ACK），且 `accepted_count` 和 `accepted_through_sequence` 与本批数量和末尾序号一致时，客户端才推进进度。ACK 超过 1 MiB 或格式无效都会报错。批量上限见 [上传服务](../../../packages/agent/runtime/src/operations/turn-usage-sync.ts)。

部署时先升级服务器。仍要求 `machine_id` 的旧服务器会返回 HTTP 422。与 401、403、409、网络故障或无效 ACK 一样，客户端保留回合、原进度和实际诊断。首次失败后等 30 秒再试，之后依次等 60、120、240 秒，最多 5 分钟。下次成功确认后恢复正常调度。

## 维护与验证

统计采集和导出见 [statistics](../../../packages/agent/runtime/src/statistics/) 和 [usage-store.ts](../../../packages/agent/runtime/src/state/usage-store.ts)。历史实例归属修复见遥测服务器仓库的 `docs/native-statistics-upload.md`。

实现见 [turn-usage-sync.ts](../../../packages/agent/runtime/src/operations/turn-usage-sync.ts)和 [cloud-http.ts](../../../packages/agent/runtime/src/tooling/cloud-http.ts)；定向验证入口为 [上传服务测试](../../../packages/agent/runtime/test/operations/turn-usage-sync.test.ts)。

历史结果见 [2026-09-21 迁移验收](../../acceptance/native-statistics-acceptance-2026-09-21.md)和 [2026-09-22 恢复行为验收](../../acceptance/cloud-migrations-20260922.md#统计上传失败恢复)。
