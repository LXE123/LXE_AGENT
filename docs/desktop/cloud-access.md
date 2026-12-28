# 桌面云端接入、凭据与权限

本文说明 Electron 如何发现公司设备、同步云端权限与模型，以及打开 ERP 和管理后台。Agent 的文件写入模式与单次提权属于另一套 [执行权限](../harness/runtime/permission-policy.md)；云端授予某项业务能力不会扩大 Tool 的本地写入范围。

## 接入与自动发现

电脑已连接公司 WireGuard 时，安装版、源码开发和预览目录都可自动识别设备，无需每个目录重复导入接入包。未配置接入信息时使用公司默认地址；已接入目录使用自己的服务器地址；切换绑定期间暂停查询和地址注入。地址选择以 [company-server.ts](../../apps/desktop/src/main/cloud/rules/company-server.ts) 为准。

建立或更换受管连接仍需接入包：v5 用于受管 WireGuard，v4 用于已有手工隧道或更换凭据。Windows 通过 UAC 安装或复用隧道，关闭桌面不卸载系统隧道；macOS 源码环境见 [WireGuard 服务](macos-wireguard-service.md)。旧身份的恢复流程见 [身份迁移](identity-migration.md)。

自动识别设备后，本目录仍需受管接入配置才能激活和定时上传 Agent 回合统计。各目录分别保存配置和缓存，不复制聊天、工作区、实例 ID 或上传进度。lxeskillCLI 的业务命令调用有独立的上传规则，见[业务命令调用统计](../lxeskill-cli/usage-statistics.md)。赛狐专用 MCP 已暂时撤下，已有配置的处理见[停用说明](../saihu-device-access.md)。

## 飞书头像

飞书登录后，「设置 → 账号与云端」在姓名旁显示头像。主进程从 `GET /account/desktop/me` 读取 `avatar_url`，单独下载图片，不向图片服务发送桌面会话凭据。旧版服务端缺少该字段、离线或图片不可用时显示默认图标。退出飞书后，已接入的设备恢复显示设备图标。

## LXE Web

「账号与云端」里的三张卡片保留各自的权限判断。Agent 数据看板打开统计中的「Agent 用量」，FBA ERP 打开「FBA 待办」，云端管理后台打开控制台的「成员与权限」。三者共用 LXE Web 的侧栏。

桌面分别打开 `/app/statistics`、`/app/erp`、`/app/admin`。飞书账号走公网，浏览器没有会话时需登录，登录后回到目标模块。WireGuard 走内网，ERP 与控制台的一次性交接码只放在地址片段中。发布时先更新服务端和公网网关，确认 `/app` 及各模块可以访问后再更新桌面端。

## 调用链与职责

| 能力 | 当前调用链 | 结果由谁使用 |
| --- | --- | --- |
| 设备和权限发现 | Electron → `lxeskill cloud-context` → `GET /api/v1/device-context` | Electron 缓存并展示；将 Skill 范围同步给 agentcli |
| 公司模型目录与管理角色 | Electron Main → `GET /api/v1/device-access` | Main 同步模型目录、管理角色和版本 |
| 公司模型凭据 | Main → `GET /api/v1/device-access/llm-credential` | Main 按模型领取并交给 Agent 模型调用链 |
| ERP／管理后台登录 | Main → `POST /api/v1/device-access/browser-handoff` | 外部浏览器兑换一次性交接码 |
| 业务 API | lxeskillCLI 自行请求服务器 | CLI 处理业务结果，服务器逐次鉴权 |
| 统计上传 | agentcli 通过自己的上传服务访问服务器 | 见 [统计上传](../harness/runtime/native-statistics-upload.md) |

这些原生公司请求使用 `X-LXE-Client: cli`，不携带旧业务 Token、Authorization 或 Cookie，不使用系统代理，不跟随重定向。该请求头是公开标记，设备身份由服务器根据实际 WireGuard 来源识别。接入包激活、身份检查和旧身份迁移仍有独立的凭据流程，不能把两条链路混为一谈。

