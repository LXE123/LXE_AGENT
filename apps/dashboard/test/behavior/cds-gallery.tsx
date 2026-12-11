import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UserQuestionCard } from "../../src/features/sessions/user-questions";
import { ComposerSample } from "./gallery-composer";
import { ConversationSample } from "./gallery-conversation";
import { NavigationRail } from "../../src/shared/navigation-rail";
import { BrowserToolbar } from "../../src/shared/ui/browser-toolbar";
import "../../src/shared/navigation-rail.css";
import "../../src/shared/app-chrome.css";
import { I18nContext, UI_TEXT, useUiText } from "../../src/shared/i18n";
import { SessionsIndex, UnifiedConversationRow } from "../../src/features/sessions/view";
import { Field, Input, Select, SelectButton, Textarea } from "../../src/shared/ui/field";
import { Checkbox, CheckboxChip, SegmentedControl, Switch } from "../../src/shared/ui/choice";
import { IconButton, Button } from "../../src/shared/ui/button";
import { Menu, MenuItem, MenuItemRadio, MenuLabel, MenuSeparator, useMenu } from "../../src/shared/ui/menu";
import { Popover } from "../../src/shared/ui/popover";
import { Tooltip } from "../../src/shared/ui/tooltip";
import { Tabs, ViewNav } from "../../src/shared/ui/tabs";
import { Table } from "../../src/shared/ui/table";
import { Badge } from "../../src/shared/ui/badge";
import { StreamingMarkdown } from "../../src/shared/ui/streaming-markdown";
import { Toast } from "../../src/shared/ui/toast";
import { ErrorDetails } from "../../src/features/file-preview/FileFailure";
import "../../src/features/file-preview/sidebar.css";
import { Dialog } from "../../src/shared/ui/dialog";
import { EmptyState, InlineError, LoadingState } from "../../src/shared/ui/feedback";
import { Card, CardLink, Panel } from "../../src/shared/ui/surface";
import { Spinner } from "../../src/shared/ui/spinner";
import { Copy, FolderOpen, LayoutGrid, List, MoreHorizontal, Pencil, Pin, Trash2 } from "lucide-react";
import type { ToolStep } from "../../src/api/payloads";
import { tool } from "../features/sessions/conversation-fixture";
import type { SessionPayload } from "../../src/api/payloads";
import "../../src/styles.css";
import "../../src/desktop/settings-theme.css";
import "../../src/features/sessions/sidebar-theme.css";
import "./cds-gallery.css";

