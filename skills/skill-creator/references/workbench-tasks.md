# 给技能加工作台任务表单

在目标技能目录写 `agents/lxe.yaml`，每个任务对应工作台「技能任务」里的一张卡片。这个可选文件只由 LXE 读取，只描述卡片和表单。把每个任务的执行方法写进同一技能的 `SKILL.md`。表单文件有错时，这个技能仍可在对话中使用，但工作台不显示它的任务卡片。

## 一份完整的表单

假设技能名为 `order-report`，可以按单号整理发货明细。它的 `agents/lxe.yaml` 可以这样写：

```yaml
version: 1
tasks:
  - id: export-orders
    title: 导出发货明细
    summary: 按单号和日期范围导出所选明细列。
    icon: file-spreadsheet
    fields:
      - id: orders
        label: SP 单号
        type: text
        required: true
        multiple: true
        pattern: '^SP\d+$'
        placeholder: SP123
        max_length: 20
        help: 每行一个单号
      - id: days
        label: 最近多少天
        type: number
        min: 1
        max: 90
        integer: true
        default: 30
      - id: format
        label: 文件格式
        type: choice
        options:
          - csv
          - { value: xlsx, label: Excel 工作簿 }
        default: xlsx
      - id: ship_date
        label: 发货日期
        type: date
        min: "2026-01-01"
        max: today
      - id: period
        label: 统计日期范围
        type: date-range
        max: today
        max_days: 90
        default: { start: today-29, end: today }
      - id: columns
        label: 明细列
        type: multi-choice
        required: true
        options:
          - { value: sku, label: 商品编码 }
          - { value: quantity, label: 数量 }
        default: all
      - id: include_total
        label: 附加合计行
        type: switch
        default: false
      - id: source
        label: 发货单
        type: file
        extensions: [xlsx, csv]
        help: 从马帮导出的 Excel 或 CSV
```

## 键和限制速查

整个文件最多 65536 字节。只写下表中的键，拼错、多写、把专属键放到别的字段类型都会报错。长度按 Unicode 码点计算，一个 📦 算一个字。标题、说明、标签、提示文字、正则和选项文本都先去掉首尾空白，再检查非空和长度。ID 按原样校验。

| 位置 | 键 | 写法 |
| --- | --- | --- |
| 顶层 | `version`、`tasks` | 必填。版本写数字 `1`。任务列表最多 20 项，空列表没有卡片。 |
| 任务 | `id` | 必填，技能内唯一。用小写字母或数字，词之间可用单个连字符，如 `export-orders`。运行记录按 ID 区分，发布后保持稳定。 |
| 任务 | `title`、`summary` | 必填，分别是卡片标题（≤16 字）和一句话说明（≤40 字）。 |
| 任务 | `icon` | 可选。可用图标有 `boxes`、`calculator`、`chart`、`file-spreadsheet`、`list-checks`、`package`、`ship`、`store`、`table`、`truck`、`warehouse`。名称以小写字母开头，可含小写字母、数字、连字符。省略或填写未收录的合法名称会显示默认图标。 |
| 任务 | `full_access` | 读取时自动补上 `offer`，每个任务都有 Full access 开关。也可以显式写 `offer`。 |
| 任务 | `fields` | 可选，每个任务最多 30 个字段。无参数任务可省略。 |
| 所有字段 | `id`、`label`、`type` | 必填。ID 在任务内唯一，以小写字母开头，后续可用小写字母、数字、下划线。标签 ≤40 字。类型见下表。 |
| 所有字段 | `required`、`help` | 可选。`required` 默认 `false`，`help` 是给填表人的提示（≤200 字）。布尔值写 `true` 或 `false`，不加引号。 |
| 所有字段 | `advanced` | 可选。`true` 放在表单末尾的「更多选项」里。收起仍会校验和提交。全部字段都标记时平铺。 |
| 除 `file` 以外的字段 | `default` | 可选，按字段类型填写合法的默认值。 |

| 类型 | 专属键 | 默认值和约束 |
| --- | --- | --- |
| `text` | `multiple`、`pattern`、`placeholder`、`max_length`、`multiline`、`split`、`min_items`、`max_items` | `multiple: true` 表示每行一个值，默认是单值。`pattern` 和 `placeholder` 各 ≤200 字。`max_length` 是正整数。默认值用字符串，多行也写成一段文本。每个非空值都要满足正则和长度限制。 |
| `number` | `min`、`max`、`integer` | 写有限数字，上下限可分别省略，两者都有时 min ≤ max。默认值必须在范围内（含边界）。`integer: true` 要求取整型值。 |
| `date` | `min`、`max` | 选一天。上下限和 `default` 都可写固定或相对日期。可单独设置上限或下限，边界当天也可选。 |
| `date-range` | `min`、`max`、`max_days` | 起止日期都受上下限约束。默认值须同时写 `start` 和 `end`，开始日期可以等于结束日期。`max_days` 是 1–3660 的整数，天数包含首尾，同一天算 1 天。 |
| `choice` | `options` | 必填，1–100 项。每项可写字符串，也可写含 `value` 和可选 `label` 的映射。两者都是 ≤200 字的文本。省略标签时显示 value，value 去掉首尾空白后不能重复。默认值必须与某个 value 完全一致。 |
| `multi-choice` | `options` | 与单选的选项规则相同。默认值可写选项 value 的列表（最多 100 项），也可写 `all` 表示全选。列表会去重并按选项顺序排列。 |
| `switch` | 无 | 默认值只接受布尔值，省略时开关关闭。 |
| `file` | `multiple`、`extensions` | 可点按钮选择，也可拖入。默认单选，再选会替换。`multiple: true` 时每个字段最多 20 个文件。`extensions` 最多写 20 项，每项只用小写英文字母和数字，如 `[xlsx, csv]`。重复项只保留第一次。省略或写 `[]` 接受任意扩展名。文件字段不能写 `default`，包括 `default: null`。 |