`cloud-context` 的 CLI 输出和诊断契约见 [CLI 云端通信](../lxeskill-cli/cloud-access.md#权限查询与连接自检)。`device-context` 只返回权限，不返回模型密钥；模型凭据不经 CLI stdout 或 Renderer。

## 权限刷新与缓存

启动、手动刷新、约每 60 秒轮询和系统唤醒时检查云端。同轮请求合并；停止或切换设备时取消在途查询，拒绝旧身份的迟到结果。一次权限查询成功后继续同步模型和管理角色；旧 identity 响应不再更新在线 Skill 授权或公司模型状态。

服务器返回四类授权：`skill_types` 决定 Skill 范围，`desktop_features` 决定桌面入口，`server_capabilities` 与 `erp_actions` 表示业务服务与 ERP 动作。模板名称不会在本地扩展成新权限；业务服务器在实际请求时再次鉴权，不以桌面缓存代替授权判断。Skill 范围通过既有通道热更新，不因此重启 Gateway。

服务器的 `skill_type_catalog` 登记全部 Skill 类型。设备上下文在 `permission.skill_type_catalog` 返回目录，身份响应使用 `permission_v2.skill_type_catalog`。目录中的 `id`、中英文名称、说明和排序都由服务器维护。桌面端将完整目录存入权限快照，离线启动也能显示上次取得的名称。界面按当前语言显示名称，按 `sort_order` 排序，同序时按 ID 排序。未登记类型排在后面，按首次出现顺序显示原始代码和「未登记」。缺少目录时只显示原始代码。

已登记类型需要对应的 `skill_types` 授权才可见。未登记类型按 `default` 判断权限，分组仍用 Skill 声明的类型。空目录表示所有类型都未登记。旧服务器或旧快照没有目录时，严格按原始类型匹配授权。`*` 授权允许全部类型。桌面端刷新目录后同步更新界面，通过 Gateway 将登记的类型 ID 传给 agentcli。

权限面板展示设备、授权和验证时间；未知标识原样显示，尚未取得的授权与已经验证的空授权分别展示。缓存和失败诊断明确标记，不把旧缓存显示成刚验证成功。

| 情况 | 处理 |
| --- | --- |
| 首次查询前或首次离线 | 仅允许 `default` 类型，界面显示 `default`。首次同步后使用服务器返回的完整范围，包括空列表 |
| 已有接入配置 | 核对设备 ID、WireGuard 地址；冲突时通过接入切换流程处理 |
| 仅有自动识别记录，身份变化 | 清空旧权限和模型缓存，等待确认；确认时重新查询并核对新身份 |
| 断网、超时、服务器临时错误 | 保留已验证缓存，显示错误和最近验证时间，不申请新的网页会话 |
| 权限查询返回 401／403 或身份不匹配 | 清除权限和模型缓存，保留已识别身份。离线重启后仍须等待重新授权 |
| 模型访问返回 401／403 | 清除公司模型缓存并标记拒绝；业务入口的专项拒绝按各自错误处理 |
| 服务器返回收权或空授权 | 直接应用，不叠加旧范围 |
| 无效 CLI 输出 | 保留已有快照和本次查询的诊断 |

直接授权由服务器按设备返回。兼容字段 `profile` 可以是 ID 为 `direct` 的对象，也可以为 `null`。直接授权和模板授权均以当前请求通过校验的响应为准，即使分配版本或模板版本缺失、持平或降低也会应用。缓存保留这两个版本字段，缺失时记为 `0`。历史缓存与类型改名见 [权限兼容与迁移](permission-migration.md)。

刷新权限本身不安装或重连 WireGuard；页面上的重连操作单独处理隧道。

## 模型与网页登录

公司文字模型缓存绑定服务器和设备身份。模型下架或凭据版本改变时，先删除失效凭据再领取替代；普通临时故障保留仍有效的缓存，单个模型的普通领取失败不清空其他模型。设备拒绝和身份变化按前表处理。个人模型配置和选择保留；目录和模型参数规则见 [公司模型目录](../harness/llm/provider_catalog.md)。清除本目录模型缓存不撤销服务器权限，保持连接时下一次刷新可以重新领取。

管理角色来自 `device-access` 的 `management_role`，不能从设备名称、设备类型或 Skill 范围推导。ERP 按钮先检查 `desktop_features`，然后申请 `target=erp` 的交接码；管理后台使用 `target=admin`。两者都通过设备鉴权申请，不使用本地根身份凭据。服务器分别校验管理角色和 ERP 业务权限，某个入口拒绝不会被解释成另一类权限也已撤销。

交接码通过浏览器 URL fragment 交给对应网页兑换，不传递设备根凭据或模型 Key。服务端交接码只能使用一次、60 秒有效；网页使用独立 Cookie 会话，最长 8 小时、空闲 30 分钟过期，并执行同源、CSRF 和后续请求的权限检查。失效后从桌面重新进入。

服务器缺少新版接口时显示升级提示，不回退旧凭据登录。模型仍使用已下发的供应商 API Key；停用设备可阻止再次领取，不能保证供应商立即撤销已领取 Key，也不会撤回已发出的模型请求。

## exec 环境变量

员工或设备有 LinkFox 授权且服务器配置了团队密钥时，安装原版技能后即可通过 LXE 使用，无需另登 LinkFox。店铺、广告等业务授权仍由相应平台管理。

桌面主进程在登录和权限刷新时读取 `managed_exec_env_v1` 中的变量名，再用当前身份请求 `GET /api/v1/device-access/exec-environment`。密钥仅保存在内存，不写入桌面设置。默认每分钟刷新，同一身份在刷新期间可继续使用上次领取且未满两分钟的密钥。身份检查成功不会延长旧密钥的有效期。首次领取或缓存过期时，命令只等待本次凭据就绪，无需等待其他模型同步。管道最多等待 8 秒，超时或断开时记录脱敏告警，命令仍可在没有团队凭据的情况下执行。

退出、切换身份、设备失效或凭据刷新失败后停止提供旧值。仅收回 LinkFox 授权时，已授权的模型仍可用。设备身份不匹配或登录失效时清除对应身份的授权与公司凭据。旧版服务未公布此能力时，普通命令照常执行。

Harness 在启动每个 exec 子进程前通过独立的桌面管道获取变量。目前只允许 `LINKFOX_AGENT_API_KEY`。授权范围包括所有 exec 命令及其子进程，无需标记技能。原样输出的密钥在写入执行记录、预览和溢出文件前会被遮盖。脚本仍能读取、转换或保存密钥，已启动的进程不会随权限变化清除它。疑似泄露时需在 LinkFox 撤销旧密钥。

## 图片和视频生成

在「设置 → 模型与额度」查看 Seedream 5.5、GPT Image 2.6 和 HappyWan 当前使用的密钥。每组单独判断。公司已发布、当前账号或设备有权限，且客户端已同步到该组时，新任务自动使用公司密钥，包括升级前选了个人的情况。此前没有公司密钥时，可直接用已配置的个人密钥。没有可用密钥时无法生成。

一旦同步到可用的公司模型，该组就会记住公司来源。撤权、下架、离线或账号过期后暂停生成，领取失败也不会自动改用个人密钥重试。可在「账号与云端」刷新权限。已有对应个人密钥时，可以在「模型与额度」点「改用个人密钥」并确认费用。确认只对这一组生效，重启后保留。下次同步到公司授权时自动恢复公司优先。之后若再次失去公司授权，需重新确认。

普通对话保留已选模型。删除个人密钥后，当前会话的模型名称变灰并标注「密钥已删除」，草稿可以继续编辑，发送暂停。手动切换后，该会话不再显示失效模型，其他会话的选择保持不变。

公司分别授权火山方舟 Seedream 5.5、OpenAI GPT Image 2.6 和百炼 HappyWan。OpenAI 默认用 Flare，指定 Sunburst 时共用同一把公司图片密钥。本地沿用 `llm.media_sources` 中的 `image`、`openai_image` 和 `video` 记录来源。旧版不认识 `openai_image` 时，降级前先备份设置，再移除该字段。桌面端同步时只接收可用列表。使用公司密钥时，每次调用由主进程按当前账号或设备身份向 `/api/v1/device-access/media-credential` 领取对应密钥，通过各自的本机管道交给内置工具，工具直接访问供应商。公司媒体密钥不加入本地文字模型缓存、个人配置、环境变量或任务记录。服务端可拒绝后续领取，供应商侧仍需限制可用模型，泄露时需轮换密钥。

切换账号期间暂停生成，切换完成后请重新发起请求。刷新权限时，新任务和公司视频续查会等待媒体清单，取消单个请求不会打断其他请求。清除模型缓存后，可以直接查看哪些模型已暂停，或刷新权限重新同步。

视频任务在本地保存来源和身份、业务空间的摘要。切换来源后，续查仍使用提交时的来源并重新检查权限。个人视频续查无需等待公司清单。更换身份或业务空间后，请切回原身份或原业务空间。旧版没有来源记录的任务只允许使用个人配置续查。

## 凭据与本地存储

数据目录及 `safeStorage`、个人模型 Key 的保存方式见 [桌面配置](README.md#桌面配置与安全)。这里区分用途，不另维护一套存储规则。

| 数据 | 用途与边界 |
| --- | --- |
| `data_server_api_key` | 历史字段名，当前保存设备身份凭据，用于接入激活、身份检查和迁移；只由 Main 使用，不注入 Agent／CLI，也不再用于新版模型与网页登录 |
| `cloud_identity_candidate` | 持久保存的待迁移身份，确认完成前不替换当前身份 |
| `cloud_observed_device`、`cloud_permission_snapshot` | 自动识别身份与已验证权限缓存；不是一份伪造的 Enrollment |
| `managed_llm_state`、`managed_llm_owner` | 公司模型凭据和归属，供模型调用链使用，不作为通用业务 Token |
| 旧业务 Token、ERP／赛狐专用 Key | 已退出桌面申请、刷新和环境注入；旧加密文件中的废弃字段忽略，后续保存不再写回 |

旧模型缓存只有在原接入信息能确认归属时迁移，否则清除后重新领取；个人模型凭据保留。历史凭据方案见 [早期身份方案](../record/20260910-client-identity-v1.md)和 [业务 Token 清理记录](../record/20260922-client-business-token-cleanup.md)。

## 维护与验证入口

服务端需先具备对应原生接口和会话来源迁移（`0039_native_browser_sessions`），再更新客户端。旧身份、权限类型的升级和回退按各自迁移手册处理；是否已部署必须核实实际环境，不能从历史验收推断。

- [desktop-cloud.ts](../../apps/desktop/src/main/cloud/desktop-cloud.ts)、[cloud-permissions.ts](../../apps/desktop/src/main/cloud/rules/cloud-permissions.ts)：权限同步、身份连续性、缓存和版本校验。
- [native-cloud-access.ts](../../apps/desktop/src/main/cloud/native-cloud-access.ts)、[native-cloud-client.ts](../../apps/desktop/src/main/cloud/native-cloud-client.ts)：模型凭据、网页交接与原生 HTTP；[cloud-context.ts](../../apps/desktop/src/main/cloud/cloud-context.ts)：CLI 进程桥接。
- [桌面云端测试](../../apps/desktop/test/desktop-cloud.test.ts)、[自动访问测试](../../apps/desktop/test/native-cloud-access.test.ts)、[CLI 桥接测试](../../apps/desktop/test/cloud-context.test.ts)：按改动范围选用。
- 隔离页面验收：`bun scripts/device-context-acceptance.ts` 与 `bun scripts/native-cloud-acceptance.ts`。使用临时配置、本地模拟服务、实际 CLI 和 Electron 组件；截图默认位于系统临时目录，不代替完整桌面或 Windows 真机联调。

历次测试结果和当时未完成事项见 [云端接入验收](../acceptance/cloud-access-20260922-20261005.md)与 [凭据和权限迁移验收](../acceptance/cloud-migrations-20260922.md)。