type Family = "focus" | "field" | "composer" | "conversation" | "navigation" | "tool" | "menu" | "feedback" | "tooltip" | "surface" | "tabs" | "toast" | "table";
const families: { id: Family; title: string; reuse: string; instructions: string }[] = [
  { id: "composer", title: "会话输入框", reuse: "ConversationComposer",
    instructions: "选中文字添加引用，点回形针加入示例图表和文件。切换会话状态会保留草稿，发送和审批都在本地模拟。" },
  { id: "conversation", title: "会话消息", reuse: "ConversationWindow",
    instructions: "切换消息场景，展开长消息或工具详情。两侧可分别调整栏宽和字号。打开文件和分支操作仅作演示。" },
  { id: "focus", title: "键盘焦点", reuse: "共享控件、会话导航与提问卡片",
    instructions: "用 Tab 移动焦点。点击输入框检查边框，点击按钮后再用键盘聚焦，对照两种状态。" },
  { id: "table", title: "表格", reuse: "共享 Table",
    instructions: "按 Tab 聚焦宽表，用左右方向键查看其余列。在工具调用记录中上下滚动，表头会留在面板顶部。" },
  { id: "tabs", title: "标签页", reuse: "共享 Tabs 与 ViewNav",
    instructions: "在账户面板用方向键切换，按 End 查看最右边的账户。在下方用 Tab 浏览页面入口，按 Enter 打开。" },
  { id: "toast", title: "轻提示", reuse: "共享 Toast",
    instructions: "同时显示两条提示，悬停或聚焦其中一条以延长阅读时间。打开对话框后保存，再按 Esc 关闭对话框。" },
  { id: "field", title: "表单字段与选择控件", reuse: "共享表单字段、选择控件及其生产样式",
    instructions: "在普通字段中输入，用 Tab 跳过禁用项并聚焦错误字段。移动鼠标比较字段的边框和焦点环。勾选执行日，再用方向键切换时间范围。" },
  { id: "navigation", title: "导航行", reuse: "生产 SessionsIndex",
    instructions: "点击切换当前会话；悬停选中与未选中的行；用 Tab / Enter 导航。更多菜单沿用生产组件，动作只修改当前样本数据。" },
  { id: "tool", title: "工具调用条", reuse: "生产 UnifiedConversationRow",
    instructions: "三种执行状态均可悬停、用 Tab 聚焦和点击展开。示例命令只作为文本展示，不会执行。" },
  { id: "menu", title: "菜单与浮层", reuse: "共享 Menu 与 Popover",
    instructions: "打开更多操作，用方向键移动，按 Enter 执行。右侧的排序菜单靠近窗口边缘时会自动换边。" },
  { id: "feedback", title: "加载、空态与错误", reuse: "共享反馈组件",
    instructions: "比较四种转圈尺寸和两种布局。用 Tab 聚焦重试，按 Enter 后查看次数；窄栏里的长路径可以完整换行。" },
  { id: "surface", title: "卡片与面板", reuse: "共享 Panel、Card 与 CardLink",
    instructions: "对照四种内边距。用 Tab 聚焦文件，按 Enter 打开；点击收藏可以单独记录次数。" },
  { id: "tooltip", title: "提示气泡", reuse: "共享 Tooltip 与 IconButton",
    instructions: "沿工具栏移动鼠标，再用 Tab 聚焦文字按钮。打开菜单后，悬停工具栏或用方向键聚焦菜单中的帮助项，按 Esc 关闭气泡。" },
];
const params = new URLSearchParams(location.search);
const familyFrom = (value: string | null): Family => families.find(item => item.id === value)?.id ?? "field";
const initialFamily = familyFrom(params.get("component"));
const sample = params.get("sample") === "1";
const theme = params.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = sample ? theme : "light";
document.body.className = sample ? `cds-sample-body sample-${initialFamily}` : "cds-gallery-body";
const noAction = () => {};
const asyncNoAction = async () => {};

function Fields() {
  return <div className="desktop-settings-theme">
    <div className="desktop-settings-content gallery-fields">
      <p className="sample-intro">共享字段组件与生产样式。可直接输入、选择，用 Tab 检查焦点。</p>
      <Field layout="row" id="field-normal" label={<span>普通输入框<small>默认 · 悬停 · 焦点</small></span>}>
        <Input placeholder="输入工作区名称" defaultValue="LXE 设计资料" /></Field>
      <Field layout="row" id="field-disabled" label={<span>禁用输入框<small>灰底 + 灰字</small></span>}>
        <Input disabled defaultValue="保存期间不可编辑" /></Field>
      <Field layout="row" id="field-invalid" label={<span>错误状态<small>红色边框 · 红色焦点环</small></span>} error="名称只能包含字母、数字、- 和 _">
        <Input defaultValue="示例无效值" /></Field>
      <Field layout="row" id="field-select" label={<span>下拉框<small>原生列表 · 统一箭头</small></span>}>
        <Select defaultValue="b"><option value="a">选项一</option><option value="b">选项二</option></Select></Field>
      <div className="gallery-stack">
        <Field id="field-stack" label="上下排布" optional hint="说明文字放在控件下方，读屏时随控件一起读出。">
          <Textarea rows={3} placeholder="多行文本" /></Field>
        <Field id="field-small" label="紧凑尺寸 sm">
          <Select size="sm" defaultValue="a"><option value="a">默认工作区</option></Select></Field>
      </div>
      <Choices />
    </div>
  </div>;
}

