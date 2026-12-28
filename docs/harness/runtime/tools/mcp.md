# MCP 配置、连接与工具适配

agentcli 负责 MCP 客户端。用户提供服务器配置后，Runtime 建立连接、发现工具，再把工具交给 Agent 的工具注册表。协议通信仍由官方 MCP SDK 完成。

HTTP 连接和 OAuth 请求统一遵循 Harness 的[环境变量与系统手动代理规则](../network.md)。

## 从桌面添加服务

打开「能力 → MCP 服务 → 添加服务」。远程服务填写 URL，需要认证时可在「更多连接选项」指定令牌环境变量或请求头。本地程序填写可执行文件，每个启动参数单独添加一项。按需设置工作目录、环境变量或从 Agent 环境传入的变量。

保存后，agentcli 将服务写入用户 JSON 配置，默认启用并通过 `codemode` 暴露工具。设置页只管理配置和开关，不提供登录入口、不建立连接、不检测连通性，也不展示全局连接状态或工具数量。会话在下一次模型调用前应用新配置，不重启 Agent；已启用的间接服务会进入该会话的目录，握手和发现成功后工具才可调用。

在本机聊天里，助手用 `exec` 执行 `agent-cli mcp list` 重新连接并检查已配置的服务，再用 `agent-cli mcp login <配置中的服务名>` 按需发起登录。服务确实要求授权时才打开浏览器；`exec` 状态为 `running` 时，助手用 `wait` 等待。已退出的失败命令也有 `exec_id`，不能据此继续等待授权。模型可以从系统提示词找到[随包命令说明](../../../../apps/agent-cli/docs/mcp.md)。

`login` 的开场输出只说明正在检查连接；成功输出只确认连接已验证，不把复用已有凭据说成新登录。失败输出保留服务名、失败环节（连接、授权、凭据保存或保存后的重连）和实际错误。`list` 在失败状态下不显示「0 个工具」来冒充已完成发现，实际错误逐行缩进；`--json` 返回 `{ servers, errors }`：服务包含配置来源、暴露方式、状态、工具名和实际错误。命令显示 `connected`、`needs-auth`、`failed` 等状态；内部管理器仍使用 `ready`、`needs_auth`、`error`。网络错误不推断为未登录。

终端提供五个用户级命令，同一 LXE 数据目录的工作区共用配置，不读取项目级配置：

| 命令 | 用途 |
| --- | --- |
| `agent-cli mcp add <名称> --url <地址>` 或 `add <名称> -- <程序> [参数...]` | 添加或替换服务，只写配置。 |
| `agent-cli mcp remove <名称>` | 移除配置，保留已有授权。 |
| `agent-cli mcp list [--json]` | 临时连接已启用的用户服务，列出本次状态、工具名和错误，然后关闭连接；有服务连接失败时返回退出码 1。 |
| `agent-cli mcp login <名称>` | 按需打开浏览器授权，验证连接。 |
| `agent-cli mcp logout <名称>` | 删除此服务在本机保存的 OAuth 凭据，保留配置。 |

`list` 在聊天 `exec` 和独立终端中行为一致：每次从用户配置创建临时连接，不读取或替换聊天的现有连接，也不弹出登录页。检查范围是 JSON 中的用户服务和预置服务。命令创建的 stdio 连接默认以命令当前目录解析工作目录，配置了共享的服务以 LXE 数据目录解析。

`login/logout` 在聊天和独立终端中也一致：`login` 临时连接指定服务，需要授权时登录，保存后验证连接并关闭；`logout` 只删除共享凭据。命令不经宿主管道操作聊天连接。等待授权的会话在下一次模型调用前读取新凭据并重连。命令行和桌面的配置变更都在各会话下一次模型调用前读取。

命令输出服务状态、授权进度和实际错误。启用本地日志时，连接阶段耗时与结构化诊断写入 `<工作区>/.lxeagent/logs/runtime/<日期>/mcp-cli.log`，不混入 stdout/stderr，避免挤占模型和桌面的输出预览。工作区取 `LXE_WORKSPACE_ROOT`；独立终端未设置该变量时取当前目录。日志开关、级别和保留期限沿用现有配置。

## 配置来源与启停开关

agentcli 从两层配置组装会话可用的 MCP 服务。默认配置文件为数据目录下的 `config/mcp_servers.local.json`，可通过 `LXE_MCP_CONFIG_PATH` 指定其他路径。

