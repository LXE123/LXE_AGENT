import { EmptyState, LoadingState } from "../../shared/ui/feedback";
import { useUiText } from "../../shared/i18n";
import { Field, Input, Select, Textarea } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { Dialog } from "../../shared/ui/dialog";
import { Button, IconButton } from "../../shared/ui/button";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ICON } from "../../shared/icon-size";
import { AutomationResumeDialog } from "./AutomationResumeDialog";
import { Clock3, Plus, Play, Pause, Pencil, Trash2, ArrowUpRight, ChevronDown } from "lucide-react";
import type { Automation, AutomationDefinition, AutomationRunView, SessionPayload } from "@lxe/desktop-protocol";
import { DEFAULT_PERMISSION_MODE, type PermissionMode } from "@lxe/protocol/permissions";
import { FullAccessConfirmation, permissionOptions } from "../sessions/permissions";
import { automationActions } from "../../api/automation-actions";
import { sessionActions } from "../../api/session-actions";
import { queryError, useCurrentModelQuery, useModelsQuery, useSessionWorkspacesQuery } from "../../api/queries";
import { buildSchedule, newScheduleDraft, scheduleDraft, scheduleLabel } from "./form";
import { ScheduleFields, ScheduleAdvanced } from "./ScheduleFields";
import "./theme.css";