const days = ["一", "二", "三", "四", "五", "六", "日"];
function Choices() {
  const [picked, setPicked] = useState(["一", "三"]);
  const [on, setOn] = useState(false);
  const [range, setRange] = useState<"7" | "30" | "90">("30");
  const [view, setView] = useState<"grid" | "list">("grid");
  return <div className="gallery-choices">
    <p className="sample-intro">勾选与单选。点击或用空格切换；分段控件用方向键换选项。</p>
    <div className="gallery-choice-row" id="choice-checkbox">
      <Checkbox defaultChecked>默认勾选</Checkbox>
      <Checkbox>未勾选</Checkbox>
      <Checkbox disabled defaultChecked>禁用已勾选</Checkbox>
      <Checkbox disabled>禁用</Checkbox>
      <Checkbox invalid>错误状态</Checkbox>
    </div>
    <div className="gallery-choice-row" id="choice-chips" role="group" aria-label="执行日">
      {days.map(day => <CheckboxChip key={day} checked={picked.includes(day)}
        onChange={event => setPicked(value => event.target.checked ? [...value, day] : value.filter(item => item !== day))}>周{day}</CheckboxChip>)}
      <CheckboxChip defaultChecked detail="美国">US</CheckboxChip>
      <CheckboxChip disabled defaultChecked detail="日本">JP</CheckboxChip>
    </div>
    <div className="gallery-choice-row" id="choice-switch">
      <Switch checked={on} onChange={event => setOn(event.target.checked)}>完全访问</Switch>
      <Switch disabled defaultChecked>禁用已打开</Switch>
      <Switch disabled>禁用</Switch>
    </div>
    <div className="gallery-choice-row" id="choice-segmented">
      <SegmentedControl label="时间范围" value={range} onChange={setRange}
        options={[{ value: "7", label: "7 天" }, { value: "30", label: "30 天" }, { value: "90", label: "90 天", disabled: true }]} />
      <SegmentedControl label="紧凑时间范围" size="sm" value={range} onChange={setRange}
        options={[{ value: "7", label: "7 天" }, { value: "30", label: "30 天" }, { value: "90", label: "90 天" }]} />
      <SegmentedControl label="布局" iconOnly value={view} onChange={setView}
        options={[{ value: "grid", label: "网格", icon: LayoutGrid }, { value: "list", label: "列表", icon: List }]} />
    </div>
  </div>;
}

function session(id: string, title: string): SessionPayload {
  return { session_id: id, title, permission_mode: "workspace-write", workspace_id: "cds-gallery",
    workspace: { directory: "/fixture/cds-gallery", worktree: "/fixture/cds-gallery" },
    pinned_at: 0, created_at: 1, last_active_at: 1, source: { platform: "desktop" }, source_summary: { platform: "desktop", chat_type: "p2p" },
    model: "fixture-model", reasoning_effort: "", model_config: {}, message_count: 0, tool_call_count: 0, input_tokens: 0, output_tokens: 0, api_call_count: 0 };
}
function Navigation() {
  const [selected, setSelected] = useState("nav-selected");
  const [items, setItems] = useState(() => [
    session("nav-default", "整理 CDS 组件资料"),
    session("nav-selected", "检查亮暗主题的交互状态"),
    session("nav-long", "一条用于检查省略和操作按钮遮罩的很长会话标题：输入框、导航行与工具调用条"),
  ]);
  return <div>
    <p className="sample-intro">选中行持续保留背景。点击切换会话，用 Tab / Enter 检查键盘导航。</p>
    <aside className="app-sidebar conversation-chrome-theme gallery-sidebar" aria-label="会话导航样本">
      <div className="sidebar-session-section">
        <SessionsIndex embedded sessions={items} query="" searchOpen={false}
          initialLoading={false} loadingMore={false} error="" hasMore={false} loadMoreError=""
          selectedSessionId={selected} onQueryChange={noAction} onSearchClose={noAction} onLoadMore={noAction}
          onNew={noAction} onOpen={item => setSelected(item.session_id)}
          onPin={async (item, pinned) => setItems(value => value.map(row => row.session_id === item.session_id ? { ...row, pinned_at: pinned ? 1 : 0 } : row))}
          onDelete={async item => setItems(value => value.filter(row => row.session_id !== item.session_id))} />
      </div>
    </aside>
    <p className="sample-gap">边界：上游直接证据来自设置导航；会话导航的混色比例是 LXE 选择。此组件没有整行禁用／错误接口。</p>
  </div>;
}