- **用户和预置服务**的连接定义存放在 JSON 的 `servers`（或 `mcpServers`）中，每项通过自己的 `enabled` 字段启停。桌面同步的 `team-skills` 也属于这一层。
- **宿主管理的服务**包括 agentcli 启动的 `imagegen`、`videogen`，以及 Electron 注入的 `scheduler` 和 [`browser`](../../../desktop/file-preview.md#侧边栏浏览器-mcp)。如果用户定义与当前托管服务的工具命名空间相同，宿主记录冲突并采用托管定义。用户 JSON 损坏时，宿主报告解析错误并继续加载托管服务。

托管服务还可以由 Electron 在握手时注入，详见 [Host MCP](../../../desktop/gateway/agent-protocol.md#host-mcp)。这类服务默认向桌面和飞书回合提供 `codemode` 工具。注册时可以用 `platforms` 限制平台。每个回合按 `job.source.platform` 筛选服务目录和可调用工具，同一连接可以跨平台复用。设置页会显示 `host` 传输类型，各服务单独开关，只有开关写入 `managed_enabled`。连接和服务定义随当前 agentcli 进程结束。独立运行的 `agent-cli mcp list` 无法查看这个进程里的注入服务，用户 JSON、添加服务和预置同步也不接受 `host` 传输类型。

Host MCP 的单次调用超时由 Electron 在服务清单中用 `tool_timeout_ms` 声明，agentcli 按服务应用，缺省为 30 秒。浏览器使用 45 秒，定时任务沿用默认值。

托管服务共用 JSON 顶层的 `managed_enabled` 开关。对每个服务，优先读取这里的布尔值，其次读取旧字段 `builtin_enabled`，最后使用启动默认值。图像和视频服务默认启用。管理页切换托管服务时，agentcli 将选择写入 `managed_enabled` 并清理该服务的旧字段。配置文件损坏时，写操作返回实际错误并保留原文件。

定时任务先读 `scheduler` 名下的选择，再兼容旧名 `lxe_desktop`，同名时 `managed_enabled` 优先。JSON 中没有选择时，使用 Electron 从 `gateway.sqlite3` 的 `desktop_mcp_enabled` 读取的默认值，只有 `"0"` 表示停用。启动时不改写文件。切换 `scheduler` 时才移除两个开关表中的旧名。

桌面每次启动 Harness 时，通过 `sync_mcp_server_presets` RPC 传入[产品预置配置](../../../../config/mcp_servers.default.json)。Harness 加锁读取自己的用户配置，补齐缺失的 `team-skills`（默认启用并设为 `"shared": true`），并同步其 `transport`、`url`、`shared` 和服务简介（`connector_description`）。已有的启用开关、OAuth 设置、请求头及其他服务保留。配置没有变化时不写文件，损坏的 JSON 或冲突配置报告实际错误，不覆盖原文件；桌面把该错误记为警告后照常启动，只是本次未补齐预置服务。新安装和升级使用同一流程，用户删除的 `team-skills` 会在下次桌面启动时补回；要停用它，请关闭开关。

同步完成后桌面才进入就绪状态。同步只维护配置，不连接服务、不发起授权；需要登录时仍由用户主动运行登录命令。`team-skills` 写在普通用户配置中，因此独立终端的 `mcp list/login/logout` 也能使用。独立启动 agentcli 不会自行预置产品服务。

只支持 JSON。旧的 `mcp_servers.local.yaml` 不读取、不迁移、不删除；它里面的服务器不会自动连接。需要继续使用的服务，由用户写入 JSON 文件。显式指定的文件也按 JSON 解析，格式错误直接报告，不回退到其他文件。单个配置项无效时，记录错误并跳过该项，继续加载其他有效服务；`list` 汇总配置错误并以退出码 1 结束。添加、替换和删除不会改写其他无效项。

```json
{
  "managed_enabled": { "videogen": false },
  "servers": {
    "local_demo": {
      "enabled": true,
      "transport": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/mcp-server.js"],
      "env": { "SERVICE_API_KEY": "${SERVICE_API_KEY}" }
    },
    "remote_demo": {
      "enabled": true,
      "exposure": "deferred",
      "transport": "streamable-http",
      "shared": true,
      "url": "https://example.com/mcp",
      "headers": { "X-Client": "agentcli" },
      "bearer_token_env_var": "REMOTE_MCP_TOKEN"
    }
  }
}
```

`enabled` 必须显式写为 `true` 才会启动连接，省略时为关闭。stdio 必须有 `command`，HTTP 必须有 `url`。`args`、`env` 和 HTTP 请求头可省略。HTTP 凭据通过静态 `headers`、环境变量映射 `env_headers` 或 `bearer_token_env_var` 提供。

未显式配置 Authorization 的服务首次连接返回 401 时，对应连接状态变为 `needs_auth`；`agent-cli mcp list` 检查时遇到该状态会给出登录命令。用户运行 `agent-cli mcp login <name>`，或在对话中明确要求助手登录后，才发起浏览器授权。授权后的临时验证与各聊天连接彼此独立。桌面设置页管理配置，不显示全局连接状态或提供重新登录按钮。

服务签发刷新令牌时，LXE 会在访问令牌到期前 30 秒内的下一次请求中自动续期，并合并并发续期。工具请求收到 401 时，取得新令牌后最多重试该请求一次。没有可用刷新令牌、刷新凭据被拒绝，或新令牌仍收到 401 时，管理器关闭旧连接、撤下工具并进入 `needs_auth`；工具结果保留实际错误，`mcp list` 则报告独立检查时遇到的错误。用户可直接运行登录命令恢复，不必先退出登录，也不会每个模型 step 都重新尝试。浏览器登录完成后，之前失败的工具调用需重新发起。续期接口临时故障和普通业务错误不视为需要登录。只接受固定令牌的服务仍通过配置请求头接入。

授权服务器签发令牌后，Harness 立即将 OAuth 凭据按服务名和 URL 保存到数据目录的 `config/mcp-auth.json`，与服务定义和模型 API Key 分开。文件使用 JSON 明文，POSIX 权限为 `0600`。登录和续期通过跨进程文件锁与原子替换保存。如果随后 MCP 握手或工具发现失败，连接状态显示实际错误，凭据保留。再次运行登录命令会先用已存凭据重试；若服务仍要求授权，再打开浏览器。旧测试版本的桌面凭据需要重新登录一次。

OAuth 默认使用 DCR，不接入 CIMD。添加服务时可通过 `--oauth-client-id` / `--oauth-client-secret` 使用预配置客户端，通过 `--oauth-callback-port` 指定回调端口，通过 `--oauth-client-name` 设置 DCR 的应用名称；对应配置写入 `oauth.clientId/clientSecret/callbackPort/clientName`。客户端密钥支持 `${VAR}`，在登录时解析。`login --timeout <秒>` 默认 300 秒，接受任意有限正数；OAuth 完成后的连接验证使用服务自己的启动预算。交互终端支持粘贴完整回调 URL，仍校验回调地址、state 和授权服务器 issuer。

DCR 注册结果在打开浏览器前独立写入 `mcp-auth.json` 的 `registration` 字段，包含客户端 ID、服务端返回的注册元数据及 issuer；取消登录或没有刷新令牌也能复用。再次登录优先绑定原回调端口，端口被占用时改用空闲端口并重新注册；显式配置的端口不可用则报告实际错误。回调地址或授权服务器变化也会重新注册。`invalid_client` / `unauthorized_client` 会清除对应注册，`invalid_grant` 保留注册供再次授权。`logout` 同时删除注册和令牌，`remove` 保留两者；修改应用名称需先退出登录，才能用新名称注册。

配置层展开命令、参数和环境变量中的 `${VAR}`。HTTP 请求头里的占位符和令牌在连接时解析；写回开关不会把解析后的秘密写进文件。缺失变量会明确报错。

可选字段沿用现有行为：`startup_timeout_s` 默认 10 秒、`tool_timeout_s` 默认 60 秒；`enabled_tools` 与 `disabled_tools` 使用服务端原始工具名，禁用名单优先；`protocol_mode` 默认 `auto`，也可选 `legacy` 或固定的 `2026-07-28`。JSON 仍接受 `mcpServers` 作为 `servers` 的别名，两者不能同时出现。

宿主刷新配置时关闭已移除、停用、取消共享或连接参数已变化的共享连接。在 `before_model_step` 中，当前会话应用工具配置差异，再检查 OAuth 凭据是否变化。未变化的服务保留原连接。

## 源码职责

源码入口为 `packages/agent/runtime/src/tooling/mcp.ts`，实现位于同级 `mcp/` 目录。

| 文件 | 负责什么 | 不负责什么 |
| --- | --- | --- |
| `config.ts` | 读取和校验 JSON、展开占位符、写回开关、解析 HTTP 请求头 | 不选择文件存放位置，不保存运行状态 |
| `connector.ts` | 封装 SDK，建立 stdio、HTTP 或 Host MCP 通信、协商协议、发现和调用工具、关闭连接、报告底层关闭 | 不重连、不注册 Agent 工具，不识别具体业务服务名 |
| `manager.ts` | 启停服务器、维护状态、处理超时与取消、HTTP 启动短暂重试、手动重连、注册和移除工具 | 不读写配置文件，不在每个模型 step 反复重试失败连接 |
| `shared-pool.ts` | 按连接参数复用客户端、合并并发启动、通知使用该连接的会话并回收连接 | 工具注册与调用权限由会话管理 |
| `tool-adapter.ts` | 工具过滤、唯一命名、绑定原始工具名、转换调用结果与实际错误 | 不创建连接，不决定连接生命周期 |

`apps/agent-cli/src/runtime-host.ts` 选择配置路径，调用同目录的 `managed-mcps.ts` 合并托管服务并管理其开关。宿主取得图像和视频服务的管道启动参数后，立即从普通执行环境及 `process.env` 删除这些参数，管道凭据只传给对应的服务进程。Host MCP 复用现有的 JSON-RPC 通道，无需这些管道凭据。

## 会话持有运行状态

`apps/agent-cli/src/session-mcp.ts` 按 `sessionId` 保存独立的工具注册表、工具暴露状态、MCP 配置快照和 `McpAccess`（连接管理器与认证检查）。每次调用按所属会话检查平台，并注入该会话的 `_meta`。用户 JSON 配置与 `mcp-auth.json` 按数据目录共享，一次授权可供多个会话使用。

- 第一次执行回合时创建运行对象。同一会话的并发请求等待同一次初始化；打开历史和设置页不会启动 MCP。
- `"shared": false` 是默认值，每个会话独立连接。对允许多个会话共用的服务，在配置里写 `"shared": true`，或运行 `agent-cli mcp add <名称> --shared` 后接 `--url <地址>` 或 `-- <程序> [参数...]`。同一宿主进程会复用一个 stdio 子进程、一个 streamable-http MCP 会话或一条 Host MCP 逻辑通道。内置的 `scheduler`、`browser`、`imagegen`、`videogen` 默认共享。
- 独立 stdio 服务的 `cwd` 默认取会话工作目录，共享 stdio 服务默认取 LXE 数据目录。相对路径从各自的默认目录解析，绝对路径直接使用。
- 工具声明、实际调用、`codemode`、`tool_search` 和 MCP 目录使用当前会话的工具与连接；终端 `list/login` 独立创建临时连接，`logout` 只删除共享凭据。
- 首个会话请求连接时才启动共享服务。并发请求等待同一次启动，各会话可独立取消等待，全部取消才会中止启动。连接成功后，即使最后一个会话退出也保持运行，没有闲置超时。
- 停用或移除共享服务会撤销所有会话的旧租约。重新启用时，连接池会给这次启用分配新标识。即使空闲会话错过了整个关停和重开过程，恢复执行时也能按需获取新连接。普通断线和连接失败不会改变标识，也不会触发每个模型步骤重连。
- 整个回合（包括工具调用）持有会话运行对象。闲置 30 分钟或删除会话时，宿主回收该对象、关闭其独立连接并释放共享连接的租约。关闭 Harness 时再关闭所有共享连接。分叉的新会话使用独立运行对象。
- 回收不删除 transcript、工具加载记录、`store()/load()` 数据、配置或凭据，也不终止后台 `exec/wait` 进程。进程级 codemode worker 队列仍由所有会话共用。

显式重连会替换共享连接。底层传输关闭时，所有持有租约的会话都会撤下该连接的工具。工具调用遇到无法续期的 OAuth 401 时也会关闭共享连接，发起调用的会话保留授权信息并进入 `needs_auth`。

## 连接管理

HTTP 启动遇到网络 `TypeError`（包括 SDK 协议探测包装的原始网络错误），或 HTTP 408、429、5xx（501 除外）时，最多再试两次，分别等待 250 ms 和 1 秒，与 Pi 的短暂重试策略一致。每次重新创建连接，完整执行协议协商、初始化与工具发现；每次尝试各自使用 `startup_timeout_s` 预算，默认 10 秒。重试期间状态保持 `connecting`，成功后才注册工具。

认证失败、非瞬时 HTTP 错误、协议错误、取消及启动预算超时不走这组重试。停止或停用会立即取消重试等待。重试耗尽后保留最后一次实际错误，后续模型 step 不会再次自动尝试；用户显式重连或配置、凭据变化仍可发起新的启动。此策略不应用于 stdio，也不重放普通 `tools/call`。

### 连接诊断日志

`runtime.mcp.connection` 为每次启动或重连生成 `connection_attempt_id`，记录服务名、当前会话（会话内命令也携带 `session_id`）、启动预算和总耗时。

每次短暂重试都会产生独立的连接阶段日志。管理器另外记录 `mcp_startup_retry`，包含失败尝试序号、等待毫秒数和经过脱敏的实际错误；最终失败仍记录 `mcp_startup_failed`。

- SDK 层记录 `connect` 和 `tool_discovery` 的开始、完成或失败。HTTP 另外逐条记录 `server/discover`、`initialize`、`notifications/initialized` 和每页 `tools/list` 的耗时；现代协议不执行的阶段不会凭空出现。
- `mcp_connection_http_response` 的 `headers_duration_ms` 只表示收到响应头，带 HTTP 状态和内容类型。对应 RPC 的 `mcp_connection_stage_completed` 才表示收到协议回复；SSE 响应头已经返回、正文仍在等待时，不会提前记录成功。
- 超时或取消时，尚未完成的阶段立即记录原始中断原因和耗时；传输错误及 SDK 错误保留实际 message、stack、cause，以及可用的错误码与上游详情。探测报错后仍可能正常回退，应以同一次尝试最后的 `mcp_connection_completed` 或 `mcp_connection_failed` 判断最终结果。
- OAuth 凭据读取和续期分别记录 `oauth_credentials`、`oauth_refresh`。不记录请求参数、工具定义、完整 URL 或请求头，错误详情经过脱敏和显式截断。启动结束后不继续跟踪普通工具请求。

stdio 保留 SDK 原本的探测子进程机制，只记录 SDK 建连与工具发现的整体阶段，不为诊断改变传输行为。日志按 Harness 现有日志配置写入 `var/logs/runtime/<日期>/runtime.log`。

管理器为每个服务提供 `status(name)`，其中 `state` 表示当前状态：

| 状态 | 含义 |
| --- | --- |
| `configured` | 已加载配置，尚未启动，或管理器已经停止 |
| `disabled` | 用户未启用 |
| `needs_auth` | OAuth 服务在连接或工具调用中拒绝授权，自动续期未恢复，等待用户登录；服务名保留在目录，工具不再注册 |
| `connecting` | 正在准备连接、协商协议并发现工具 |
| `ready` | 连接已经建立，发现的工具已注册；也允许服务没有工具 |
| `error` | 本次连接或注册失败，`error` 保存实际诊断 |
| `disconnected` | 已建立的连接收到 SDK 关闭通知 |

收到关闭通知时，管理器立即移除该连接注册的工具。这里表示 SDK 已观察到连接关闭；HTTP 服务暂时不可达、单次请求失败，不一定意味着整个连接已经关闭。本轮不新增心跳探测。

`setEnabled(name, false)` 会取消启动或关闭连接、移除工具。`setEnabled(name, true)` 对尚未连接的服务发起连接；已经连接时不重复建立。`reconnect(name)` 主动替换已启用服务的连接并重新发现工具，不修改开关，不自动启用关闭的服务。该方法目前供宿主代码调用，没有新增桌面重连按钮或 RPC。

停用、停止和重连会使旧的连接尝试失效。旧连接迟到的结果会被关闭，旧回调不能清理新连接的工具。关闭等待有 5 秒上限，超过上限记录实际超时，避免阻塞其他服务器清理；这不代表一个失控的外部进程一定已经退出。

工具执行失败会返回经过必要脱敏和显式截断的实际错误，并保留最后一次失败诊断；普通单次工具失败不会把状态从 `ready` 改为 `disconnected`。明确的 OAuth 授权失效按上文进入 `needs_auth`，旧连接迟到的错误不能影响已经重建的新连接。开始新的连接尝试会清空旧诊断。

## 工具适配与上下文的边界

模型工具名采用 `mcp__<server>__<tool>`。例如，服务 `team-skills` 的工具 `list-skills` 在服务目录中归入 `mcp__team_skills`；工具搜索和直接声明都使用 `mcp__team_skills__list_skills`，脚本可以原样写 `tools.mcp__team_skills__list_skills({})`。统一成下划线是为了让模型看到的名字也是合法的 JavaScript 标识符。配置、登录和工具过滤仍使用原名；发给该服务的 `tools/call.params.name` 仍是 `list-skills`。

服务名不能仅靠 `-` 和 `_` 区分（如 `team-skills` 与 `team_skills`），否则会占用同一目录名。工具名过长或规范化后重名时会附加哈希，调用和清理按实际注册的名字定位，不从模型名反推原名。

工具适配保留描述、参数 Schema、平台限制及宿主提供的调用元数据。

每个服务可以通过 `exposure` 指定模型如何发现工具。

| `exposure` | 启用服务后，当前平台的模型入口 |
| --- | --- |
| `codemode`（默认） | 提供 `codemode`。脚本用 `api()` 查询工具文档，再用 `tools[name](args)` 调用。查询不会改变模型可直接调用的工具清单。 |
| `deferred` | 提供 `tool_search`。模型搜索后，命中的工具从下一步开始可直接调用。 |
| `direct` | 连接成功后，模型可直接调用具体工具。 |
| `hidden` | 工具保留在管理目录中，模型和脚本均无法调用。 |

旧值 `auto` 随默认策略走 `codemode`，已有文件按原样保留。只统计当前回合平台上**已启用**的服务，连接状态决定实际可用的工具。两种间接模式并存时，两个入口都会出现。`tool_search` 可加载 `codemode` 和 `deferred` 工具，脚本可调用当前平台允许的非隐藏 MCP 工具。关闭最后一个 `deferred` 服务后，下一次模型请求就会撤下 `tool_search`。详见 [Exposure 模型](README.md#exposure-模型) 和 [桌面 MCP 接口](../../../desktop/automations.md#桌面-mcp-接口)。

### 在 codemode 中查找和调用工具

内置的 `imagegen` MCP 服务提供 `openai_imagegen` 和 `volcengine_imagegen` 两个工具，默认使用 `codemode` 暴露方式。每次调用返回模型名称和 PNG 文件路径，脚本可以把这个路径传给另一家供应商继续编辑。生成的图片可以在桌面端通过文件链接打开，也可以在右侧预览。

图像 MCP 通过 `_meta["lxe/usage"]` 把单次用量交给宿主。它包含 `kind: "image"`、`provider`、`model`、`credential_source`、`input_images` 和 `generated_images`。模型名优先用响应值，缺失时用请求值。桌面端按本次实际取得的密钥标明来源，个人密钥记作 `personal`，公司密钥记作 `company`。独立 CLI 的本地密钥记作 `personal`。供应商返回的有效用量字段保留在 `usage` 中，缺失的 token 数不补零。

- [OpenAI 生图](https://developers.openai.com/api/reference/resources/images/methods/generate)和[改图](https://developers.openai.com/api/reference/resources/images/methods/edit)按提交的参考图数和响应中成功的图片项计数。保留输入、输出和总 token 数，以及图像和文本 token 明细。若有 `svg_usage`，单独保留在 `usage` 同级。
- [火山方舟](https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh)优先使用 `usage.input_images` 和 `usage.generated_images`，包括明确返回的 0。缺失或无效时逐项回退到参考图数和成功图片项数。保留 `output_tokens` 和 `total_tokens`。

成图数描述供应商的输出。单图工具仍只交付第一张可用的 Base64 PNG，成功写入后才设置 `_meta.files`。供应商已返回用量时，即使工具最终报错，宿主仍能读到该用量。Code Mode 脚本和模型看不到这些元数据。

宿主只接收受管图像服务的用量。每次 MCP 调用返回后立即校验并写入本机的 [`media_usage` 表](../../../storage/README.md#数据库存储)。一个 Code Mode 脚本里的多次调用分别记录，已返回的用量不会因脚本随后失败而丢失。未收到用量的失败请求不计入图像明细，统计写入失败也不会阻断工具交付。

活动页的「图像生成」通过 `stats.images` 查询本地数据。每次调用按返回时的本地日期统计，按供应商、实际型号和密钥来源分行。筛选个人或公司密钥时，汇总、趋势和明细一起更新。某项 token 数只要有一次漏报，就显示为「—」。[统计上传](../native-statistics-upload.md)只同步已记录的用量，不从历史消息推断张数。

活动页通过 `stats.summary` 读取聊天 Token、技能使用次数和生成图片张数，选中一项再查询相应的每日趋势和明细。时间范围包括今天和之前的 N−1 个本地自然日。聊天和技能按回合开始日期归集。聊天 Token 为非缓存输入、输出、缓存读取和缓存写入之和，图像 Token 单独统计。技能按 `skill_use` 统计，同一回合重复使用同一技能只计一次。

独立的 `videogen` 服务通过 Code Mode 提供 `aliyun_videogen`。首次调用提交 HappyWan 任务并返回任务 ID；用同一个工具传入 ID 可以等待结果，并将成片保存到工作区的 `.lxeagent/artifacts/videos/`。桌面端通过专用本机管道按次提供北京地域的百炼凭据。七种用法和本地素材传递方式见[视频生成与编辑 Skill](../../../../skills/videogen/SKILL.md)。

三个工具均可用 `filename` 指定本地文件名，目录由工作区决定，扩展名按实际格式补为 `.png` 或 `.mp4`。省略或清理后为空时使用本地时间命名，如 `图片-20261212-153300.png`。重名时从 `-2` 开始追加序号，实际路径以返回的 `path` 为准。视频只在提交时传入文件名，视频 MCP 在本地按工作区、百炼业务空间和任务 ID 缓存名字 24 小时，续查时只传 `task_id`。

agentcli 在 `mcp_servers` 目录中列出当前平台已启用的 `codemode` 和 `deferred` 服务。每行给出命名空间、发现入口和一句简介，例如 `- mcp__scheduler (codemode): Manage scheduled tasks in the desktop app.`。目录总计最多 4096 字符，优先保留名称和入口。简介取配置 `connector_description` 的首行，最多 250 字符。外部服务缺少简介时可以用当前连接的 instructions 首行。Host MCP 的指南按需读取。没有符合条件的服务时省略整段。

例如，`return await api("browser")` 列出侧边栏浏览器的工具，并提示如何查阅完整指南。用 `return (await describeNamespace("browser")).instructions` 读取标签选择、页面交互与用户接管等说明。用 `return await api("browser.computer")` 查阅单个工具的参数。

第一轮把目录放在初始指令里。后续每一步模型调用重新检查目录，即使仍在同一轮内。支持中途指令的模型会在观察到变化的位置收到新版目录，最后一个服务撤下时会收到目录已清空的说明。其他模型在开头的指令里收到最新目录。续聊和分叉按各自的历史回放，压缩摘要保存截断处生效的目录和工具清单。各模型的请求布局见 [模型目录与选择](../../llm/provider_catalog.md)。

`codemode` 启用时，系统指令建议用 `Promise.allSettled` 批量执行独立调用、按顺序串联有依赖的调用，或先在脚本里筛选大量结果。模型可以直接调用、同时也能在脚本里调用的工具，会在各自的描述末尾注明脚本调用方式和返回类型。例如 `tools.read(args)` 返回字符串或图片对象。通过 `tool_search` 加载的 MCP 工具也遵循同一规则。

脚本中首选 `return await api(...)`，返回值是供模型阅读的 TypeScript 文档。可以一次查询多个名称或搜索条件。每次运行都从当前会话允许脚本调用的工具生成目录。查询不会执行工具或将它们加载到模型的直接工具列表里。

| 想了解的内容 | 脚本中的查询 |
| --- | --- |
| 定时任务有哪些工具 | `return await api("scheduler")` |
| 两个工具的完整参数和返回类型 | `return await api("scheduler.automation_list", "scheduler.automation_runs")` |
| 按用途搜索 | `return await api({ query: "scheduled tasks" })` |
| 完整服务指南 | `return (await describeNamespace("scheduler"))?.instructions` |

Pi 会按命名空间的大小展示完整文档、简要签名或名称索引。短指南随文档返回，压缩空白后超过 400 字符的指南会显示 `describeNamespace(...)` 提示。查阅文档后，用签名中的名称调用工具，例如 `await tools.mcp__scheduler__automation_list({})`。

脚本发现和 `tool_search` 共用 `@earendil-works/pi-codemode/discovery` 的 BM25 排序，索引工具名、描述、参数和所属服务的信息。限定命名空间搜索时，排序排除该服务所有工具共用的介绍。`tool_search` 只搜索当前分支尚未向模型声明的可用间接工具，默认最多加载 8 个。每个命中项只返回名称和首行简介，完整声明从下一次模型请求起生效。

成功加载的工具记入 transcript。续聊或从加载之后的轮尾分叉时，agentcli 按当前注册表、平台和权限恢复声明；从更早的轮尾分叉只继承当时已加载的工具。新记录从本版本开始写入，旧版搜索结果保留在原对话历史中。

`searchTools(query, { limit?, namespace? })` 按 BM25 排序，默认返回前 8 个匹配。每个匹配包含可调用的 `name` 和带 TypeScript 签名的 `description`。已知名称时，`describeTool(name)` 可直接查询同一份声明。`describeNamespace(name)` 返回当前脚本可见的服务简介、服务端指引（如有）及工具名。查询不到的工具或服务返回 `undefined`。

```js
const [hit] = await searchTools("automation_list", { namespace: "scheduler", limit: 1 });
if (!hit) return [];
const result = await tools[hit.name]({});
if (result.isError) return result.content;
return result.structuredContent ?? JSON.parse(result.content[0].text);
```

脚本能读取 MCP 原始内容块和结构化值。服务返回的 `isError: true` 仍是脚本可读取的结果，错误内容沿用凭据脱敏规则。连接异常、协议失败、超时和取消会拒绝调用。宿主元数据 `_meta` 留在客户端。模型直接调用 MCP 工具时继续收到适合展示的内容或错误。

脚本也能组合当前会话的内置工具。普通会话用 `tools.exec` 列目录、找文件或搜索内容。`edit`、`write` 返回修改或写入摘要。`read` 读文本时返回不带行号的字符串，仍受分页和输出上限约束；读图片时返回 `{ type: "image", data, mimeType, note }`，可用 `image(await tools.read({ path: "photo.jpg" }))` 将图片交给模型。新文件可用 `tools.write({ file_path, content })` 创建。覆盖或编辑已有文件沿用同一会话的权限和版本检查，先读再改。写入立即生效。

`exec` 返回包含 `status`、`exec_id` 和 `output` 的对象。如果命令仍在运行，脚本可以调用 `tools.wait({ exec_id })` 取得新增的 `new_output`，或先把 ID 返回给模型，让同一会话稍后继续等。进程退出后可读取 `exit_code`，包括非零退出码。显式传入 `terminate: true` 可终止该进程树。

```js
const first = await tools.exec({ command: "bun test", "yield-time-ms": 1000 });
if (first.status !== "running") return first;
const next = await tools.wait({ exec_id: first.exec_id, "yield-time-ms": 5000 });
return { ...next, output: first.output + next.new_output };
```

同一个 agent-cli 进程默认最多同时运行 2 个脚本，所有会话按请求到达顺序排队。可用 Pi 的环境变量 `PI_CODEMODE_MAX_WORKERS` 指定正整数上限。排队最多等待 60 秒，期间停止回合会立即移出队列。设置 `timeout_ms` 时，排队和执行共用这份时间预算。已经启动的 worker 退出后才释放名额。

脚本执行默认不限时，单个 QuickJS 堆内存上限为 256 MiB。可在脚本第一行设置本次超时和返回给模型的文本预算，例如：

```js
// @options: {"timeout_ms": 30000, "max_output_tokens": 1000}
text(await tools.read({ path: "README.md", limit: 20 }));
```

`max_output_tokens` 默认和最高都是 10,000，填入更大的整数按 10,000 执行。文本超过脚本预算，或先碰到 Agent 通用工具结果的 UTF-8 字节上限时，会保留首尾，并把全文写入系统临时文件。工具结果中的 `Full output` 给出绝对路径，可用 `read` 配合 `offset`、`limit` 分段读取。预算为 0 时，有文本的结果直接给出截断提示和路径。

脚本报错时，工具结果按顺序保留已经产生的文本和图片，再附上实际错误，并标记为失败。同样的文本预算也适用于失败结果，临时文件包含已输出的文本和错误诊断。

### 在多次脚本调用之间保存数据

脚本可用 `store("taskIds", ["a", "b"])` 保存少量 JSON 数据，同一脚本和本对话后续脚本都能用 `load("taskIds")` 读取。同名写入会覆盖旧值，`store("taskIds", undefined)` 删除该键。读取缺失的键返回 `undefined`。当前 Pi 沙箱无法跨调用保存名为 `__proto__` 的键。

每个成功且有写入的脚本向会话 transcript 追加一条内部记录。脚本报错或执行中被停止时，本次写入会丢弃。重开对话可以恢复已保存的值；从轮尾分叉会继承截至该轮的值，之后两边独立读写。存储记录不会自动进入模型消息，脚本可以用 `return` 或 `text()` 展示需要的部分。
