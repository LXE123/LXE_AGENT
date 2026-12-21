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
import type { Automation, AutomationDefinition, SessionPayload } from "@lxe/desktop-protocol";
import { DEFAULT_PERMISSION_MODE, type PermissionMode } from "@lxe/protocol/permissions";
import { FullAccessConfirmation, permissionOptions } from "../sessions/permissions";
import { automationActions } from "../../api/automation-actions";
import { sessionActions } from "../../api/session-actions";
import { queryError, useCurrentModelQuery, useModelsQuery, useSessionWorkspacesQuery } from "../../api/queries";
import { buildSchedule, newScheduleDraft, scheduleDraft, scheduleLabel, ScheduleValidationError } from "./form";
import { ScheduleFields, ScheduleAdvanced } from "./ScheduleFields";
import "./theme.css";

const automationListKey = ["automations", "list"] as const;
const date = (at: number | null, zone: string, locale: string) => at === null ? "—" : new Intl.DateTimeFormat(locale, { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(at);

export function AutomationsPage({ ready, onOpenSession, defaultWorkspaceId }: { ready: boolean; defaultWorkspaceId?: string | null; onOpenSession(session: SessionPayload, turnId: string): Promise<void> }) {
  const { automations: copy, common, nav } = useUiText();
  const client = useQueryClient();
  const [selected, select] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [editor, setEditor] = useState<Automation | "new" | null>(null);
  const [resuming, setResuming] = useState<Automation | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const query = useQuery({ queryKey: automationListKey, queryFn: () => automationActions.list(), refetchInterval: 15_000 });
  const items = query.data?.items ?? [];
  const empty = query.isSuccess && items.length === 0;
  const visible = items.filter(item => (filter === "all" || item.status === filter) && `${item.name} ${item.prompt}`.toLowerCase().includes(search.toLowerCase()));
  const task = visible.find(item => item.id === selected) ?? visible[0];
  const runs = useQuery({ queryKey: ["automations", "runs", task?.id], queryFn: () => automationActions.runs(task!.id), enabled: ready && !!task, refetchInterval: 5_000 });
  const refresh = () => client.invalidateQueries({ queryKey: ["automations"] });
  async function onSaved(saved: Automation) {
    // A poll started before the save must not restore the previous selection or version.
    await client.cancelQueries({ queryKey: automationListKey });
    client.setQueryData<typeof query.data>(automationListKey, current => ({
      items: [saved, ...(current?.items ?? []).filter(item => item.id !== saved.id)],
    }));
    select(saved.id);
    setSearch("");
    setFilter("all");
    setDeleting(false);
    setError("");
    setEditor(null);
    await refresh();
  }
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
    <header className="automations-header"><h1>{nav.automations}</h1>{!empty && <Button icon={Plus} className="automation-create" disabled={!ready} aria-describedby={!ready ? "automation-availability" : undefined} onClick={() => setEditor("new")}>{copy.create}</Button>}</header>
    {!ready && <Notice id="automation-availability" tone="neutral">{copy.offline}</Notice>}
    {(error || query.error) && <Notice tone="danger">{error || queryError(query.error)}</Notice>}
    {empty ? <EmptyState className="automation-empty-start" icon={Clock3} title={copy.empty} action={
      <Button variant="primary" size="lg" icon={Plus} className="automation-create automation-primary" disabled={!ready} aria-describedby={!ready ? "automation-availability" : undefined} onClick={() => setEditor("new")}>{copy.create}</Button>
    }>{copy.emptyHint}</EmptyState>
    : !items.length ? (query.isPending ? <LoadingState>{copy.loading}</LoadingState> : null)
    : <div className="automations-body"><aside className="automations-list" aria-label={copy.taskList}>
      <Input aria-label={copy.search} placeholder={copy.searchPlaceholder} value={search} onChange={event => { setSearch(event.target.value); setDeleting(false); }} />
      <Select className="automation-status-filter" aria-label={copy.filterStatus} value={filter} onChange={event => { setFilter(event.target.value); setDeleting(false); }}><option value="all">{copy.allTasks}</option><option value="active">{copy.statuses.active}</option><option value="paused">{copy.statuses.paused}</option><option value="finished">{copy.statuses.finished}</option></Select>
      {query.isPending ? <LoadingState layout="inline" /> : visible.map(item => <button key={item.id} className={`automation-row ${task?.id === item.id ? "selected" : ""}`} aria-pressed={task?.id === item.id} onClick={() => { select(item.id); setDeleting(false); setError(""); }}><span><strong>{item.name}</strong><small>{copy.statuses[item.status]}</small></span><span className="automation-row-time">{item.status === "active" ? date(item.next_run_at, item.timezone, common.locale) : item.target.mode === "reuse" ? copy.reuseChat : copy.newChat}</span></button>)}
      {!visible.length && <EmptyState layout="inline">{copy.noMatches}</EmptyState>}
    </aside><div className="automation-detail">
      {task ? <>
        <div className="automation-detail-heading"><div><span className="automation-eyebrow">{task.target.mode === "reuse" ? copy.reuseChat : copy.newChat} · {copy.statuses[task.status]}</span><h2>{task.name}</h2></div><IconButton variant="secondary" size="lg" icon={Pencil} label={copy.editTask} disabled={!ready || pending} onClick={() => setEditor(task)} /></div>
        <div className="automation-next"><Clock3 size={ICON.lg}/><div><small>{task.status === "active" ? copy.nextRun : copy.scheduledTime}</small><strong>{date(task.next_run_at, task.timezone, common.locale)}</strong><span>{task.timezone} · {scheduleLabel(task, copy.schedule)}</span></div></div>
        {task.blocked_reason && <Notice tone="warning">{task.blocked_reason}</Notice>}
        <p className="automation-prompt">{task.prompt}</p>
        <p id="automation-action-status" className="automation-muted" role="status">{pending ? copy.working : task.status === "finished" ? copy.finishedHint : ""}</p>
        <div className="automation-actions" aria-describedby="automation-action-status"><Button size="lg" icon={Play} disabled={!ready || pending || task.status === "finished"} onClick={() => void act(async () => { const run = await automationActions.run(task.id); if (run.error) throw new Error(run.error); })}>{copy.runNow}</Button>
          <Button size="lg" icon={Pause} disabled={!ready || pending || task.status === "finished"} onClick={() => toggleStatus(task)}>{task.status === "active" ? copy.pause : copy.resume}</Button>
          <IconButton variant="danger-soft" size="lg" icon={Trash2} label={copy.deleteTask} disabled={pending} onClick={() => setDeleting(true)} /></div>
        {deleting && <Notice tone="warning" title={copy.deleteTitle} action={<>
          <Button variant="danger" size="lg" className="automation-danger" disabled={pending} onClick={() => void act(async () => { await automationActions.delete(task.id, task.version); setDeleting(false); })}>{copy.deleteSchedule}</Button>
          <Button size="lg" onClick={() => setDeleting(false)}>{copy.cancel}</Button>
        </>}>{copy.deleteHint}</Notice>}
        <h3>{copy.runHistory}</h3><p className="automation-muted">{copy.runHistoryHint}</p>
        {runs.error && <Notice tone="danger">{queryError(runs.error)}</Notice>}
        {runs.isLoading && <LoadingState layout="inline">{copy.loadingRuns}</LoadingState>}
        {ready && !runs.isPending && !runs.error && !runs.data?.items.length && <EmptyState layout="inline">{copy.noRuns}</EmptyState>}
        <ol className="automation-runs">{runs.data?.items.map(run => <li key={run.id}><div><strong>{run.dispatch_state === "failed" ? copy.failedToStart : copy.states[run.execution_state]}</strong><span>{date(run.created_at, run.definition.timezone, common.locale)} · {run.trigger === "manual" ? copy.manualRun : copy.scheduledRun}</span>{(run.error || run.execution_error) && <Notice tone="danger" role="none">{run.error || run.execution_error}</Notice>}</div><div className="automation-actions">
          {["running", "waiting_input", "waiting_approval"].includes(run.execution_state) && <Button size="lg" disabled={!ready || pending} onClick={() => void act(() => sessionActions.stop(run.session_id, run.turn_id))}>{copy.stopRun}</Button>}
          <Button size="lg" trailingIcon={ArrowUpRight} disabled={!ready || pending} onClick={() => void act(async () => { const detail = await sessionActions.detail({ session_id: run.session_id, message_limit: 1 }); await onOpenSession(detail.session, run.turn_id); })}>{copy.openChat}</Button>
        </div></li>)}</ol>
      </> : <EmptyState title={copy.noMatches}>{copy.filterHint}</EmptyState>}
    </div></div>}
    {resuming && <AutomationResumeDialog key={resuming.id} task={resuming} onClose={() => { setResuming(null); void refresh(); }} onSaved={async () => { setResuming(null); await refresh(); }}/>}
    {editor && <AutomationEditor defaultWorkspaceId={defaultWorkspaceId} key={editor === "new" ? "new" : editor.id} task={editor === "new" ? undefined : editor} onClose={() => setEditor(null)} onSaved={onSaved}/>}
  </section>;
}

function AutomationEditor({ task, onClose, onSaved, defaultWorkspaceId }: { task?: Automation; defaultWorkspaceId?: string | null; onClose(): void; onSaved(task: Automation): Promise<void> }) {
  const t = useUiText();
  const copy = t.automations, editor = copy.editor;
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
  const effortLabel = (level: string) => editor.effortLabel(level, selectedModel?.thinking_level_labels[level]);
  const sessions = useQuery({ queryKey: ["automations", "sessions", sessionSearch], queryFn: () => automationActions.sessions(sessionSearch), enabled: mode === "reuse" });
  function definition(): AutomationDefinition {
    if (mode === "new" && !workspace) { setAdvanced(true); throw new Error(editor.requireWorkspace); }
    if (mode === "reuse" && !session) { setAdvanced(true); throw new Error(editor.requireChat); }
    if (mode === "new" && effort && !levels.includes(effort)) { setAdvanced(true); throw new Error(editor.requireEffort); }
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
    } catch (cause) {
      if (cause instanceof ScheduleValidationError) {
        const { issue } = cause;
        setError("min" in issue ? copy.validation[issue.code](issue.min, issue.max) : copy.validation[issue.code]);
      } else {
        setError(queryError(cause));
      }
    } finally { setSaving(false); }
  }
  const workspaceField = <label className="automation-schedule-row"><span>{t.composerReferences.workspace}</span><Select name="workspace" required value={workspace} onChange={event => setWorkspace(event.target.value)}><option value="">{workspaces.data?.items.length ? t.workspaces.choose : editor.addWorkspace}</option>{workspaces.data?.items.map(item => <option key={item.workspace_id} value={item.workspace_id}>{item.display_name || item.directory}</option>)}</Select></label>;
  const options = sessions.data?.items.filter(item => item.source_summary.platform === "desktop") ?? [];
  return <Dialog size="md" className="automation-editor" onClose={onClose} busy={saving}
    title={task ? copy.editTask : editor.newTask}
    form={{ onSubmit: event => { event.preventDefault(); void submit(false); }, onChange: () => setPreview(undefined) }}
    footerStart={<Button size="lg" disabled={saving} onClick={event => { if (event.currentTarget.form?.reportValidity()) void submit(true); }}>{editor.preview}</Button>}
    footer={<>
      <Button size="lg" disabled={saving} onClick={onClose}>{copy.cancel}</Button>
      <Button variant="primary" size="lg" className="automation-primary" disabled={saving} type="submit">{saving ? editor.saving : editor.save}</Button>
    </>}>
    <fieldset className="automation-editor-fields" disabled={saving} aria-label={editor.configuration}>
      <Field className="automation-editor-field" label={editor.name} optional><Input name="name" maxLength={120} value={name} onChange={event => setName(event.target.value)} placeholder={editor.namePlaceholder}/></Field>
      <Field className="automation-editor-field" label={editor.prompt}><Textarea name="prompt" required rows={4} maxLength={32768} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder={editor.promptPlaceholder}/></Field>
      <ScheduleFields value={schedule} zone={zone} onChange={value => { setSchedule(value); setPreview(undefined); }}/>
      {workspaceInBasics && mode === "new" && <div className="automation-basic-workspace">{workspaceField}</div>}
      <button type="button" className="automation-advanced-toggle" aria-expanded={advanced} aria-controls="automation-advanced" onClick={() => setAdvanced(!advanced)}>{editor.advanced}<ChevronDown size={ICON.xs}/></button>
      {advanced && <div id="automation-advanced" className="automation-advanced">
        <label className="automation-schedule-row"><span>{editor.conversation}</span><Select name="conversation" value={mode} onChange={event => setMode(event.target.value as "new" | "reuse")}><option value="new">{copy.newChat}</option><option value="reuse">{editor.reuseExisting}</option></Select></label>
        {mode === "new" ? <>
          {!workspaceInBasics && workspaceField}
          <label className="automation-schedule-row"><span>{t.models.model}</span><Select name="model" value={model} onChange={event => { setModel(event.target.value); setEffort(""); }}><option value="">{editor.defaultModel}</option>{models.data?.items.flatMap(provider => provider.model_options.map(option => { const value = JSON.stringify({ provider: provider.provider, model: option.model, credential_source: provider.credential_source }); return <option key={value} value={value} disabled={!provider.selectable}>{provider.label} · {option.display_name ?? option.model}</option>; }))}</Select></label>
          <label className="automation-schedule-row"><span>{t.models.thinkingEffort}</span><Select name="effort" value={effort} disabled={!levels.length && !effort} onChange={event => setEffort(event.target.value)}><option value="">{!selectedModel ? editor.loadingModel : !levels.length ? selectedModel.capabilities.supports_thinking ? editor.managedEffort : editor.unsupportedEffort : editor.defaultEffort}</option>{effort && !levels.includes(effort) && <option value={effort} disabled>{editor.unavailableEffort(effort)}</option>}{levels.map(level => <option key={level} value={level}>{effortLabel(level)}</option>)}</Select></label>
          <div className="automation-schedule-row">
            <label htmlFor="automation-permission">{editor.permission}</label>
            <div>
              <Select id="automation-permission" name="permission" value={permission} aria-describedby="automation-permission-description" onChange={event => {
                const next = event.target.value as PermissionMode;
                if (next === "danger-full-access") setConfirmFullAccess(true);
                else setPermission(next);
              }}>
                {Object.entries(permissionOptions).map(([mode, option]) =>
                  <option key={mode} value={mode} title={t.permissions[option.description]}>{option.label}</option>)}
              </Select>
              <small id="automation-permission-description" className="automation-muted">{t.permissions[permissionOptions[permission].description]}</small>
            </div>
          </div>
        </> : <>
          <label className="automation-schedule-row"><span>{editor.findChat}</span><Input value={sessionSearch} onChange={event => setSessionSearch(event.target.value)} placeholder={editor.searchChat}/></label>
          <label className="automation-schedule-row"><span>{editor.linkedChat}</span><Select name="session" required value={session} onChange={event => setSession(event.target.value)}><option value="">{editor.chooseChat}</option>{session && !options.some(item => item.session_id === session) && <option value={session}>{session}</option>}{options.map(item => <option value={item.session_id} key={item.session_id}>{item.title || item.session_id}</option>)}</Select></label>
          <p className="automation-schedule-row automation-muted">{editor.reuseHint}</p>
        </>}
        <ScheduleAdvanced value={schedule} zone={zone} onChange={value => { setSchedule(value); setPreview(undefined); }} onZoneChange={value => { setZone(value); setPreview(undefined); }}/>
      </div>}
    </fieldset>
    {(error || workspaces.error || models.error || currentModel.error || sessions.error) && <Notice tone="danger">{error || queryError(workspaces.error || models.error || currentModel.error || sessions.error)}</Notice>}
    {preview && <Notice tone="neutral" title={editor.upcoming}>{preview.times.map(time => <div key={time}>{date(time, zone, t.common.locale)}</div>)}{preview.jitter_seconds > 0 && <small>{editor.jitter(preview.jitter_seconds)}</small>}</Notice>}
    <p className="automation-muted automation-editor-note">{editor.runningHint}</p>
    {saving && <p className="automation-muted" role="status">{copy.working}</p>}
    {confirmFullAccess && <FullAccessConfirmation pending={saving} ready={!saving} error="" onCancel={() => setConfirmFullAccess(false)}
      onConfirm={() => { setPermission("danger-full-access"); setConfirmFullAccess(false); }} />}
  </Dialog>;
}