const toolStates: ToolStep["status"][] = ["running", "success", "error"];
function Tools() {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  return <div>
    <p className="sample-intro">三种执行状态。悬停看文字，点击展开参数与示例结果。命令不会执行。</p>
    <div className="conversation-feed gallery-tools">
      {toolStates.map(status => {
        const id = `tool-${status}`;
        const command = "lxeskill list";
        const item = tool(id, "exec", { detail: command, status, input_block: {language:"json",content:JSON.stringify({command})},
          error_block: status === "error" ? { language:"text",content:"示例数据：PermissionError: fixture access denied" } : undefined,
          result_block: status === "success" ? { language:"text",content:"示例数据：3 个命令已列出；未实际执行。" } : undefined });
        return <div className="gallery-tool-case" id={id} key={id}>
          <p className="sample-caption">{UI_TEXT.zh.message.toolStatuses[status]} <code>{status}</code></p>
          <UnifiedConversationRow row={{ id, kind: "tool", groupId: "gallery", turnId: "gallery", createdAt: 1, item }}
            expanded={expanded.has(id)} onToggle={() => setExpanded(value => {
              const next = new Set(value); next.has(id) ? next.delete(id) : next.add(id); return next;
            })}
            onOpenFile={asyncNoAction} onRevealFile={asyncNoAction} onOpenAttachment={asyncNoAction} />
        </div>;
      })}
    </div>
    <p className="sample-gap">当前工具条和展开详情已使用 CDS 配色，语法高亮与回答正文共用。缺口：未确认 Claude 工具条专用完整规则；当前分支没有禁用接口。</p>
  </div>;
}

function Menus() {
  const actions = useMenu();
  const sorts = useMenu();
  const [filterButton, setFilterButton] = useState<HTMLButtonElement | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [last, setLast] = useState("尚未操作");
  const [sort, setSort] = useState("按名称");
  return <>
    <div className="gallery-menu-triggers">
      <IconButton {...actions.triggerProps} id="menu-actions" icon={MoreHorizontal} label="更多操作" />
      <Menu {...actions.menuProps} label="更多操作">
        <MenuItem icon={Pencil} onSelect={() => setLast("重命名")}>重命名</MenuItem>
        <MenuItem icon={Pin} disabled onSelect={() => setLast("置顶")}>置顶</MenuItem>
        <MenuItem icon={Copy} onSelect={() => setLast("复制")}>复制</MenuItem>
        <MenuSeparator />
        <MenuItem icon={Trash2} tone="danger" onSelect={() => setLast("删除")}>删除</MenuItem>
      </Menu>
      <Button {...sorts.triggerProps} id="menu-sort">排序</Button>
      <Menu {...sorts.menuProps} label="排序">
        <MenuLabel>排序方式</MenuLabel>
        {["按名称", "按修改时间"].map(option => <MenuItemRadio key={option} checked={sort === option}
          description={option === "按名称" ? "按字母顺序排列" : "最近修改的排在前面"}
          onSelect={() => { setSort(option); setLast(option); }}>{option}</MenuItemRadio>)}
      </Menu>
    </div>
    <Button id="filter-trigger" ref={setFilterButton} aria-controls="filter-panel" aria-expanded={filterOpen}
      aria-haspopup="dialog" popoverTarget="filter-panel"
      onClick={event => { event.preventDefault(); setFilterOpen(!filterOpen); }}>筛选文件</Button>
    <Popover id="filter-panel" anchor={filterButton} open={filterOpen} onOpenChange={setFilterOpen} role="dialog" aria-label="筛选文件">
      <Field label="文件名"><Input /></Field>
      <Button onClick={() => setFilterOpen(false)}>完成</Button>
    </Popover>
    <p id="menu-last" role="status">最近操作：{last}</p>
  </>;
}

const sampleError = "EACCES: permission denied\n/fixture/" + "directory_without_breaks_".repeat(12) + "/report.csv";

function Feedback() {
  const t = useUiText();
  const [retries, setRetries] = useState(0);
  const [search, setSearch] = useState(true);
  return <div className="gallery-feedback">
    <div className="gallery-choice-row" id="feedback-spinners">
      {(["xs", "sm", "md", "lg"] as const).map(size => <span key={size}>
        <Spinner size={size} label={t.common.loading} /> <code>{size}</code>
      </span>)}
    </div>
    <EmptyState icon={FolderOpen} title={t.filePreview.empty} />
    {search && <EmptyState icon={FolderOpen} title={t.automations.noMatches}
      action={<Button onClick={() => setSearch(false)}>{t.sessions.closeSearch}</Button>}>{t.automations.filterHint}</EmptyState>}
    <EmptyState layout="inline" icon={FolderOpen}>{t.filePreview.empty}</EmptyState>
    <LoadingState />
    <LoadingState layout="inline">{t.filePreview.loading}</LoadingState>
    <InlineError>ENOENT: report.csv</InlineError>
    <div id="feedback-retry">
      <InlineError onRetry={() => setRetries(n => n + 1)}>{sampleError}</InlineError>
      <output aria-label={t.common.retry}>{retries}</output>
    </div>
  </div>;
}

