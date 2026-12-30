# LXE Agent Desktop 技术手册

本文是 `main` 桌面产品线的开发、配置和专题入口。模块职责见 [Electron 模块介绍](../architecture/electron.md)，项目整体关系见 [架构简介](../architecture/README.md)。当前正式分发目标为 Windows x64；macOS 支持源码开发与预览。

## 专题导航

| 需要了解什么 | 阅读入口 |
| --- | --- |
| 工作区、新对话、目录操作与历史窗口 | [工作区与对话](conversation-window.md) |
| 会话历史、实时流与展示项如何合并 | [会话数据流与架构](conversation-architecture.md) |
| 输入框文件引用与技能选择 | [输入框引用](composer-references.md) |
| 定时任务、两种会话方式与桌面 MCP | [定时任务与桌面 MCP](automations.md) |
| 文件预览、手动终端与浏览器 | [侧边栏与文件预览](file-preview.md) |
| 会话状态、问题卡片 | [会话状态](session-status.md)、[结构化提问](../harness/runtime/tools/ask-user-question.md) |
| 进程启停、调度与通信 | [Gateway](gateway/README.md)、[生命周期](gateway/gateway_lifecycle.md)、[JSON-RPC 协议](gateway/agent-protocol.md) |
| 公司设备发现、云端授权与凭据 | [云端接入手册](cloud-access.md) |
| 文件写入权限与单次提权 | [权限专题](../harness/runtime/permission-policy.md) |
| 程序资源、打包与安装 | [打包手册](packaging-pipeline.md) |
| 版本发布与客户端更新 | [Windows 更新与发布](updates.md)、[制作版本公告](updates.md#制作版本公告)、[公告模板](release-template.html) |
| 数据目录、升级迁移与数据库 | [程序与用户数据](data-location.md)、[本地数据与存储](../storage/README.md) |
| 日志、诊断与实测证据 | [日志与诊断](../logging.md)、[验收记录](../acceptance/README.md) |

## 本地开发

在仓库根目录安装锁定的 Bun 和 uv 依赖，版本来源为 [package.json](../../package.json)、[pyproject.toml](../../pyproject.toml) 和锁文件。macOS 还需要独立 Node.js >=22.19，Windows 使用准备脚本提供的私有 Node。每个 checkout 和 worktree 使用自己的 `.venv`，具体约定见 [AGENTS.md](../../AGENTS.md#工具链与验证)。

```sh
bun install --frozen-lockfile
uv sync --frozen --all-groups --python 3.12.10
```

| 命令 | 用途 |
| --- | --- |
| `bun run desktop:dev` | 准备资源后启动 Vite 热更新开发环境 |
| `bun run desktop:preview` | 准备资源、构建并启动生产 Renderer 与源码 Runtime |
| `bun run desktop:prepare` | 只准备当前平台所需资源 |

首次准备需要联网，Windows 会准备完整受管运行时；后续复用已校验缓存。任一步骤失败立即停止并保留实际错误。开发模式由 Vite 提供 Renderer 资源，业务请求仍通过桌面 IPC；预览从 `app://lxe/` 加载页面，不启动 Dashboard HTTP 服务。两者都使用当前 checkout 的数据目录，不代替安装包验收。

源码资源位于 `build/desktop-runtime/<平台>-<架构>/`，Windows 沙箱启动器位于 `build/exec-sandbox/`。资源准备与 Desktop 共用路径解析；具体输入、缓存和打包布局见 [打包手册](packaging-pipeline.md)。

验证范围按 [AGENTS.md](../../AGENTS.md#工具链与验证)选择。新 checkout 执行真实 `find` 测试前先运行 `bun run desktop:tools:fd`；正式发布的构建和验收要求见 [Windows 更新与发布](updates.md)。

### 主进程代码目录

`apps/desktop/src/main.ts` 是主进程入口，负责装配各项服务。具体实现放在 `apps/desktop/src/main/`，按子系统分目录，新文件放进对应目录：

| 目录 | 内容 |
| --- | --- |
| `gateway/` | Desktop Gateway 装配、定时任务、渠道状态；`dashboard-handlers/` 处理需要 Desktop 自己参与的 Dashboard 请求（会话、文件、设置），其余请求原样转给 agentcli |
| `conversations/` | 对话提交、附件、粘贴文本保留、产物 |
| `lxeskill/` | lxeskill client、设置页、输入素材、CLI 状态检查 |
| `cloud/` | 公司云端接入、权限、WireGuard、受管模型凭据 |
| `updates/` | 客户端更新的检查、下载、校验与安装 |
| `data/` | 数据目录初始化、搬迁、凭据校验和运行时状态 |
| `app-shell/` | 窗口、标题栏菜单、品牌资源、`app://` 协议、启动模式 |
| `auth-browser/` | 登录浏览器窗口 |
| `config-store/`、`file-preview/`、`manual-tools/`、`workspace-apps/` | 桌面配置、文件预览、手动终端、工作台应用 |

路径、日志、IPC 注册等各子系统共用的文件直接放在 `main/` 下。

`cloud/rules/` 放公司服务器地址、托管模型支持、权限解析、接入包格式这类纯规则，只依赖共享包（`@lxe/desktop-protocol`、`@lxe/core`）和 Node 内置模块。`config-store/` 可以用它们；`cloud/` 下的云端服务反过来依赖 `config-store/`。所以新规则如果不需要读写配置，放进 `cloud/rules/`，别让它 import `config-store/`。

独立 TUI 的安装和运行说明以 [`lxe-agent-TUI` 分支](https://github.com/LXE123/LXE_AGENT/tree/lxe-agent-TUI)为准。`main` 也提供 [一次性 Agent CLI exec](../harness/runtime/agent_cli_exec.md)，可独立从终端调用。

## 桌面配置与安全

首次打开时，可以用飞书登录同步公司模型和业务权限，也可以选「使用自己的 API Key」，选一个支持聊天的服务商，保存 Key 后进入应用。保存时不会发送测试消息。已有可用聊天模型的用户直接进入主界面。

设备已识别但没有可用的公司模型时，欢迎页会提供「重新同步」「使用自己的 API Key」和「稍后设置」。选择「稍后设置」就能先进入应用，下次启动也会记住这个选择。

在「设置 → 模型与额度」里，服务商按用途分组。支持聊天和生图的 OpenAI 只列一次。火山方舟用于生图，阿里云百炼用于生成视频。只配置这两家的 Key 还不能聊天。

没有可用聊天模型时，可以先写草稿。点击输入框右下角的「配置模型」，登录账号使用云端模型，或配置自己的 API Key。选好可用模型后就能发送。在「设置 → 通用」可修改默认工作区和界面语言。未显式选择时使用数据目录下的 `workspace/`，修改默认目录只影响之后新建的对话。公司与个人模型的选择、配置和兼容规则见 [Provider Catalog](../harness/llm/provider_catalog.md)。

下表的 `<data-root>` 表示实际应用数据目录。默认位置、`LXE_DATA_ROOT` 和迁移规则统一见 [程序与用户数据](data-location.md)。

| 文件 | 用途 |
| --- | --- |
| `<data-root>/config/settings.json` | 模型偏好、集成设置、路径、日志和云端配置 |
| `<data-root>/config/auth.json` | 用户自带的本地模型 Key，以明文 JSON 保存 |
| `<data-root>/config/secrets.bin` | 公司模型凭证及其他由 Electron `safeStorage` 加密的凭据 |
| 源码根目录 `.env` | 开发启动时读取的非模型集成 secret，仅在内存中覆盖对应配置 |
| 源码根目录 `.env.example` | 可提交 Git 的开发配置模板 |

实际配置、凭据、会话和业务数据不提交 Git，也不作为安装包资源输入。LLM catalog 和 MCP defaults 等 Git 文件属于产品策略或契约。

Desktop Main 负责写入配置，版本及兼容格式见 [`config-store/model.ts`](../../apps/desktop/src/main/config-store/model.ts)。`settings.json` 和 `auth.json` 使用锁文件、临时文件和原子替换；非法 JSON 或未经确认的外部修改会显示实际错误并拒绝覆盖。旧 `desktop.json` 首次读取后迁移，并保留带迁移标记的短期备份。

POSIX 创建配置目录时使用 `0700`，`auth.json` 和锁文件使用 `0600`；Windows 依赖实际 NTFS ACL。配置查询只返回本地模型是否已配置、文件路径和读取错误，不向 Renderer 回显 Key。加密配置与明文本地模型 Key 的存储边界分别保留。

源码启动每次读取允许的非模型集成 secret；修改 `.env` 后重启即可生效，不把明文自动写回加密存储。安装版不读取仓库 dotenv 文件。旧模型凭据和配置迁移在 Gateway 启动前完成，不从历史 dotenv 自动导入模型 Key，并删除应用数据目录内的旧 `.env` 和 `.env.local`。

### 公司云端设备接入

已有公司网络连接时可自动识别设备并获取获准能力；需要建立或切换受管连接时导入接入包。接入、模型、网页登录、凭据和缓存统一见 [云端接入手册](cloud-access.md)，统计上传的启用与恢复见 [统计上传](../harness/runtime/native-statistics-upload.md)。

## 私有运行时与工具

Electron 通过 lxeskillCLI 暴露的命令调用业务能力。应用只向自己创建的子进程提供私有工具路径，不修改系统 `PATH`。私有 Agent CLI、Python wheel、Node 和外部工具的构建与分发由 [打包手册](packaging-pipeline.md)维护。

Main 进程里的设置页、输入素材和 CLI 状态检查，都通过同一个 [lxeskill client](../../apps/desktop/src/main/lxeskill/lxeskill-client.ts) 启动命令，各功能不再自己拼环境变量、解析输出。client 负责几件事：

- **环境变量**：继承 Main 进程的变量，去掉业务凭据和只给 Agent 用的变量（`LXE_AGENT_*` 等），再补上数据目录、Skill 目录、私有工具路径和临时目录。数据库位置由 lxeskill 自己根据数据目录决定。
- **输出解析**：按 CLI 协议严格解析。每行都必须是协议记录，前面是若干 `progress`，最后恰好一条 `result`。
- **错误**：报告时优先给出 CLI 返回的结构化错误，再附上 stderr，脱敏并截断后交给界面。
- **超时与取消**：超时或取消时结束整个进程树。

Agent 不走这个 client，模型仍通过 `exec` 调用 lxeskill。

Desktop 启动时在后台运行 `lxeskill list`，独立展示 CLI 入口状态。失败显示实际诊断，不阻塞 Agent 启动或模型的命令调用；桌面重启或“重启 Agent”会重新检查，关闭时取消未完成的检查。这项检查不证明业务认证或全部业务命令可用。

马帮桌面和独立终端的认证入口见 [浏览器认证手册](../../python/lxeskill_cli/browser_auth_service/README.md)；紫鸟页面操作遵循 [官方配对 Selenium 约束](../harness/skill/reference/ziniao-webdriver-doc-1.0.0/reference/automation-framework-policy.md)。Office 能力分工见 [Office 文件能力](../office-runtime.md)。

### 工作台分区

对话和工作台都在主页内，共用工作区列表。点主页侧栏「新对话」下方的「工作台」即可进入。侧栏收起时，点击侧栏开关或将鼠标悬停在开关上就能看到入口。打开工作台后，最左侧的「主页」仍然高亮。点任意历史对话即可切回对话。

首次进入工作台默认打开「首页」。在同一个窗口内切走再回来，会保留上次的子页面、任务搜索和目录滚动位置。

- **首页** 仅原组织和 WireGuard 设备显示妙搭推荐。切到关联组织后会清空这些推荐，仍可直接进入团队技能库浏览全公司可见的上架技能。原组织和设备按当前登录的妙搭账号和所属部门，每批展示最多 3 个可见的推荐技能。点「换一批」依次浏览当前范围的其他推荐，到末尾后回到第一批。只有一批时可以点「刷新」。多部门成员可以切换部门，综合推荐会在同一优先级内轮流展示各部门的技能。LinkFox 推荐还要求 LXE 当前已验证的服务权限中明确包含 `linkfox`。点击推荐进入团队技能详情，在那里安装、更新或使用。点击「全部推荐」可浏览完整推荐页。
- **置顶和精选** 由共享库管理员设置。工作台先核对访问权限和直属部门，再按管理员指定的顺序保留一条置顶。点「换一批」时保留它，其余位置先显示精选，再显示部门推荐。限时置顶到期后，打开的工作台会重新获取第一批。没有置顶时三个位置都能轮换。共享库尚未提供这些设置时，沿用部门推荐。
- **推荐插画** 先按共享技能库的推荐场景选择道具，场景较笼统时再看技能标题，未匹配时显示星光。插画只影响展示。单条推荐横排展示，双条和三条在宽窗口并排，窄窗口自动纵排。没有推荐时仍可进入团队技能库。
- **我的常用** 默认显示最多 4 个本机任务，最近运行的在前，其余按任务类型交替补齐。点「添加」可以固定任务、对话技能和自己写的提示词或工作步骤。点「编辑」可以调整顺序、移除入口或恢复自动推荐。配置仅保存在本机。技能任务打开表单，对话技能在新对话草稿中插入 `/技能名` 引用，自定义提示词按原文填入草稿。妙搭未登录或离线时仍可打开本机任务表单。
- **接着上次的工作** 从已加载的对话中优先展示待回答、待审批和正在运行的工作，再按最近活动时间排序。首页显示 3 条。点记录继续原对话，点「全部记录」打开侧栏，浏览或搜索历史对话。
- **技能任务**：填好参数后在后台对话里运行技能，进度和结果回到工作台。卡片来自已安装技能自带的 `agents/lxe.yaml`，格式见 [工作台任务表单](../harness/skill/README.md#工作台任务表单)。
- **设置与工具**：亚马逊备货旺季加成和 FBA 模版与数据源。可以直接调整旺季加成、查看模版和数据源。

从任务或工具详情点“返回”，回到打开它的子页面。「技能任务」和「设置与工具」默认使用卡片视图，根据可用宽度显示一列或两列。右上角可切换为列表视图，选择保存在本机。

### 工作台技能任务

「技能任务」里的卡片由技能自己声明：已安装、已启用的技能如果带有通过校验的 `agents/lxe.yaml`，其中每个任务显示为一张卡片。内置技能和团队技能用同一个格式。这个文件有问题的技能不显示卡片，页面顶部列出技能名和具体错误；技能在对话里照常可用。一个都没有时，页面提示去团队技能目录安装。

点卡片进入通用任务页，左侧是表单和最近运行，右侧是当前运行的状态和结果，窗口较窄时上下排列。表单在“开始”时校验必填、格式（`pattern`）、长度和数值范围，有问题时在字段下方提示。普通字段的值按“技能 + 任务”保存在本机。

短单选可直接点选，10 个及以上选项可按名称或值搜索，用方向键和回车选择。批量文本实时显示有效、重复和格式有误的项数。超过长度或数量上限时立即标红，格式不符或去重后数量不足时在点击「开始」后标红。点「整理并去重」会保留首次出现的值和待修正项。默认每行一项，支持其他分隔符时会在框下提示。长文案框保留段落换行，按字符计数。

作者可以把不常改的参数放进「更多选项」。收起时显示当前设置，所有字段照常参与校验和提交。有必填项未填或提交时发现问题，相关选项会自动展开。

文件字段可以点「选择文件」，也可以把本机文件拖到相应字段。默认单选，重新选择会替换旧文件。支持多选的字段最多收 20 个。字段会列出允许的扩展名，并提示哪些文件被拒绝。提交失败可用原选择重试，成功或离开页面后要重新选。最近运行只显示文件名。选中的文件仍在原处，AI 会根据这次消息附带的绝对路径读取。

点“开始”等于在默认工作区发一条新对话：第一行是 `/技能名`，后面是任务名和一段 YAML 参数，用 `sessions.send` 提交。之后的执行、提问与审批都走普通 Agent 回合，对话照常出现在侧栏。怎么执行由技能的 SKILL.md 决定，页面不调用业务命令。

每个任务都有“以 Full access 运行”开关，初次默认开启。首次以该权限点“开始”时，确认后才会创建会话并发送任务。取消会回到表单。开关选择和确认按任务保存在本机。关闭开关后，任务按默认会话权限运行。以 Full access 运行时，后台对话可以修改工作区以外的文件，无需逐条审批，运行记录会标注 Full access。

页面每 4 秒用 `sessions.turn.lookup` 和待回答、待审批列表刷新状态；需要用户处理时提示打开对话，排队和运行中都可以停止（排队的运行按会话停止，因为 Gateway 只接受正在执行的 turn ID）。同一个任务的最新一次运行没结束前不能再开始。运行中显示已用时间和这次的参数。结束后用 `sessions.detail` 按 turn 读取这一轮：列出 AI 用 `send_files` 交付的文件，可直接打开；下面显示 AI 最后一条回复。没有交付文件时提示打开对话查看详情。

已结束的运行可以“从记录中移除”，只删本页记录，对话保留。对话在侧栏被删除后，交付的文件随对话一起无法再从这里打开，运行标为“对话已删除”。页面靠 `sessions.detail` 返回的 “session not found” 判断：RPC 错误码过不了 IPC，其他错误照原文显示。

每个任务在本机保留最近 10 次运行（会话 ID、turn ID、参数文字和时间），只用于回到页面时找到结果；清掉后对话仍在。实现见 [`skill-task-view.tsx`](../../apps/dashboard/src/features/workbench/skill-task-view.tsx)。

## 日志与诊断

设置页提供 Gateway、agentcli、lxeskillCLI 的状态、后台重启和日志入口。日志位置、档位、脱敏与保留规则见 [日志与诊断](../logging.md)。关闭窗口隐藏到托盘；完整退出时由 Main 按 [生命周期](gateway/gateway_lifecycle.md)停止后台组件及相关子进程。