const statuses = { active: "已启用", paused: "已暂停", finished: "计划已结束", deleted: "已删除" };
const states: Record<AutomationRunView["execution_state"], string> = { queued: "等待执行", running: "执行中", stopping: "正在停止", waiting_input: "等待回答", waiting_approval: "等待审批", completed: "已完成", cancelled: "已停止", error: "执行失败", unknown: "状态待确认" };
const date = (at: number | null, zone: string) => at === null ? "—" : new Intl.DateTimeFormat("zh-CN", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(at);

export function AutomationsPage({ ready, onOpenSession, defaultWorkspaceId }: { ready: boolean; defaultWorkspaceId?: string | null; onOpenSession(session: SessionPayload, turnId: string): Promise<void> }) {
  const copy = useUiText().automations;
  const client = useQueryClient();
  const [selected, select] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [editor, setEditor] = useState<Automation | "new" | null>(null);
  const [resuming, setResuming] = useState<Automation | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const query = useQuery({ queryKey: ["automations", "list"], queryFn: () => automationActions.list(), refetchInterval: 15_000 });
  const items = query.data?.items ?? [];
  const empty = query.isSuccess && items.length === 0;
  const visible = items.filter(item => (filter === "all" || item.status === filter) && `${item.name} ${item.prompt}`.toLowerCase().includes(search.toLowerCase()));
  const task = visible.find(item => item.id === selected) ?? visible[0];
  const runs = useQuery({ queryKey: ["automations", "runs", task?.id], queryFn: () => automationActions.runs(task!.id), enabled: ready && !!task, refetchInterval: 5_000 });
  const refresh = () => client.invalidateQueries({ queryKey: ["automations"] });
  async function act(action: () => Promise<unknown>) {
    setPending(true); setError("");
    try { await action(); await refresh(); } catch (cause) { setError(queryError(cause)); } finally { setPending(false); }
  }
  function toggleStatus(task: Automation) {
    if (task.status === "paused" && task.schedule.kind === "once" && task.schedule.at <= Date.now()) {
      setError(""); setResuming(task);
      return;
    }
    void act(() => automationActions.status(task.id, task.version, task.status === "active" ? "paused" : "active"));
  }
  return <section className="automations-page">
    <header className="automations-header"><h1>定时任务</h1>{!empty && <Button icon={Plus} className="automation-create" disabled={!ready} aria-describedby={!ready ? "automation-availability" : undefined} onClick={() => setEditor("new")}>{copy.create}</Button>}</header>
    {!ready && <Notice id="automation-availability" tone="neutral">Agent 尚未就绪，恢复连接后继续调度。应用退出期间不会执行任务。</Notice>}
    {(error || query.error) && <Notice tone="danger">{error || queryError(query.error)}</Notice>}
    {empty ? <EmptyState className="automation-empty-start" icon={Clock3} title={copy.empty} action={
      <Button variant="primary" size="lg" icon={Plus} className="automation-create automation-primary" disabled={!ready} aria-describedby={!ready ? "automation-availability" : undefined} onClick={() => setEditor("new")}>{copy.create}</Button>
    }>{copy.emptyHint}</EmptyState>
    : !items.length ? (query.isPending ? <LoadingState>{copy.loading}</LoadingState> : null)
    : <div className="automations-body"><aside className="automations-list" aria-label="任务列表">
      <Input aria-label="搜索定时任务" placeholder="搜索任务" value={search} onChange={event => { setSearch(event.target.value); setDeleting(false); }} />
      <Select className="automation-status-filter" aria-label="任务状态筛选" value={filter} onChange={event => { setFilter(event.target.value); setDeleting(false); }}><option value="all">全部任务</option><option value="active">已启用</option><option value="paused">已暂停</option><option value="finished">计划已结束</option></Select>
      {query.isPending ? <LoadingState layout="inline" /> : visible.map(item => <button key={item.id} className={`automation-row ${task?.id === item.id ? "selected" : ""}`} aria-pressed={task?.id === item.id} onClick={() => { select(item.id); setDeleting(false); setError(""); }}><span><strong>{item.name}</strong><small>{statuses[item.status]}</small></span><span className="automation-row-time">{item.status === "active" ? date(item.next_run_at, item.timezone) : item.target.mode === "reuse" ? "沿用对话" : "每次新建对话"}</span></button>)}
      {!visible.length && <EmptyState layout="inline">{copy.noMatches}</EmptyState>}
    </aside><div className="automation-detail">
      {task ? <>
        <div className="automation-detail-heading"><div><span className="automation-eyebrow">{task.target.mode === "reuse" ? "沿用对话" : "每次新建对话"} · {statuses[task.status]}</span><h2>{task.name}</h2></div><IconButton variant="secondary" size="lg" icon={Pencil} label="编辑任务" disabled={!ready || pending} onClick={() => setEditor(task)} /></div>
        <div className="automation-next"><Clock3 size={ICON.lg}/><div><small>{task.status === "active" ? "下次运行" : "计划时间"}</small><strong>{date(task.next_run_at, task.timezone)}</strong><span>{task.timezone} · {scheduleLabel(task)}</span></div></div>
        {task.blocked_reason && <Notice tone="warning">{task.blocked_reason}</Notice>}
        <p className="automation-prompt">{task.prompt}</p>
        <p id="automation-action-status" className="automation-muted" role="status">{pending ? "正在处理，请稍候…" : task.status === "finished" ? "计划已结束，编辑时间后可重新启用。" : ""}</p>
        <div className="automation-actions" aria-describedby="automation-action-status"><Button size="lg" icon={Play} disabled={!ready || pending || task.status === "finished"} onClick={() => void act(async () => { const run = await automationActions.run(task.id); if (run.error) throw new Error(run.error); })}>立即运行</Button>
          <Button size="lg" icon={Pause} disabled={!ready || pending || task.status === "finished"} onClick={() => toggleStatus(task)}>{task.status === "active" ? "暂停计划" : "恢复计划"}</Button>
          <IconButton variant="secondary" size="lg" icon={Trash2} label="删除任务" disabled={pending} onClick={() => setDeleting(true)} /></div>
        {deleting && <Notice tone="warning" title="删除此计划？" action={<>
          <Button variant="danger" size="lg" className="automation-danger" disabled={pending} onClick={() => void act(async () => { await automationActions.delete(task.id, task.version); setDeleting(false); })}>删除计划</Button>
          <Button size="lg" onClick={() => setDeleting(false)}>取消</Button>
        </>}>已有对话和运行记录会保留。</Notice>}
        <h3>运行记录</h3><p className="automation-muted">结果保存在对话中。停止本次执行不影响后续计划；暂停计划不会停止已启动的执行。</p>
        {runs.error && <Notice tone="danger">{queryError(runs.error)}</Notice>}
        {runs.isLoading && <LoadingState layout="inline">{copy.loadingRuns}</LoadingState>}
        {ready && !runs.isPending && !runs.error && !runs.data?.items.length && <EmptyState layout="inline">{copy.noRuns}</EmptyState>}
        <ol className="automation-runs">{runs.data?.items.map(run => <li key={run.id}><div><strong>{run.dispatch_state === "failed" ? "未能启动" : states[run.execution_state]}</strong><span>{date(run.created_at, run.definition.timezone)} · {run.trigger === "manual" ? "手动运行" : "按计划运行"}</span>{(run.error || run.execution_error) && <Notice tone="danger" role="none">{run.error || run.execution_error}</Notice>}</div><div className="automation-actions">
          {["running", "waiting_input", "waiting_approval"].includes(run.execution_state) && <Button size="lg" disabled={!ready || pending} onClick={() => void act(() => sessionActions.stop(run.session_id, run.turn_id))}>停止本次执行</Button>}
          <Button size="lg" trailingIcon={ArrowUpRight} disabled={!ready || pending} onClick={() => void act(async () => { const detail = await sessionActions.detail({ session_id: run.session_id, message_limit: 1 }); await onOpenSession(detail.session, run.turn_id); })}>打开对话</Button>
        </div></li>)}</ol>
      </> : <EmptyState title={copy.noMatches}>{copy.filterHint}</EmptyState>}
    </div></div>}
    {resuming && <AutomationResumeDialog key={resuming.id} task={resuming} onClose={() => { setResuming(null); void refresh(); }} onSaved={async () => { setResuming(null); await refresh(); }}/>}
    {editor && <AutomationEditor defaultWorkspaceId={defaultWorkspaceId} key={editor === "new" ? "new" : editor.id} task={editor === "new" ? undefined : editor} onClose={() => setEditor(null)} onSaved={async task => { select(task.id); setSearch(""); setFilter("all"); setEditor(null); await refresh(); }}/>}
  </section>;
}

function AutomationEditor({ task, onClose, onSaved, defaultWorkspaceId }: { task?: Automation; defaultWorkspaceId?: string | null; onClose(): void; onSaved(task: Automation): Promise<void> }) {
  const permissionText = useUiText().permissions;
  const [name, setName] = useState(task?.name ?? "");
  const [prompt, setPrompt] = useState(task?.prompt ?? "");
  const [mode, setMode] = useState<"new" | "reuse">(task?.target.mode ?? "new");
  const [workspace, setWorkspace] = useState(task?.target.mode === "new" ? task.target.workspace_id : defaultWorkspaceId ?? "");
  const [session, setSession] = useState(task?.target.mode === "reuse" ? task.target.session_id : "");
  const [advanced, setAdvanced] = useState(false);
  const [workspaceInBasics] = useState(!task && !defaultWorkspaceId);
  const [sessionSearch, setSessionSearch] = useState("");
  const [model, setModel] = useState(task?.target.mode === "new" && task.target.model ? JSON.stringify(task.target.model) : "");
  const [effort, setEffort] = useState(task?.target.mode === "new" ? task.target.effort ?? "" : "");
  const [permission, setPermission] = useState<PermissionMode>((task?.target.mode === "new" ? task.target.permission_mode : undefined) ?? DEFAULT_PERMISSION_MODE);
  const [confirmFullAccess, setConfirmFullAccess] = useState(false);
  const [zone, setZone] = useState(task?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [initialSchedule] = useState(() => task ? scheduleDraft(task) : newScheduleDraft(zone));
  const [schedule, setSchedule] = useState(initialSchedule);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ times: number[]; jitter_seconds: number }>();
  const workspaces = useSessionWorkspacesQuery();
  const models = useModelsQuery();
  const currentModel = useCurrentModelQuery(mode === "new" || !!session, mode === "reuse" ? session : undefined);
  const chosen = model ? JSON.parse(model) as { provider: string; model: string; credential_source: string } : undefined;
  const selectedModel = chosen ? models.data?.items.find(item => item.provider === chosen.provider && item.credential_source === chosen.credential_source)?.model_options.find(item => item.model === chosen.model) : currentModel.data;
  const levels = selectedModel?.thinking_levels ?? [];
  const effortLabel = (level: string) => selectedModel?.thinking_level_labels[level] || ({ off: "关闭", low: "低", medium: "中", high: "高", max: "最高" } as Record<string, string>)[level] || level;
  const sessions = useQuery({ queryKey: ["automations", "sessions", sessionSearch], queryFn: () => automationActions.sessions(sessionSearch), enabled: mode === "reuse" });
  function definition(): AutomationDefinition {
    if (mode === "new" && !workspace) { setAdvanced(true); throw new Error("请选择任务工作区。"); }
    if (mode === "reuse" && !session) { setAdvanced(true); throw new Error("请选择要沿用的对话。"); }
    if (mode === "new" && effort && !levels.includes(effort)) { setAdvanced(true); throw new Error("请选择当前模型支持的思考强度。"); }
    return { name, prompt, timezone: zone, target: mode === "reuse" ? { mode, session_id: session } : {
      mode, workspace_id: workspace, ...(effort ? { effort } : {}), ...(model ? { model: JSON.parse(model) } : {}),
      ...(permission !== DEFAULT_PERMISSION_MODE ? { permission_mode: permission } : {}),
    },
      // Preserve anchors, seconds and conditions exactly when only task content changes.
      schedule: task && schedule === initialSchedule && zone === task.timezone ? task.schedule : buildSchedule(schedule, zone) };
  }
  async function submit(previewOnly: boolean) {
    setError(""); setSaving(true);
    try {
      if (previewOnly) setPreview(await automationActions.preview(definition()));
      else await onSaved(await automationActions.save({ definition: definition(), ...(task ? { id: task.id, version: task.version } : {}) }));
    } catch (cause) { setError(queryError(cause)); } finally { setSaving(false); }
  }
  const workspaceField = <label className="automation-schedule-row"><span>工作区</span><Select name="workspace" required value={workspace} onChange={event => setWorkspace(event.target.value)}><option value="">{workspaces.data?.items.length ? "选择工作区" : "请先在对话页添加工作区"}</option>{workspaces.data?.items.map(item => <option key={item.workspace_id} value={item.workspace_id}>{item.display_name || item.directory}</option>)}</Select></label>;
  const options = sessions.data?.items.filter(item => item.source_summary.platform === "desktop") ?? [];
  return <Dialog size="md" className="automation-editor" onClose={onClose} busy={saving}
    title={task ? "编辑任务" : "新建定时任务"} closeLabel="关闭"
    form={{ onSubmit: event => { event.preventDefault(); void submit(false); }, onChange: () => setPreview(undefined) }}
    footerStart={<Button size="lg" disabled={saving} onClick={event => { if (event.currentTarget.form?.reportValidity()) void submit(true); }}>预览时间</Button>}
    footer={<>
      <Button size="lg" disabled={saving} onClick={onClose}>取消</Button>
      <Button variant="primary" size="lg" className="automation-primary" disabled={saving} type="submit">{saving ? "处理中…" : "保存任务"}</Button>
    </>}>
    <fieldset className="automation-editor-fields" disabled={saving} aria-label="任务配置">
      <Field className="automation-editor-field" label="任务名称" optional><Input name="name" maxLength={120} value={name} onChange={event => setName(event.target.value)} placeholder="留空后根据任务内容自动生成"/></Field>
      <Field className="automation-editor-field" label="任务提示词"><Textarea name="prompt" required rows={4} maxLength={32768} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="告诉 Agent 要做什么，以及你希望得到的结果。"/></Field>
      <ScheduleFields value={schedule} zone={zone} onChange={value => { setSchedule(value); setPreview(undefined); }}/>
      {workspaceInBasics && mode === "new" && <div className="automation-basic-workspace">{workspaceField}</div>}
      <button type="button" className="automation-advanced-toggle" aria-expanded={advanced} aria-controls="automation-advanced" onClick={() => setAdvanced(!advanced)}>高级选项<ChevronDown size={ICON.xs}/></button>
      {advanced && <div id="automation-advanced" className="automation-advanced">
        <label className="automation-schedule-row"><span>对话方式</span><Select name="conversation" value={mode} onChange={event => setMode(event.target.value as "new" | "reuse")}><option value="new">每次新建对话</option><option value="reuse">沿用已有对话</option></Select></label>
        {mode === "new" ? <>
          {!workspaceInBasics && workspaceField}
          <label className="automation-schedule-row"><span>模型</span><Select name="model" value={model} onChange={event => { setModel(event.target.value); setEffort(""); }}><option value="">默认模型</option>{models.data?.items.flatMap(provider => provider.model_options.map(option => { const value = JSON.stringify({ provider: provider.provider, model: option.model, credential_source: provider.credential_source }); return <option key={value} value={value} disabled={!provider.selectable}>{provider.label} · {option.display_name ?? option.model}</option>; }))}</Select></label>
          <label className="automation-schedule-row"><span>思考强度</span><Select name="effort" value={effort} disabled={!levels.length && !effort} onChange={event => setEffort(event.target.value)}><option value="">{!selectedModel ? "正在读取模型设置…" : !levels.length ? selectedModel.capabilities.supports_thinking ? "由模型管理" : "不支持思考" : "跟随模型设置"}</option>{effort && !levels.includes(effort) && <option value={effort} disabled>{effort}（不可用，请重新选择）</option>}{levels.map(level => <option key={level} value={level}>{effortLabel(level)}</option>)}</Select></label>
          <div className="automation-schedule-row">
            <label htmlFor="automation-permission">权限</label>
            <div>
              <Select id="automation-permission" name="permission" value={permission} aria-describedby="automation-permission-description" onChange={event => {
                const next = event.target.value as PermissionMode;
                if (next === "danger-full-access") setConfirmFullAccess(true);
                else setPermission(next);
              }}>
                {Object.entries(permissionOptions).map(([mode, option]) =>
                  <option key={mode} value={mode} title={permissionText[option.description]}>{option.label}</option>)}
              </Select>
              <small id="automation-permission-description" className="automation-muted">{permissionText[permissionOptions[permission].description]}</small>
            </div>
          </div>
        </> : <>
          <label className="automation-schedule-row"><span>查找对话</span><Input value={sessionSearch} onChange={event => setSessionSearch(event.target.value)} placeholder="输入对话标题"/></label>
          <label className="automation-schedule-row"><span>绑定对话</span><Select name="session" required value={session} onChange={event => setSession(event.target.value)}><option value="">选择桌面对话</option>{session && !options.some(item => item.session_id === session) && <option value={session}>{session}</option>}{options.map(item => <option value={item.session_id} key={item.session_id}>{item.title || item.session_id}</option>)}</Select></label>
          <p className="automation-schedule-row automation-muted">模型、思考强度和权限沿用该对话的设置。</p>
        </>}
        <ScheduleAdvanced value={schedule} zone={zone} onChange={value => { setSchedule(value); setPreview(undefined); }} onZoneChange={value => { setZone(value); setPreview(undefined); }}/>
      </div>}
    </fieldset>
    {(error || workspaces.error || models.error || currentModel.error || sessions.error) && <Notice tone="danger">{error || queryError(workspaces.error || models.error || currentModel.error || sessions.error)}</Notice>}
    {preview && <Notice tone="neutral" title="接下来的计划时间">{preview.times.map(time => <div key={time}>{date(time, zone)}</div>)}{preview.jitter_seconds > 0 && <small>实际触发会错开约 ±{preview.jitter_seconds} 秒，以分散同时间任务。</small>}</Notice>}
    <p className="automation-muted automation-editor-note">应用保持运行时，任务会按所选时区执行。</p>
    {saving && <p className="automation-muted" role="status">正在处理，请稍候…</p>}
    {confirmFullAccess && <FullAccessConfirmation pending={saving} ready={!saving} error="" onCancel={() => setConfirmFullAccess(false)}
      onConfirm={() => { setPermission("danger-full-access"); setConfirmFullAccess(false); }} />}
  </Dialog>;
}