function Tooltips() {
  const menu = useMenu();
  const [settingsOpen, setSettingsOpen] = useState(false);
  return <div className="gallery-tooltips">
    <div className="gallery-choice-row" role="group" aria-label="文件操作">
      <IconButton id="hint-copy" icon={Copy} label="复制" />
      <IconButton id="hint-pin" icon={Pin} label="置顶" />
      <IconButton id="hint-delete" icon={Trash2} label="删除" disabled />
    </div>
    <Tooltip content="修改将在下次运行时生效">
      <Button id="hint-description" onClick={() => setSettingsOpen(true)}>应用设置</Button>
    </Tooltip>
    {settingsOpen && <Dialog title="应用设置" description="修改将在下次运行时生效" onClose={() => setSettingsOpen(false)} />}
    <Tooltip content={"诊断文件的完整路径为 /fixtures/" + "long_directory_name_".repeat(5) + "/report.csv"}>
      <Button id="hint-wrap">诊断文件位置</Button>
    </Tooltip>
    <Tooltip content="复制、置顶或删除所选文件">
      <Button {...menu.triggerProps} id="hint-menu-trigger">文件菜单</Button>
    </Tooltip>
    <Menu {...menu.menuProps} label="文件菜单">
      <MenuItem onSelect={() => menu.setOpen(false)}>关闭菜单</MenuItem>
      <Tooltip content="在文件管理器中显示所选文件">
        <button type="button" className="ui-menu-item" role="menuitem" tabIndex={-1}
          onClick={() => menu.setOpen(false)}>打开所在目录</button>
      </Tooltip>
    </Menu>
    <Tooltip placement="right" content="窗口右侧的说明"><Button id="hint-right">右边缘</Button></Tooltip>
    <Tooltip placement="bottom" content="窗口底部的说明"><Button id="hint-bottom">底边缘</Button></Tooltip>
  </div>;
}

function Surfaces() {
  const [opens, setOpens] = useState(0);
  const [pins, setPins] = useState(0);
  const [refreshes, setRefreshes] = useState(0);
  return <div className="gallery-surfaces">
    <Panel title="导出的文件和需要复核的本周库存调整明细" description="本地工作区最近的导出记录"
      id="surface-panel" actions={<Button onClick={() => setRefreshes(n => n + 1)}>刷新 · {refreshes}</Button>}>
      <div className="gallery-file-list">
        <Card id="surface-static" padding="sm">共 2 个文件</Card>
        {["库存明细.csv", "销售汇总.csv"].map((name, index) => <Card key={name}
          id={index === 0 ? "surface-first" : undefined}>
          <div className="gallery-file-actions">
            <CardLink id={index === 0 ? "surface-open" : undefined} onClick={() => setOpens(n => n + 1)}>{name}</CardLink>
            {index === 0 && <Button id="surface-pin" size="sm" onClick={() => setPins(n => n + 1)}>收藏</Button>}
          </div>
        </Card>)}
        <output id="surface-counts">打开 {opens} 次，收藏 {pins} 次</output>
      </div>
    </Panel>
    {(["none", "sm", "md", "lg"] as const).map(padding => <Panel key={padding} padding={padding}>
      <Card padding={padding}>面板和卡片内边距 · {padding}</Card>
    </Panel>)}
    <Card id="surface-raised" padding="sm" variant="raised">
      <CardLink onClick={() => setOpens(n => n + 1)}>
        <span className="gallery-raised-row"><span>直接放在页面上的白底卡片</span><span id="surface-raised-end" aria-hidden>↗</span></span>
      </CardLink>
    </Card>
  </div>;
}