固定日期按 `YYYY-MM-DD` 写，建议加引号，如 `"2026-12-08"`。相对日期按打开或重置表单时用户设备的本地日期计算。`today` 是当天，`today-N` 和 `today+N` 分别往前、往后推 N 天，N 取 1–3660。例如 12 月 8 日打开表单，`today-29` 到 `today` 就是 11 月 9 日到 12 月 8 日，共 30 天。默认值或上次填写的日期超出当次范围时，表单会提示修改。

正则用 JavaScript 和 Python 都支持的常见写法，避开命名分组等引擎专有语法。YAML 里用单引号保留反斜杠。要匹配整个输入就写上首尾锚点，如 `'^SP\d+$'`。

## 输入方式

沿用 `version: 1`。原有单选和批量文本无须改动。2–3 个短选项可平铺，10 项起可按标签或值搜索，其余用普通下拉框。提交值始终来自 `options`。旧客户端遇到不认识的键会拒绝加载这份表单，用到以下可选设置前确认目标客户端已更新。

```yaml
fields:
  - {id: codes, label: 商品编号, type: text, multiple: true, required: true, split: tokens, min_items: 2, max_items: 20}
  - {id: copy, label: 商品描述, type: text, multiline: true, max_length: 5000}
  - {id: postcode, label: 配送邮编, type: text, advanced: true}
```

- `multiline: true` 用于一段文案，保留内部换行。不能与 `multiple: true` 同开。
- `split: tokens` 只用于批量文本，按空白字符和中英文逗号、分号切分。短语、网址可能含这些字符，建议保留默认的逐行模式。
- `min_items` 和 `max_items` 只用于批量文本，均为正整数，下限不能超过上限。默认值和填写内容都按去空、去重后的数量检查。留空的可选字段省略。`max_length` 仍逐项检查。
- `advanced: true` 适用于不常改的参数。必填项没填、提交校验失败时会展开。折叠不影响字段顺序和参数类型。

## AI 收到的消息

以用户输入两个单号、选择一张发货单为例，工作台会在新对话里发送文件引用和下面这段文字。

````text
/order-report

工作台任务：导出发货明细（export-orders）
下面的参数已在表单中确认，不再重复询问；执行中遇到需要用户决定的情况照常提问。

```yaml
task: export-orders
params:
  orders:
    - SP123
    - SP456
  days: 30
  format: xlsx
  ship_date: "2026-12-08"
  period: { start: "2026-11-09", end: "2026-12-08" }
  columns:
    - sku
    - quantity
  include_total: false
  source: orders.xlsx
```

请按以下顺序匹配本条消息中的文件引用，用对应的 Absolute path 读取文件。
1. source（发货单）："orders.xlsx"
````

`params` 用字段 ID 作键。单值 text 是去掉首尾空白的字符串。批量 text 是字符串列表，每项去掉首尾空白，跳过空行，重复值只保留第一次。number 是数字。choice 给出所选 value，multi-choice 给出去重后的 value 列表，顺序与 `options` 一致。date 给出 `YYYY-MM-DD` 字符串，date-range 给出含 `start` 和 `end` 的映射，两端都是已换算的日期字符串。可选范围可以两端都留空，只填一端会提示补全。未填的可选文本、数字、日期、日期范围和未选的可选单选、多选都会省略。switch 总是发送布尔值，关闭时也发送 `false`。没有参数时消息里写 `params: {}`。

## 写进目标技能的 SKILL.md

文件参数给出文件名，单选是字符串，多选是列表，未选的可选字段省略。同一条消息里每个文件都有一个引用，包含 `Local file name` 和 `Absolute path`。写执行步骤时，告诉 AI 按字段和序号找到引用，用工具从该绝对路径读取原文件。即使两个目录里都有 `orders.xlsx`，也能按序号区分。用户需要保留原文件，直到 AI 读取完毕。

每个任务 ID 都用反引号原样写出，说明参数怎样传给这个技能已有的命令或步骤。上例可用下面这段作模板：

```markdown
## 工作台任务

收到工作台消息时，按 `task` 选择执行步骤，直接使用已确认的 `params`。

- `export-orders`：逐个处理 `orders` 里的单号。按正文的发货明细查询步骤取最近 `days` 天的数据，保留 `columns` 指定的列，按 `format` 导出。仅当 `include_total` 为真时附加合计行。若未传 `days` 或 `format`，分别使用 30 天或 xlsx。
  如果有 `source`，按消息中的编号找到这张发货单的文件引用，用它的 `Absolute path` 读取表格并核对单号。

某个单号失败时记下实际原因，继续其余单号。全部处理完后，如有文件，一次调用 `send_files` 交付所有成功生成的文件。最后一条回复逐单列出结果、文件名或失败原因。
```

工作台只把这一轮通过 `send_files` 交付的文件和 AI 的最后一条回复当作结果。只把文件写到磁盘或在回复里贴路径，卡片里都看不到交付文件。

## 写完后自查

在 skill-creator 目录用受管 Python 运行 `python scripts/quick_validate.py "<目标技能目录>"`。按报错路径改第一处问题，再运行一次。常见错误是把 `required` 拼错，或把显示标签当作 `default`，导致默认值不在选项里。格式通过后，再逐一对照表单 ID 和正文的执行条目，确认已发布的 ID 保持原样，每个任务都有执行步骤和交付说明。
