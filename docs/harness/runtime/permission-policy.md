# 会话权限与工作区目录

三种权限模式、控制范围和单次提权的基本规则见 [agentcli 模块介绍](../../architecture/agentcli.md#5-权限管理模块)。本文补充策略生效时机、路径检查、平台后端、审批生命周期和旧产物迁移，供实现与排查时查阅。

云端设备授权决定业务能力和 Skill 范围，本文的会话权限限制 Tool 写入与单次提权，两者分别生效。云端查询、凭据和缓存见 [桌面云端接入](../../desktop/cloud-access.md)。

## 模式与生效时机

Runtime 在 `agent_sessions.permission_mode` 保存会话权限模式，不写入 `source` 或工具 `state_patch`。新建普通会话和空白会话使用 [默认值](../../../packages/foundation/protocol/src/permissions.ts) Workspace Write；[存储迁移](../../../packages/agent/runtime/src/state/storage.ts)为旧数据库补列时初始化为 Full access。恢复、再次收消息、更新元数据和复用空白会话都保留已有模式。各模块的数据归属见 [架构简介](../../architecture/README.md#3-数据归属)。

打开或切换会话时，输入区从会话详情读取权限模式，不再为权限单独轮询。`sessions.permission.set` 校验并保存模式，当前窗口直接显示返回的实际值。各窗口收到 `session.changed` 后按会话 ID 刷新详情，运行时重连后重新同步。旧请求晚到也不会覆盖新保存的权限或影响其他会话。

后台刷新失败时保留已确认的模式。手动切换失败时，输入区单独显示具体错误，可关闭或重试。选择 Full access 需要确认，失败后只能在确认框里重试。回合运行中仍可切换模式，审批或提问卡出现时暂时隐藏工具栏。

每次模型请求（包括重试和压缩之后）以及每次工具调用开始时，都读取最新模式。一次调用取得不可变策略快照，排队和审批期间不改用后来的会话模式。已经启动的进程及其后代保留原策略；切换模式不取消它们，也不撤销已发起的审批。

环境上下文包含模式、固定工作区、平台临时区域说明和有无单次审批渠道。这些字段参与环境变化检测、transcript 保存与恢复；旧记录缺少字段时正常兼容。

## 轻策略与路径属主

`PermissionPolicyService.resolve` 只返回模式、固定 `workspace.directory` 和会话 ID，不访问文件系统、不创建目录、不审批、不修改会话。边界不扩大到 Git 根或命令 cwd；`workspace.worktree` 仍用于指令加载、Git 和开发环境 `.venv` 定位。

`ExecutionPaths` 单独推导产物、命令输出和临时路径，不提前访问或创建产物目录。工作区里 `.lxeagent` 是普通文件时，只在实际使用其产物或日志目录的操作上报错。数据库、日志和配置目录不另设统一写保护；选整个项目作为工作区时，其中的应用私有文件也进入工作区写入范围。

下表的 `<data-root>` 表示宿主实际使用的数据目录，默认位置和 `LXE_DATA_ROOT` 配置见 [程序与用户数据](../../desktop/data-location.md)。这里只列与执行路径相关的目录。

| 路径 | 用途 |
| --- | --- |
| `<data-root>/workspace/` | 默认工作区 |
| `<data-root>/tmp/exec/<session hash>/` | 宿主保存命令输出，不依赖 Git 根或 cwd |
| `<workspace>/.lxeagent/artifacts/` | 当前工作区产物，按现有业务模块和数据集结构组织 |
| `<workspace>/.lxeagent/logs/runtime/<日期>/mcp-cli.log` | 独立 MCP 命令的诊断日志，启用本地日志时写入 |

同工作区的会话共享产物，不同工作区不自动共享。模型的 `artifact_root`、文件工具目录识别与 lxeskillCLI 的业务输出使用同一产物路径规则。子进程 `LXE_WORKSPACE_ROOT` 指向选中的目录；命令解释器的选择不改变工作区边界。独立 lxeskillCLI 未指定工作区时使用调用者 cwd，无会话的宿主调用显式传入默认工作区。

宿主命令输出不单独授予工具写权限；如果它本来就在所选工作区或平台允许的临时区域内，就按该区域的普通内容处理。

命令输出只是临时转储，保留 7 天。Runtime 第一次执行命令时扫一遍整个 `tmp/exec/`，之后执行命令时按间隔补扫，两次扫描至少相隔 1 小时。清理超过 7 天的 `.log`，包括旧版直接放在 `tmp/exec/` 下的文件。当前 Runtime 仍在运行的命令所持有的转储保留到命令结束。会话目录清理后为空，且清理前 7 天没有新增或删除文件，才删除该目录。清理从解析后的数据根出发，跳过下方各级的符号链接和 Windows junction。

## 临时目录与执行后端

macOS Workspace Write 开放工作区、`/tmp` 和系统用户临时目录，执行时规范化真实路径并去重。使用系统临时环境，不清理系统共享临时区域。Read Only 不开放这些普通文件写入。

Windows 在系统临时根下使用包含运行时随机 UUID 和会话哈希的专用目录。Bun 缓存同会话初始化的 Promise，并发调用共用一次授权；Node/Koffi 启动器提供内部 `--prepare-session` / `--release-session` 入口。命令启动通过已有 `--write-sid` 和 `--temp-write-sid` 复用授权，不在每条命令结束或模式切换时撤销。不同会话目录和 SID 分离，重启后生成新路径，不复用崩溃残留。

删除会话或关闭运行时时，先结束相关进程和准备任务，再撤销临时授权、清理该运行时的会话临时目录（包括文件工具创建而尚未用于 exec 的目录）。授权或清理失败保留实际错误。工作区 ACL、继承的删除限制和 Low 完整性标签持久保留，退出不恢复。Windows 必须保证工作区与其专用临时目录分离。

macOS 使用 `/usr/bin/sandbox-exec`，Windows 使用独立 Node、Koffi 和受限令牌；依赖版本见 [沙箱运行依赖](../../../config/desktop-runtime/exec-sandbox/package.json)。Desktop 注入 `LXE_EXEC_SANDBOX_NODE`、`LXE_EXEC_SANDBOX_RUNNER`，模型不能选择启动器。源码启动 `bun run desktop:preview` 或 `bun run desktop:dev` 自动准备所需资源；也可用 `bun run desktop:prepare` 只做准备，底层入口见 [准备脚本](../../../scripts/prepare-exec-sandbox.ts)。Full access 跳过沙箱和受限授权；受限模式的后端缺失或失败明确报错，不降级执行。当前 `exec` 沙箱未实现 Linux 后端，Linux 上的受限模式调用会报错。

Windows 后端存在以下限制：工作区硬链接别名、Everyone 等环境 ACL、Low 标签对其他进程的影响、继承管道和 PowerShell 的兼容性。结果中 `sandbox.enforcement` 标为 `partial`；macOS 标为 `file-write`，Full access 为 `none`。这不是读取、网络或进程可见性隔离。

## 工具检查与单次审批

`exec` 在调用开始记录边界，等待执行名额后、创建目录或应用授权前重新检查。异步授权完成后再次核对取消状态和实际边界，再启动进程。宿主输出、exec/wait、取消和后代终止仍由 Bun 管理。

`write`、`edit` 在任何创建或修改前检查目标真实路径、允许范围和文件状态；受限模式拒绝普通文件的多个硬链接。最终检查重新解析路径和读取版本，随后同步直接写入；沿用会话隔离的先读后改账本，并记录写入后的版本。符号链接和 Windows junction 仅在实际目标处于允许区域时可用。路径检查和写前复查不等于操作系统隔离，也无法完全消除外部进程替换路径的竞争。

三个工具提供成对的可选参数 `sandbox_permissions`（`workspace-write` 或 `danger-full-access`）和非空 `justification`。不填则使用会话模式；重复当前模式无需审批；只接受更宽模式的单次请求，不接受降级。明确的文件策略拒绝给出当前渠道可用的审批指引。普通文件系统和进程错误不一律解释为沙箱拒绝，错误保留要求见 [AGENTS.md](../../../AGENTS.md#红线违反--生产事故)。

Runtime 的 `PermissionApprovalService` 管理审批，当前由桌面提供用户审批界面，独立于普通提问。请求绑定会话、回合、调用 ID、冻结后的完整参数、目标模式和理由。`sessions.approvals` 查询待办，`sessions.approval.decide` 只接受允许或拒绝，不能替换操作。卡片展示目标权限、申请理由，以及命令和 cwd 或文件路径；文件内容和修改前后文本默认折叠，展开后完整可读。多个请求逐项决定，卡片只提供“拒绝”“允许一次”，不提供批量或永久授权。拒绝只针对本次操作；待审批项处理完后恢复草稿、附件及正常停止按钮，需要结束整轮任务时再停止。没有桌面审批渠道时明确拒绝，不无限等待。

批准前不启动进程、不创建目标文件。文件工具批准后重新检查目标身份、版本、硬链接、取消状态和读取记录，等待期间出现、消失或改变的目标拒绝覆盖。批准只释放原调用一次，exec 授权覆盖该进程及后代的生命周期，不改变会话模式。同一决定重复提交幂等，冲突、跨会话和过期决定拒绝。

请求与决定作为 `permission_approval` 内部事件写入现有 transcript，不进入模型普通消息。停止任务、删除会话和运行时关闭取消请求；切换模式不取消。界面重连重新查询仍存活的请求；运行时重启只保留审计记录，旧请求不能恢复执行。

## CLI 的实际写入依赖

外部 CLI 通过 `exec` 执行时使用同一套权限策略。以 lxeskillCLI 为例，初始化、日志、业务数据库、认证缓存和锁文件都可能产生写入；同目录的原子替换文件也不受 `TMPDIR` 重定向影响。这些写入不获得隐藏白名单。受限运行遇到工作区外状态写入时保留真实异常，需要时按单次审批规则处理。

## 历史数据

这里说明 [旧产物目录迁移](../../../apps/desktop/src/main/data/migration.ts)；Windows 安装目录中的整套用户数据搬迁另见 [程序与用户数据](../../desktop/data-location.md#旧版第一次启动)。

Desktop 升级启动时，把实际数据目录下的旧 `<data-root>/artifacts/` 一次性复制到默认工作区的 `<data-root>/workspace/.lxeagent/artifacts/`，保持业务目录结构。已有目标文件优先，只补齐缺失项；目录与文件冲突也保留目标项，不沿目标符号链接写入。此迁移只处理默认工作区，外部工作区不自动导入旧数据。独立 CLI 不触发这项 Desktop 升级迁移。

复制先写入目标旁的专用暂存目录，完整文件就绪后再发布；中断后下次启动重试，不把半个文件当作已完成产物。全部成功后，在 `<data-root>/migrations/default-workspace-artifacts-v1.json` 原子记录完成，之后即使删除新产物也不会重新导入旧数据。没有旧目录的新安装同样记录完成。失败时显示实际错误并停止启动，不记录完成；修复原因后重新启动即可重试。

旧目录始终保留，历史附件继续按原绝对路径打开，不修改数据库、附件记录或文件内的路径引用。新业务只使用当前工作区的数据集，不回退查找旧目录，也不自动改名旧业务数据集目录。

## 验证入口

- [权限测试](../../../packages/agent/runtime/test/permissions/)：策略、审批、临时目录生命周期与原生进程。
- [文件权限测试](../../../packages/agent/runtime/test/tooling/file-tool-permissions.test.ts)和 [编辑测试](../../../packages/agent/runtime/test/tooling/edit-tool.test.ts)：文件版本、真实路径与链接。
- [Agent RPC 测试](../../../apps/agent-cli/test/permissions.test.ts)：权限接口与审计恢复。
- [桌面行为测试](../../../apps/dashboard/test/behavior/renderer.test.ts)：permissions/composer/readiness 场景。

Windows 原生沙箱测试需设置 `LXE_EXEC_SANDBOX_NATIVE_TEST=1` 并提供 Node 和已构建的 runner；使用独立工作区及专用夹具，不对真实业务目录修改 ACL。

验证范围与执行要求统一遵循 [AGENTS.md](../../../AGENTS.md#工具链与验证)，以上是按改动选用的测试入口。

## 实现入口

- [policy.ts](../../../packages/agent/runtime/src/permissions/policy.ts)：单次调用的策略快照。
- [execution-paths.ts](../../../packages/agent/runtime/src/permissions/execution-paths.ts)：产物、命令输出与临时路径。
- [exec-sandbox.ts](../../../packages/agent/runtime/src/permissions/exec-sandbox.ts)：平台后端与授权生命周期。
- [file-write-policy.ts](../../../packages/agent/runtime/src/permissions/file-write-policy.ts)：文件工具的写入检查。
- [approvals.ts](../../../packages/agent/runtime/src/permissions/approvals.ts)：提权参数与审批状态。