const accounts = ["马帮 TMS", "雅仓", "上马", "马帮", "香港仓", "欧洲仓", "日本仓", "美国仓"];
const views = ["任务", "工具"];
function Tables() {
  return <div className="gallery-tables">
    <Table label="文件检查结果">
      <thead><tr><th scope="col">文件</th><th scope="col" data-numeric>大小</th><th scope="col">状态</th></tr></thead>
      <tbody>
        <tr><td>库存.csv</td><td data-numeric>12 KB</td><td><Badge tone="success">完成</Badge></td></tr>
        <tr><td>库存调整.csv<small className="gallery-cell-note">文件中的部分记录缺少仓库名称，无法按仓库汇总库存。</small></td>
          <td data-numeric>1,240 KB</td><td><Badge tone="danger">失败</Badge></td></tr>
      </tbody>
    </Table>
    <Table label="仓库库存" minWidth={720}>
      <thead><tr><th scope="col">仓库</th><th scope="col">商品</th><th scope="col" data-numeric>可售</th>
        <th scope="col" data-numeric>预留</th><th scope="col" data-numeric>在途</th><th scope="col">更新时间</th></tr></thead>
      <tbody><tr><td>深圳</td><td>文件夹</td><td data-numeric>1,200</td><td data-numeric>38</td>
        <td data-numeric>540</td><td>12 月 4 日</td></tr></tbody>
    </Table>
    <Panel title="工具调用记录">
      <Table label="工具调用记录" stickyHeader maxHeight={180}>
        <thead><tr><th scope="col">工具</th><th scope="col" data-numeric>调用次数</th></tr></thead>
        <tbody>{Array.from({ length: 20 }, (_, i) => <tr key={i}><td>库存查询 {i + 1}</td>
          <td data-numeric>{(i + 1) * 12}</td></tr>)}</tbody>
      </Table>
    </Panel>
    <StreamingMarkdown text={"| 消息中的文件 | 格式 |\n| --- | --- |\n| 库存报告 | CSV |"} />
  </div>;
}

function TabSamples() {
  const [account, setAccount] = useState(accounts[0]!);
  const [view, setView] = useState(views[0]!);
  return <div className="gallery-tabs">
    <Tabs label="账户设置" value={account} onValueChange={setAccount} items={accounts.map((name, index) => ({
      id: name, label: name,
      adornment: index === 1 && <Tooltip content="有未保存的更改"><i className="desktop-settings-dirty-dot" role="img" aria-label="有未保存的更改" /></Tooltip>,
    }))}>
      {account}账户设置
    </Tabs>
    <ViewNav label="工作台" value={view} onSelect={setView} items={views.map(label => ({ id: label, label }))} />
    <p>{view}目录</p>
  </div>;
}

type SampleToast = { id: number; tone: "success" | "danger" | "neutral"; duration: number | null };
function Toasts() {
  const nextId = useRef(0);
  const [messages, setMessages] = useState<SampleToast[]>([]);
  const [dialog, setDialog] = useState(false);
  function add(tones: SampleToast["tone"][], duration: number | null = null) {
    const additions = tones.map(tone => ({ id: ++nextId.current, tone, duration }));
    setMessages(current => [...current, ...additions]);
  }
  return <div className="gallery-toasts">
    <Button id="toast-success" onClick={() => add(["success"])}>显示上传结果</Button>
    <Button id="toast-danger" onClick={() => add(["danger"])}>显示文件错误</Button>
    <Button id="toast-neutral" onClick={() => add(["neutral"])}>显示队列消息</Button>
    <Button id="toast-pair" onClick={() => add(["success", "neutral"], 900)}>同时显示两条短提示</Button>
    <Button id="toast-dialog" onClick={() => setDialog(true)}>打开保存对话框</Button>
    {dialog && <Dialog title="保存账户设置" onClose={() => setDialog(false)}
      footer={<Button id="toast-dialog-save" onClick={() => add(["success"])}>保存</Button>} />}
    {messages.map(({ id, tone, duration }) => <Toast key={id} tone={tone} duration={duration}
      onDismiss={() => setMessages(current => current.filter(item => item.id !== id))}>
      {tone === "success" ? "文件已上传" : tone === "neutral" ? "文件已加入队列" : <>
        导出目录中的库存调整明细无法打开。请展开错误详情查看文件路径和系统返回的原因。
        <ErrorDetails failure={{ operation: "open", kind: "permission_denied", diagnostic: "EACCES: /exports/库存调整明细/本周库存调整明细.xlsx" }} />
      </>}
    </Toast>)}
  </div>;
}

