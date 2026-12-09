import { CheckboxChip, Switch } from "../../shared/ui/choice";
import { EmptyState } from "../../shared/ui/feedback";
import { Field, Input, Select, Textarea } from "../../shared/ui/field";
import { DateField } from "../../shared/ui/date-field";
import { Notice } from "../../shared/ui/notice";
import { Button } from "../../shared/ui/button";
import { Badge, type BadgeTone } from "../../shared/ui/badge";
import { StreamingMarkdown } from "../../shared/ui/streaming-markdown";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, CircleAlert, CircleCheck, CircleX, Play, RefreshCw, Square, Trash2, X } from "lucide-react";
import type { DashboardRpcCall, SessionPayload, SkillTaskDateRange, SkillTaskField } from "@lxe/desktop-protocol";
import { useSkillsQuery } from "../../api/queries";
import { sessionActions } from "../../api/session-actions";
import { useUiText, type UiText } from "../../shared/i18n";
import { OpenFileButton } from "../file-preview/OpenFileButton";
import { FullAccessConfirmation } from "../sessions/permissions";
import { WorkbenchPageHeader } from "./page-header";
import { TaskFileField, useTaskFileDrafts } from "./skill-task-files";
import {
  conversationDeleted, dateProblem, forgetRun, loadForm, loadFullAccess, loadRuns, localToday, recordRun, resolvedDateBounds, restoreForm, runOutcome, runScope, runState,
  runsWithFullAccess, saveForm, saveFullAccess, scopeSummary, settled, taskParams, taskPrompt,
  type SkillTaskForm, type SkillTaskFormValue, type SkillTaskProblem, type SkillTaskRun, type SkillTaskRunState,
} from "./skill-task-run";
import "./detail-theme.css";
import "./skill-task.css";

const POLL_MS = 4_000;
/** Request the run’s display groups around its turn cursor. */
const TURN_MESSAGES = 200;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const toggled = <T,>(items: readonly T[], item: T) => items.includes(item) ? items.filter(value => value !== item) : [...items, item];
const time = (value: number) => new Date(value).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

type Copy = UiText["skillTask"];
type Outcome = { run: string } & ReturnType<typeof runOutcome>;

async function sendWithFullAccess(directory: string, input: DashboardRpcCall<"sessions.send">["input"], copy: Copy) {
  const workspace = await sessionActions.registerWorkspace(directory);
  // sessions.create may return the user's existing blank conversation in this workspace.
  const { session_id, permission_mode } = await sessionActions.create(workspace.workspace_id);
  const send = () => sessionActions.send({ ...input, session_id });
  if (permission_mode === "danger-full-access") return send();
  try {
    await sessionActions.setPermission(session_id, "danger-full-access");
    return await send();
  } catch (cause) {
    try {
      await sessionActions.setPermission(session_id, permission_mode);
    } catch (restoreError) {
      throw new Error(`${errorText(cause)}\n${copy.restorePermissionFailed(errorText(restoreError))}`, { cause });
    }
    throw cause;
  }
}

function problemText(copy: Copy, problem: SkillTaskProblem): string {
  switch (problem.kind) {
    case "min": case "max": case "too_long": case "max_days": return copy.problems[problem.kind](problem.limit);
    case "date_min": case "date_max": return copy.problems[problem.kind](problem.limit);
    case "pattern": return copy.problems.pattern(problem.values);
    default: return copy.problems[problem.kind];
  }
}

/**
 * One workbench task declared in a skill's `agents/lxe.yaml`: a form built from its fields, a run in a
 * background conversation, and what that run delivered. How the task runs is up to the skill.
 */
