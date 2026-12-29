# Skill 手册

Skill 为模型提供任务知识与工作上下文。任务指引保存在各自的 `SKILL.md` 及附属文件中；本篇维护发现、加载、管理和统计机制。编写与审查要求见 [PR 审查规范](../../pr-review.md#21-skill-编写与审查要求)。

## 来源与发现

| 来源 | 位置 | 同名优先级 |
| --- | --- | --- |
| 项目预置 | 仓库 [`skills/`](../../../skills)；安装版对应随包资源 | 最高 |
| 用户管理 | `<dataRoot>/skills`，可由 `LXE_USER_SKILLS_ROOT` 覆盖 | 其次 |
| 共享 Skill | `~/.agents/skills` | 最后 |

实际数据目录见 [数据位置](../../desktop/data-location.md)。模型可从 `environment_context.user_skills_root` 获取用户目录；写在其他目录的文件不会因此被自动发现。安装版的随包资源与用户工作区分开，模型读取的 manifest 路径可以是绝对路径。

[`SkillCatalog`](../../../packages/agent/runtime/src/tooling/skills.ts) 递归查找 `SKILL.md`，按实际路径去重、解析元数据，再处理同名冲突、禁用状态与允许的类型。同名胜出项先确定，禁用或过滤它不会暴露低优先级的同名项。外部文件无效或冲突时保留逐项诊断；项目预置资源的错误严格报出。

三个来源共用同一套可见性规则。类型优先读取 `metadata.type`，其次读取顶层 `type`，两者都未填写时取 `default`。服务器的 `skill_type_catalog` 列出已登记类型。已登记类型需要对应授权，未登记类型按 `default` 判断。例如，只获准使用 `default` 的设备可以看到未登记的 `productivity` Skill，界面仍将它归入「productivity · 未登记」。旧服务器没有目录时，严格按原始类型匹配授权。`*` 授权允许全部类型。类型名称和顺序由服务器目录提供，没有目录时显示原始代码。

[`SkillCatalog`](../../../packages/agent/runtime/src/tooling/skills.ts) 自动扫描 `<skill>/references/` 目录下的常规文件（跳过隐藏项、缓存目录与软链接），供桌面端预览展示；无需在 frontmatter 中声明 `references`。模型读取 Skill 目录或调用文件工具、命令时，仍遵循 [执行权限与沙箱](../runtime/permission-policy.md)。

禁用状态单独保存在 `<dataRoot>/config/skill-states.local.json`，正文以 Markdown 文件为准。Skill 在使用边界重新扫描：包括取得 turn 的 Workspace Lease、显式刷新及加载用户指定的 Skill；不是依赖文件监听后台不断扫描。变更会使后续快照和界面查询失效重载，工作区缓存见 [Workspace Instance](../runtime/workspace_instances.md)。

## 目录、加载与激活

这里的 **Agent SkillCatalog** 是从 Skill 文件生成的目录；**lxeskillCLI 的 `catalog.json`** 是业务 CLI 内部维护的命令契约，两者不是同一个 Catalog。

通常先把可用 Skill 的名称、类型、简介、`SKILL.md` 的绝对路径等简要信息加入提示词，模型按任务需要用 `read` 读取正文。通用使用指引只在 Skill 列表开头提供一份。读取当前允许的 manifest 路径可以激活该 Skill 的 owner tools；新增工具从下一 step 开始可见。

用户在输入中明确指定 `/skill-name`、`/商品精修` 或 `/多件装主图生成-skill-v1-1` 时，Runtime 会加载已启用的 Skill，把 `<skill_content>` 正文放在该条用户消息的任务内容前，再一起发给模型。调用名须与技能名称一致，和其他文字之间用空格或换行分隔。显式选择、读取文件和执行业务命令是不同动作，不能把它们都算作一次业务执行。

Skill 正文引用的相对资源路径，以该 Skill 所在目录为基准，由模型转换为绝对路径后用于工具调用。普通工具收到相对文件路径时仍以会话工作区为基准。

## 用户 Skill 管理

通过对话要求创建、修改或整理 Skill，由预置 [skill-creator](../../../skills/skill-creator/SKILL.md) 指导模型使用现有文件和命令工具。命名、文件组织和静态校验方法以该 Skill 为准；附属脚本的行为需要按任务另行验证。

桌面 Skills 页面提供列表、正文与附属文件预览、来源和状态。用户管理的条目归入 Default 展示组，也会显示无效或被遮蔽的条目；展示分组不修改 manifest 类型或授权。新增和“用于对话”只填写新对话草稿，不自动发送。界面当前没有启停开关，但仍读取既有禁用状态。

用户 Skill 的管理通过 Dashboard RPC 完成。用户确认删除或从本机卸载后，桌面端调用 `skills.user.delete`，传入服务端提供的标识、版本和 `permanent: true`。服务端重新检查目录归属和版本，过时请求会失败。确认通过后直接删除整个本地用户技能目录及其中的修改，保留共享原文件。旧版本的 `<dataRoot>/trash/skills` 保持原样，仍不参与技能发现。

实现入口：[发现与校验](../../../packages/agent/runtime/src/tooling/skills.ts)、[用户文件管理](../../../packages/agent/runtime/src/tooling/user-skill-files.ts)。

## 工作台任务表单

技能可以带一个可选的 `agents/lxe.yaml`，声明能在桌面工作台「技能任务」里运行的任务和表单字段。`agents/` 放各客户端自己的配置，其他客户端会忽略 `lxe.yaml`，不影响技能本身。文件只描述参数，怎么执行写在 SKILL.md 里。内置技能由项目维护，团队技能由发布者维护。

```yaml
version: 1
tasks:
  - id: packing-list            # 小写字母、数字、连字符；技能内唯一，发布后不要改（运行记录按它区分）
    title: 获取装箱数据          # 卡片标题，最多 16 个字
    summary: 输入 SP 单号，导出 WMS 托运单装箱 Excel。   # 最多 40 个字
    icon: package               # 可选，见下文图标
    fields:
      - id: delivery_no         # 小写字母、数字、下划线；任务内唯一
        label: SP 单号
        type: text
        multiple: true          # 每行一个值，发送时去空行、去重
        pattern: '^SP\d+$'
        required: true
      - id: split_mode
        label: 拆分方式
        type: choice
        options:
          - { value: auto, label: 自动拆分 }
          - original            # 只写值时，显示的文字就是值
```

表单支持 `text`（`pattern`、`placeholder`、`max_length`、`multiple`）、`number`（`min`、`max`、`integer`）、`choice`、`multi-choice`、`switch` 和 `file`。选择题必须声明固定的 `options`，多选可写 `default: all`。所有字段都可以写 `required` 和 `help`。除文件字段外，还可以写合法的 `default`。图标可选 `boxes`、`calculator`、`chart`、`file-spreadsheet`、`list-checks`、`package`、`ship`、`store`、`table`、`truck`、`warehouse`。不认识的名称用默认图标。

旧版 `version: 1` 表单可以直接沿用。单选会按选项数和标签长度选择控件。新增可选键包括 `advanced: true`（更多选项）和 `text` 的 `multiline: true`（单段文案）。`multiple: true` 的文本仍按行去重，可另选 `split: tokens`、`min_items`、`max_items`。旧客户端会拒绝含未知键的表单。示例和限制见[表单字段说明](../../../skills/skill-creator/references/workbench-tasks.md)。

例如 `{id: source, label: 发货单, type: file, required: true, extensions: [xlsx, csv]}` 让用户拖入或选择一份 Excel 或 CSV。加 `multiple: true` 可选最多 20 个文件。

v1 的字段彼此独立，不支持字段联动。agentcli 在 `skills.list` 里读取并校验这个文件（上限 64 KB），结果放进 `tasks`。不通过时放进 `tasks_error`，指出第一个出错的位置，例如 `tasks[0].fields[1].options`。未知的键、重复的 ID 和不合法的正则都会被拒绝。校验规则在 [`skill-tasks.ts`](../../../packages/foundation/desktop-protocol/src/skill-tasks.ts)。

读取表单时会为每个任务补上 `full_access: offer`，供工作台显示权限开关。已有模板可以继续显式填写 `offer`。

用户点“开始”后，工作台在新对话里发送：

````text
/mabang-delivery-data

工作台任务：获取装箱数据（packing-list）
下面的参数已在表单中确认，不再重复询问；执行中遇到需要用户决定的情况照常提问。

```yaml
task: packing-list
params:
  delivery_no:
    - SP2600123456
  split_mode: auto
```
````

所以带任务表单的技能要在 SKILL.md 里加一节「工作台任务」，按任务 ID 写清怎么执行；多值参数按“逐个处理、某个失败继续其余、最后一次 `send_files` 交付并逐个说明”处理。工作台把这一轮 `send_files` 交付的文件和 AI 的最后一条回复当作结果。仓库测试会检查每个内置技能的 `agents/lxe.yaml` 都能通过校验，且 SKILL.md 提到了每个任务 ID。

作者可以在 LXE 里请 skill-creator 给技能加表单，写法见 [skills/skill-creator/references/workbench-tasks.md](../../../skills/skill-creator/references/workbench-tasks.md)。`quick_validate.py` 会检查 `agents/lxe.yaml`，它和工作台的 TypeScript 校验器用同一组样例核对规则和报错。

文件参数是文件名或文件名列表。消息把每个文件的序号、字段 ID、标签和文件名列在一起。在 SKILL.md 里写清每个字段的用途，让 AI 按序号找到对应的文件引用，用其中的 `Absolute path` 读取原文件。同名文件也按序号区分。

## 业务指引与 CLI

lxeskillCLI 的命令契约由其自身维护；调用方通过 `lxeskill list`、`lxeskill describe ...`、`lxeskill datasets list` 按需查询。Agent 工具使用通用执行权限和进程规则，不直接加载 `catalog.json`。

完整业务说明只维护在 [`skills/`](../../../skills) 中，可从 [FBA 采购](../../../skills/fba-purchase/SKILL.md)、[FBA 命令清单](../../lxeskill-cli/commands.md#fba)、[Amazon 补货工作流](../../../skills/amazon-replenishment/SKILL.md)、[东南亚备货工作流](../../../skills/southeast-asia-replenishment-workflow-map/SKILL.md)等入口查找，或使用桌面 Skill 列表查看当前可用项。项目不内置的外部 CLI 可从自身文档查询用法。外部平台原始资料保留在 [reference/](reference/README.md)，不代替当前运行指引。

## Skill 使用与本地调用统计

每个回合（同一个 `job_id`）按名称记录使用过的 Skill，每个名称只计一次。用户在初始输入或追加消息中点名且成功注入的 Skill 记为 `explicit`。以下工具请求记为 `implicit`，同一回合出现两种来源时取 `explicit`。

- 原生 `read` 或已识别的 shell 读取命令读取该 Skill 的 `SKILL.md`，包括只读其中几行。
- `exec` 运行该 Skill 的 `scripts/` 下的脚本。每次 `exec` 只取第一个匹配的命令段；`||` 右边的备用命令通常不会执行，不计入，直到遇到 `&&`、`;` 或换行。

agentcli 只按上述 Skill 目录信号判断使用情况。桌面统计页另行累计原生 `read` 对已发现的 `SKILL.md` 的读取请求（`skill_activation`），同一回合重复读取会累计多次。

业务命令由 lxeskillCLI 独立记录，调用次数在服务端看板查看。见 [业务命令调用统计](../../lxeskill-cli/usage-statistics.md)。

上传使用按回合去重的 `skill_use`。实现见 [TurnStatistics](../../../packages/agent/runtime/src/statistics/turn-statistics.ts)，上传与恢复见 [统计上传](../runtime/native-statistics-upload.md)。

## UI 中文名称

在预置 Skill 的 `SKILL.md` 顶部维护 `metadata.name_zh`。示例节选自 [imagegen](../../../skills/imagegen/SKILL.md)。

```yaml
name: imagegen
metadata:
  name_zh: 图片生成与编辑
```

中文界面使用这个展示名。英文界面和没有中文名的 Skill 保留原名。`name` 用于调用、权限和统计分组，支持中文。请保持同一 `name` 的业务含义稳定。删除预置 Skill 时，可在 [历史名称表](../../../config/retired-skill-labels.json) 留下最后一个中文名，供桌面端查看历史记录。

[统计上传](../runtime/native-statistics-upload.md)只附带本批用过的预置 Skill 中文名。服务器将最高版本最后写入的有效名称用于看板和 Excel，同版本也可更正名称，无需另行维护服务端映射。个人和共享目录里的 Skill 不提供名称。

修改发现、冲突或用户文件管理时，可从 [Skill 测试](../../../packages/agent/runtime/test/tooling/skills.test.ts)、[用户 Skill 测试](../../../packages/agent/runtime/test/tooling/user-skills.test.ts)选择定向验证；只修改业务指引时，核对对应 Skill 与实际接口即可。