function FocusSamples() {
  const [client] = useState(() => new QueryClient());
  const formatMenu = useMenu();
  const [format, setFormat] = useState("CSV");
  const [range, setRange] = useState("week");
  const [dialog, setDialog] = useState(false);
  return <div className="gallery-focus">
    <Panel><div className="gallery-choice-row">
      <Button variant="primary">保存更改</Button><Button>取消</Button>
      <IconButton icon={Copy} label="复制" />
    </div></Panel>
    <div><Button variant="ghost">查看详情</Button></div>
    <Panel><Field label="工作区名称"><Input defaultValue="设计资料" /></Field>
      <Field label="语言"><Select><option>简体中文</option><option>English</option></Select></Field>
      <SelectButton {...formatMenu.triggerProps} aria-label="导出格式">{format}</SelectButton>
      <Menu {...formatMenu.menuProps} label="导出格式">{["CSV", "PDF"].map(name =>
        <MenuItemRadio key={name} checked={format === name} onSelect={() => setFormat(name)}>{name}</MenuItemRadio>)}</Menu></Panel>
    <div className="gallery-choice-row">
      <Checkbox>保留记录</Checkbox><Switch>提醒</Switch><CheckboxChip>周一</CheckboxChip>
      <SegmentedControl label="时间范围" value={range} onChange={setRange}
        options={[{ value: "week", label: "本周" }, { value: "month", label: "本月" }]} />
    </div>
    <QueryClientProvider client={client}><div className="conversation-compose-box conversation-chrome-theme">
      <UserQuestionCard request={{ request_id: "gallery-focus-" + theme, session_id: "gallery", turn_id: "turn", tool_call_id: "question",
        questions: [{ id: "format", question: "需要哪些导出格式？", multi_select: true, options: [{ label: "电子表格" }, { label: "文本" }] }] }} />
    </div></QueryClientProvider>
    <div className="gallery-focus-navigation desktop-window-frame">
      <NavigationRail label="主导航" activeSection="sessions" onNavigate={noAction} footer={null}
        items={[{ id: "sessions", label: "会话", icon: <FolderOpen /> }, { id: "workbench", label: "工作台", icon: <LayoutGrid /> }]} />
      <Navigation />
    </div>
    <TabSamples />
    <Card><CardLink onClick={noAction}>库存明细.csv</CardLink></Card>
    <BrowserToolbar url="https://example.test" enabled onAction={noAction} />
    <Table label="导出记录" minWidth={800}><thead><tr><th scope="col">文件</th></tr></thead><tbody><tr><td>库存.csv</td></tr></tbody></Table>
    <div><Button id="focus-dialog" onClick={() => setDialog(true)}>打开对话框</Button>
      {dialog && <Dialog title="导出记录" onClose={() => setDialog(false)} />}</div>
  </div>;
}

function Sample() {
  const [inspection, setInspection] = useState("移入组件或用 Tab 聚焦，查看浏览器的实际样式。");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const inspect = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest("input, select, textarea, .conversation-composer button, .reference-editor, .ui-card-link, .ui-panel, .ui-card, .ui-menu-item, .session-index-open, .tool-op-summary") : null;
      if (!target) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const style = getComputedStyle(target);
        const item = target.closest(".session-index-item, .ui-card");
        const text = target.querySelector(".tool-op-argument") ?? target;
        const states = [target.matches(":hover") && "悬停", target.matches(":focus-visible") && "焦点",
          target.matches(":disabled") && "禁用", target.getAttribute("aria-invalid") === "true" && "错误",
          item?.classList.contains("active") && "选中", target.getAttribute("aria-expanded") === "true" && "展开"].filter(Boolean);
        setInspection(`${states.join(" + ") || "默认"}\n背景  ${getComputedStyle(item ?? target, item?.matches(".ui-card:has(.ui-card-link)") ? "::before" : null).backgroundColor}\n文字  ${getComputedStyle(text).color}\n边框  ${style.borderColor}\n焦点  ${style.outline}\n阴影  ${style.boxShadow}\n透明度  ${style.opacity}`);
      }, 150);
    };
    document.addEventListener("pointerover", inspect);
    document.addEventListener("pointerout", inspect);
    document.addEventListener("focusin", inspect);
    document.addEventListener("focusout", inspect);
    document.addEventListener("click", inspect);
    // No parent frame can change production state; only report intrinsic height.
    const observer = new ResizeObserver(() => parent.postMessage({ type: "cds-gallery-height", theme, height: document.body.scrollHeight }, location.origin));
    observer.observe(ref.current!);
    return () => {
      observer.disconnect(); clearTimeout(timer);
      for (const name of ["pointerover", "pointerout", "focusin", "focusout", "click"]) document.removeEventListener(name, inspect);
    };
  }, []);
  return <I18nContext.Provider value={UI_TEXT.zh}><div ref={ref} className="sample-root">
    {initialFamily === "focus" ? <FocusSamples /> : initialFamily === "field" ? <Fields /> : initialFamily === "navigation" ? <Navigation />
      : initialFamily === "composer" ? <ComposerSample theme={theme} />
      : initialFamily === "conversation" ? <ConversationSample />
      : initialFamily === "menu" ? <Menus /> : initialFamily === "feedback" ? <Feedback />
      : initialFamily === "tabs" ? <TabSamples /> : initialFamily === "toast" ? <Toasts /> : initialFamily === "table" ? <Tables />
      : initialFamily === "surface" ? <Surfaces /> : initialFamily === "tooltip" ? <Tooltips /> : <Tools />}
    <details className="sample-inspector"><summary>查看当前计算样式</summary><pre>{inspection}</pre></details>
  </div></I18nContext.Provider>;
}