export function SkillTaskWorkbench({ skillName, taskId, ready, defaultDirectory, onBack, onOpenSession, onInstallSkill }: {
  skillName: string;
  taskId: string;
  ready: boolean;
  /** The configured default workspace; Full access runs open their session there. */
  defaultDirectory: string;
  onBack(): void;
  onOpenSession(session: SessionPayload, turnId: string): Promise<void>;
  onInstallSkill(): void;
}) {
  const copy = useUiText().skillTask;
  const desktop = Boolean(window.lxe?.desktop);
  const skills = useSkillsQuery(ready);
  const skill = skills.data?.items.find(item => item.name === skillName) ?? null;
  const task = skill?.tasks?.find(item => item.id === taskId) ?? null;
  const known = skills.data !== undefined;

  const [form, setForm] = useState<{ today: string; values: SkillTaskForm } | null>(null);
  const shownForm = useMemo(() => task && form ? restoreForm(task, form.values, form.today) : null, [task, form]);
  const [problems, setProblems] = useState<Record<string, SkillTaskProblem>>({});
  const [runs, setRuns] = useState<SkillTaskRun[]>(() => loadRuns(skillName, taskId));
  const [activeId, setActiveId] = useState<string | null>(() => loadRuns(skillName, taskId)[0]?.id ?? null);
  const activeIdRef = useRef(activeId);
  useLayoutEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  const [state, setState] = useState<SkillTaskRunState | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [fullAccess, setFullAccess] = useState(() => loadFullAccess(skillName, taskId));
  const [confirmFullAccess, setConfirmFullAccess] = useState(false);
  const [error, setError] = useState<string | { run: string; message: string }>("");
  const fileInputs = useTaskFileDrafts(task, setError);
  const [now, setNow] = useState(() => Date.now());
  const [pastStates, setPastStates] = useState<Record<string, SkillTaskRunState>>({});
  // Runs whose conversation was deleted; what they delivered went with it.
  const [deleted, setDeleted] = useState<Record<string, true>>({});
  const active = runs.find(run => run.id === activeId) ?? null;
  const visibleError = typeof error === "string" ? error : error.run === active?.id ? error.message : "";
  const latest = runs[0] ?? null;
  // Only one run at a time, whichever run is on screen: the newest run's own state decides,
  // and an unknown state counts as busy until a lookup says otherwise.
  const latestState = latest === null ? null : latest.id === active?.id ? state : pastStates[latest.id] ?? null;
  const latestBusy = latest !== null && (latestState === null || !settled(latestState));

  // The form fills once the definition is known, from the last values used for this task.
  useEffect(() => {
    if (!task || form !== null) return;
    const today = localToday();
    setForm({ today, values: loadForm(skillName, task, undefined, today) });
  }, [task, form, skillName]);

  const conversationGone = useCallback(async (run: SkillTaskRun) => {
    try { await sessionActions.detail({ session_id: run.session_id, message_limit: 1 }); return false; }
    catch (cause) { return conversationDeleted(cause); }
  }, []);

  const loadOutcome = useCallback(async (run: SkillTaskRun) => {
    try {
      const detail = await sessionActions.detail({ session_id: run.session_id, message_turn_id: run.turn_id, message_limit: TURN_MESSAGES });
      if (activeIdRef.current === run.id) setOutcome({ run: run.id, ...runOutcome(detail, run.turn_id) });
    } catch (cause) {
      if (conversationDeleted(cause)) setDeleted(previous => ({ ...previous, [run.id]: true }));
      else if (activeIdRef.current === run.id) setError({ run: run.id, message: errorText(cause) });
    }
  }, []);

  useEffect(() => {
    setState(null); setOutcome(null);
    if (!active || !ready) return;
    let current = true, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const { state: phase } = await sessionActions.turnState(active.session_id, active.turn_id);
        let waiting = { question: false, approval: false };
        if (phase === "running") {
          const [questions, approvals] = await Promise.all([sessionActions.questions(), sessionActions.approvals()]);
          waiting = {
            question: questions.items.some(item => item.session_id === active.session_id),
            approval: approvals.items.some(item => item.session_id === active.session_id),
          };
        }
        if (!current) return;
        const next = runState(phase, waiting);
        setState(next);
        setPastStates(previous => previous[active.id] === next ? previous : { ...previous, [active.id]: next });
        if (settled(next)) {
          if (await conversationGone(active)) { if (current) setDeleted(previous => ({ ...previous, [active.id]: true })); return; }
          if (current && next !== "missing") await loadOutcome(active);
          return;
        }
      } catch (cause) { if (current) setError(errorText(cause)); }
      if (current) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { current = false; if (timer) clearTimeout(timer); };
  }, [active, ready, loadOutcome, conversationGone]);

  // Elapsed time ticks only while the shown run is still going.
  const ticking = state !== null && !settled(state);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [ticking]);

  // Older runs in the history are looked up until they settle, so each row shows how it ended.
  const pastRef = useRef(pastStates); pastRef.current = pastStates;
  useEffect(() => {
    if (!ready || runs.length < 2) return;
    let current = true, timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const open = runs.filter(run => run.id !== activeId && !(pastRef.current[run.id] && settled(pastRef.current[run.id]!)));
      if (!open.length) return;
      const found = await Promise.all(open.map(async run => {
        try { return [run.id, runState((await sessionActions.turnState(run.session_id, run.turn_id)).state, { question: false, approval: false })] as const; }
        catch { return [run.id, "unknown" as const] as const; }
      }));
      if (!current) return;
      setPastStates(previous => ({ ...previous, ...Object.fromEntries(found) }));
      if (found.some(([, value]) => !settled(value))) timer = setTimeout(() => void check(), POLL_MS);
    };
    void check();
    return () => { current = false; if (timer) clearTimeout(timer); };
  }, [ready, runs, activeId]);

  // The conversation composer is unmounted on the task page. Only a field's dropzone stages files.
  useEffect(() => {
    const preventNavigation = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", preventNavigation);
    window.addEventListener("drop", preventNavigation);
    return () => {
      window.removeEventListener("dragover", preventNavigation);
      window.removeEventListener("drop", preventNavigation);
    };
  }, []);

  const clearProblem = (id: string) => {
    setError("");
    setProblems(previous => { if (!(id in previous)) return previous; const rest = { ...previous }; delete rest[id]; return rest; });
  };
  const change = (id: string, value: SkillTaskFormValue) => {
    if (!task || !form || !shownForm) return;
    const next = { ...shownForm, [id]: value };
    setForm({ ...form, values: next }); saveForm(skillName, task, next); clearProblem(id);
  };

  const updateFullAccess = (next: typeof fullAccess) => {
    setFullAccess(next);
    saveFullAccess(skillName, taskId, next);
  };

  const start = async (confirmedNow = false) => {
    if (!canStart || !task || !form || !shownForm) return;
    const { params, attachmentIds, problems: found } = taskParams(task, shownForm, fileInputs.drafts, form.today);
    setProblems(found);
    if (Object.keys(found).length) { setError(copy.fixFields); return; }
    setError("");
    const effectiveFullAccess = runsWithFullAccess(task, fullAccess.enabled);
    if (effectiveFullAccess && !defaultDirectory) { setError(copy.noWorkspace); return; }
    if (effectiveFullAccess && !fullAccess.confirmed) {
      if (!confirmedNow) { setConfirmFullAccess(true); return; }
      updateFullAccess({ enabled: true, confirmed: true });
    }
    setBusy(true);
    try {
      const input = {
        text: taskPrompt(skillName, task, params),
        ...(attachmentIds.length ? { attachment_ids: attachmentIds } : {}),
      };
      const sent = await fileInputs.send(() => effectiveFullAccess
        ? sendWithFullAccess(defaultDirectory, input, copy)
        : sessionActions.send(input));
      const run: SkillTaskRun = {
        id: sent.turn_id, created_at: Date.now(), session_id: sent.session_id, turn_id: sent.turn_id,
        scope: runScope(task, params, copy), ...(effectiveFullAccess ? { full_access: true } : {}),
      };
      setRuns(recordRun(skillName, taskId, run)); setActiveId(run.id);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  };

  const act = async (action: () => Promise<unknown>) => {
    setError("");
    try { await action(); } catch (cause) { setError(errorText(cause)); }
  };
  // The Gateway takes a turn id only for the turn that is executing. A queued run is the first turn
  // in its own new session, so stopping by session clears it without touching anything older.
  const stop = (run: SkillTaskRun, phase: SkillTaskRunState) =>
    act(() => sessionActions.stop(run.session_id, phase === "queued" ? undefined : run.turn_id));
  const openConversation = (run: SkillTaskRun) => act(async () => {
    try {
      const detail = await sessionActions.detail({ session_id: run.session_id, message_limit: 1 });
      await onOpenSession(detail.session, run.turn_id);
    } catch (cause) {
      if (!conversationDeleted(cause)) throw cause;
      setDeleted(previous => ({ ...previous, [run.id]: true }));
    }
  });
  const forget = (run: SkillTaskRun) => {
    const next = forgetRun(skillName, taskId, run.id);
    setRuns(next); setActiveId(next[0]?.id ?? null);
  };

  const staging = [...fileInputs.drafts.values()].some(draft => draft.pending);
  const canStart = ready && desktop && shownForm !== null && !busy && !staging && !latestBusy;
  const waiting = state === "waiting_input" || state === "waiting_approval";
  const viewingPast = active !== null && latest !== null && active.id !== latest.id;
  const gone = active !== null && deleted[active.id] === true;
  const note = !ready ? copy.notReady : !known && desktop ? copy.checkingSkill : latestBusy && latestState !== null ? copy.runInProgress : "";

  return <section className="workbench-tool-view workbench-detail skill-task" aria-labelledby="skill-task-title">
    <WorkbenchPageHeader title={task?.title ?? taskId} titleId="skill-task-title" description={task?.summary ?? skillName} onBack={onBack} />
    {!desktop ? <Notice tone="danger" className="workbench-detail-notice">{copy.unavailable}</Notice> : null}
    {visibleError ? <Notice tone="danger" className="workbench-detail-notice">{visibleError}</Notice> : null}
    {skills.error ? <Notice tone="danger" className="workbench-detail-notice">{errorText(skills.error)}</Notice> : null}
    {desktop && known && !skill ? <Notice tone="warning" className="workbench-detail-notice" action={
      <Button className="workbench-action" size="lg" trailingIcon={ArrowUpRight} onClick={onInstallSkill}>{copy.installSkill}</Button>
    }>{copy.skillMissing(skillName)}</Notice> : null}
    {desktop && skill && !task ? <Notice tone="warning" className="workbench-detail-notice">
      {skill.tasks_error ? `${copy.taskMissing} ${skill.tasks_error}` : copy.taskMissing}
    </Notice> : null}

    <div className="skill-task-layout">
    <div className="skill-task-side">
    {task && form && shownForm ? <article className="workbench-settings-card skill-task-form">
      {task.fields.map(field => field.type === "file"
        ? <TaskFileField key={field.id} field={field} draft={fileInputs.drafts.get(field.id)} disabled={busy || !desktop}
            problem={problems[field.id] && problemText(copy, problems[field.id]!)}
            onStage={async load => { if (await fileInputs.stage(field, load)) clearProblem(field.id); }}
            onRemove={item => fileInputs.remove(field.id, item)} />
        : <TaskField key={field.id} copy={copy} field={field} today={form.today} value={shownForm[field.id]!} problem={problems[field.id]}
            disabled={busy} onChange={value => change(field.id, value)} />)}
      {task.full_access === "offer" ? <div className="skill-task-access">
        <Switch className="skill-task-switch" checked={fullAccess.enabled} disabled={busy}
          onChange={event => updateFullAccess({ ...fullAccess, enabled: event.target.checked })}>
          {copy.fullAccess}
        </Switch>
        <p className="skill-task-hint">{copy.fullAccessHint}</p>
      </div> : null}
      <div className="skill-task-start">
        <Button variant="primary" size="lg" icon={Play} loading={busy} className="workbench-primary-button workbench-action" disabled={!canStart} onClick={() => void start()}>
          {busy ? copy.starting : copy.start}
        </Button>
        {note ? <span className="skill-task-hint">{note}</span> : null}
      </div>
    </article> : null}

    {runs.length > 1 ? <article className="workbench-settings-card skill-task-history" aria-labelledby="skill-task-history-title">
      <h2 id="skill-task-history-title">{copy.history}</h2>
      <ul>{runs.map(run => {
        const shown = run.id === activeId ? state : pastStates[run.id] ?? null;
        return <li key={run.id}>
          <button className="skill-task-history-row" type="button" aria-current={run.id === activeId ? "true" : undefined} onClick={() => setActiveId(run.id)}>
            <span className="skill-task-dot" data-state={deleted[run.id] ? "deleted" : shown ?? "loading"} aria-hidden />
            <span className="skill-task-history-main">
              <span>{scopeSummary(run.scope) || time(run.created_at)}</span>
              <small>{time(run.created_at)}</small>
            </span>
            <span className="skill-task-history-state">{deleted[run.id] ? copy.conversationDeleted : shown ? copy.states[shown] : "…"}</span>
          </button>
        </li>;
      })}</ul>
    </article> : null}
    </div>

    <div className="skill-task-main">
    {active ? <article className="workbench-settings-card skill-task-run" aria-labelledby="skill-task-run-title">
      {viewingPast ? <Notice tone="neutral" action={
        <Button variant="ghost" size="sm" className="skill-task-link workbench-action" onClick={() => setActiveId(latest.id)}>{copy.backToLatest}</Button>
      }>
        {copy.viewingPast(time(active.created_at))}
      </Notice> : null}
      <header className="skill-task-run-header">
        <div>
          <h2 id="skill-task-run-title">{copy.current}</h2>
          <p className="skill-task-meta">{time(active.created_at)}{active.full_access ? ` · ${copy.fullAccessTag}` : ""}</p>
        </div>
        {gone ? <Badge className="skill-task-state" data-state="deleted" role="status" size="md" icon={Trash2}>{copy.conversationDeleted}</Badge>
          : <StateBadge state={state} label={state ? copy.states[state] ?? state : "…"} />}
      </header>

      {state && !settled(state) ? <div className="skill-task-progress">
        <p className="skill-task-elapsed">{copy.elapsed(copy.duration(now - active.created_at))}</p>
        <p className="skill-task-hint">{waiting ? copy.waitingHint : copy.runningHint}</p>
      </div> : null}

      {active.scope.length ? <section className="skill-task-scope" aria-label={copy.scope}>
        <h3>{copy.scope}</h3>
        <dl>{active.scope.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
      </section> : null}

      {gone ? <p className="skill-task-hint">{copy.deletedHint}</p> : null}
      <div className="skill-task-actions">
        {!gone ? <Button className="workbench-action" size="lg" trailingIcon={ArrowUpRight} onClick={() => void openConversation(active)}>{copy.openConversation}</Button> : null}
        {!gone && state && !settled(state) && state !== "stopping" ? <Button className="workbench-action" size="lg" icon={Square} onClick={() => void stop(active, state)}>{copy.stop}</Button> : null}
        {!gone && state && settled(state) && state !== "missing" ? <Button className="workbench-action" size="lg" icon={RefreshCw} onClick={() => void loadOutcome(active)}>{copy.refresh}</Button> : null}
        {gone || (state && settled(state)) ? <Button variant="danger" size="lg" icon={X} className="skill-task-forget workbench-action" onClick={() => forget(active)}>{copy.forget}</Button> : null}
      </div>
      {outcome?.run === active.id && !gone ? <>
        {outcome.error ? <Notice tone="danger">{outcome.error}</Notice> : null}
        {outcome.files.length ? <section className="skill-task-files" aria-label={copy.files}>
          <h3>{copy.files}</h3>
          <ul>{outcome.files.map(file => <li key={file.artifact_id}>
            <span>{file.name}</span>
            <OpenFileButton file={{ session_id: active.session_id, kind: "artifact", id: file.artifact_id }} label />
          </li>)}</ul>
        </section> : <p className="skill-task-hint">{copy.noOutput}</p>}
        {outcome.reply ? <section className="skill-task-reply" aria-label={copy.reply}>
          <h3>{copy.reply}</h3>
          <StreamingMarkdown text={outcome.reply} />
        </section> : null}
      </> : null}
    </article> : <EmptyState>{copy.noRuns}</EmptyState>}
    </div>
    </div>
    {confirmFullAccess ? <FullAccessConfirmation pending={busy} ready={canStart} error="" confirmLabel={copy.confirmStart}
      onCancel={() => setConfirmFullAccess(false)}
      onConfirm={() => { setConfirmFullAccess(false); void start(true); }} /> : null}
  </section>;
}

/** One form control, chosen by the field's type. */
function TaskField({ copy, field, today, value, problem, disabled, onChange }: {
  copy: Copy;
  today: string;
  field: Exclude<SkillTaskField, { type: "file" }>;
  value: SkillTaskFormValue;
  problem: SkillTaskProblem | undefined;
  disabled: boolean;
  onChange(value: SkillTaskFormValue): void;
}) {
  const t = useUiText();
  const descriptionId = useId();
  const error = problem ? problemText(copy, problem) : undefined;
  const optional = !field.required && field.type !== "switch";
  switch (field.type) {
    case "date":
    case "date-range": {
      const bounds = resolvedDateBounds(field, today);
      // Wrong values show while editing; missing ones wait for submit, like the other fields.
      const live = dateProblem(field, value, bounds);
      const issue = problem ?? (live && live.kind !== "required" && live.kind !== "partial_range" ? live : undefined);
      const message = issue && problemText(copy, issue);
      const picker = { min: bounds.min ?? "0001-01-01", max: bounds.max ?? "9999-12-31", copy: t.datePicker, disabled, clearable: optional };
      if (field.type === "date") return <Field label={field.label} optional={optional} error={message} hint={field.help}>
        <DateField {...picker} name={field.id} label={field.label} value={value as string} onChange={onChange}/>
      </Field>;
      const range = value as SkillTaskDateRange;
      const describedBy = [field.help && `${descriptionId}-help`, message && `${descriptionId}-error`].filter(Boolean).join(" ") || undefined;
      return <fieldset aria-describedby={describedBy} aria-invalid={issue ? true : undefined}>
        <legend>{field.label}{optional && <span className="skill-task-count">{t.common.optional}</span>}</legend>
        <div className="skill-task-range">
          {(["start", "end"] as const).map(end => {
            const label = end === "start" ? copy.rangeStart : copy.rangeEnd;
            return <Field key={end} label={label}>
              <DateField {...picker} name={`${field.id}.${end}`} label={`${field.label} ${label}`} value={range[end]}
                describedBy={describedBy} invalid={Boolean(issue)}
                min={end === "end" && range.start > picker.min ? range.start : picker.min}
                onChange={date => onChange({ ...range, [end]: date })}/>
            </Field>;
          })}
        </div>
        {field.help && <p className="skill-task-hint" id={`${descriptionId}-help`}>{field.help}</p>}
        {message && <p className="skill-task-error" role="alert" id={`${descriptionId}-error`}>{message}</p>}
      </fieldset>;
    }
    case "text":
      return <Field label={field.label} optional={optional} error={error}
        hint={field.multiple ? [copy.oneLine, field.help].filter(Boolean).join(" ") : field.help}>
        {field.multiple
          ? <Textarea rows={4} value={value as string} placeholder={field.placeholder} disabled={disabled} onChange={event => onChange(event.target.value)} />
          : <Input value={value as string} placeholder={field.placeholder} maxLength={field.max_length} disabled={disabled} onChange={event => onChange(event.target.value)} />}
      </Field>;
    case "number":
      return <Field label={field.label} optional={optional} error={error} hint={field.help}>
        <Input type="number" inputMode={field.integer ? "numeric" : "decimal"} value={value as string} min={field.min} max={field.max}
          step={field.integer ? 1 : "any"} disabled={disabled} onChange={event => onChange(event.target.value)} />
      </Field>;
    case "choice":
      return <Field label={field.label} optional={optional} error={error} hint={field.help}>
        <Select value={value as string} disabled={disabled} onChange={event => onChange(event.target.value)}>
          {field.default === undefined ? <option value="">{copy.choose}</option> : null}
          {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      </Field>;
    case "multi-choice": {
      const picked = value as string[];
      const all = picked.length === field.options.length;
      return <fieldset className="skill-task-choices" aria-invalid={error ? true : undefined}>
        <legend>
          {field.label}<span className="skill-task-count">{copy.selected(picked.length, field.options.length)}</span>
          <Button variant="ghost" size="sm" className="skill-task-link workbench-action" disabled={disabled}
            onClick={() => onChange(all ? [] : field.options.map(option => option.value))}>{all ? copy.clear : copy.selectAll}</Button>
        </legend>
        <div className="skill-task-chips">
          {field.options.map(option => <CheckboxChip key={option.value} checked={picked.includes(option.value)} disabled={disabled}
            detail={option.label !== option.value ? option.label : undefined} onChange={() => onChange(toggled(picked, option.value))}>
            {option.value}
          </CheckboxChip>)}
        </div>
        {field.help ? <p className="skill-task-hint">{field.help}</p> : null}
        {error ? <p className="skill-task-error" role="alert">{error}</p> : null}
      </fieldset>;
    }
    case "switch":
      return <div className="skill-task-access">
        <Switch className="skill-task-switch" checked={value === true} disabled={disabled} onChange={event => onChange(event.target.checked)}>{field.label}</Switch>
        {field.help ? <p className="skill-task-hint">{field.help}</p> : null}
      </div>;
  }
}

/** Status in words with a matching icon. */
function StateBadge({ state, label }: { state: SkillTaskRunState | null; label: string }) {
  const moving = state === null || state === "queued" || state === "running" || state === "stopping";
  const done = state === "completed", failed = state === "error" || state === "missing";
  const waiting = state === "waiting_input" || state === "waiting_approval";
  const tone: BadgeTone = moving ? "accent" : done ? "success" : failed ? "danger" : waiting ? "warning" : "neutral";
  return <Badge className="skill-task-state" data-state={state ?? "loading"} role="status" size="md" tone={tone}
    loading={moving} icon={done ? CircleCheck : failed ? CircleX : CircleAlert}>{label}</Badge>;
}