function Gallery() {
  const [family, setFamily] = useState<Family>(initialFamily);
  const [layout, setLayout] = useState("both");
  const [revision, setRevision] = useState(0);
  const [height, setHeight] = useState<Record<string, number>>({});
  const component = families.find(item => item.id === family)!;
  const sampleHeight = layout === "both" ? Math.max(height.light ?? 400, height.dark ?? 400) : height[layout] ?? 400;
  const light = useRef<HTMLIFrameElement>(null), dark = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin) return;
      const matchedTheme = event.source === light.current?.contentWindow ? "light" : event.source === dark.current?.contentWindow ? "dark" : null;
      if (matchedTheme && event.data?.type === "cds-gallery-height" && Number.isFinite(event.data.height)) {
        setHeight(value => ({ ...value, [matchedTheme]: Math.max(250, Math.min(2200, event.data.height + 4)) }));
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  const choose = (id: Family) => {
    setFamily(id); setHeight({}); setLayout("both");
    const url = new URL(location.href); url.searchParams.set("component", id); history.replaceState(null, "", url);
  };
  const frameUrl = (mode: string) => {
    const url = new URL(location.href);
    url.search = new URLSearchParams({ sample: "1", component: family, theme: mode, revision: String(revision) }).toString();
    return url.href;
  };
  return <main className="gallery-shell conversation-chrome-theme">
    <header className="gallery-header">
      <div><p className="gallery-context">LXE Agent / CDS 适配资料</p><h1>组件状态展示</h1>
        <p className="gallery-description">把亮暗主题放在一起，检查每一次悬停、选择与聚焦。</p></div>
    </header>
    <div className="gallery-toolbar">
      <nav aria-label="组件类别">{families.map(item => <button type="button" key={item.id} aria-current={family === item.id ? "page" : undefined}
        onClick={() => choose(item.id)}>{item.title}</button>)}</nav>
      <button type="button" className="gallery-reset" onClick={() => { setRevision(value => value + 1); setHeight({}); }}>重置样本</button>
    </div>
    <section className="gallery-explanation">
      <span className="gallery-reuse">{component.reuse}</span>
      <p>{component.instructions}</p>
      {(family === "composer" || family === "conversation") && <SegmentedControl label="主题对照" size="sm" value={layout} onChange={setLayout}
        options={[{ value: "both", label: "并排" }, { value: "light", label: "浅色" }, { value: "dark", label: "暗色" }]} />}
    </section>
    <div className="gallery-pair" key={`${family}-${revision}`}>
      {["light", "dark"].map(mode => <section key={mode} hidden={layout !== "both" && layout !== mode} className={`gallery-pane pane-${mode}`}>
        <h2>{mode === "light" ? "浅色" : "暗色"}<small>独立主题作用域</small></h2>
        <iframe ref={mode === "light" ? light : dark} title={`${component.title} · ${mode === "light" ? "浅色" : "暗色"}`}
          src={frameUrl(mode)} style={{ height: sampleHeight }} />
      </section>)}
    </div>
    <footer className="gallery-footer">
      <p>样本全部使用本地示例数据。状态与证据对照见 docs/design/cds/current-adaptation.md。</p></footer>
  </main>;
}
createRoot(document.getElementById("root")!).render(sample ? <Sample /> : <Gallery />);
