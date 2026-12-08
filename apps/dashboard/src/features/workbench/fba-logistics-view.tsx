import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Clock3, Download, Play, RefreshCw, Square } from "lucide-react";
import type { SessionPayload } from "@lxe/desktop-protocol";
import { useUserSkillsQuery } from "../../api/queries";
import { sessionActions } from "../../api/session-actions";
import { useUiText } from "../../shared/i18n";
import { Button, IconButton } from "../../shared/ui/button";
import { Checkbox, CheckboxChip } from "../../shared/ui/choice";
import { Dialog } from "../../shared/ui/dialog";
import { Input, Select } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { Table } from "../../shared/ui/table";
import { ViewNav } from "../../shared/ui/tabs";
import { errorText, failureOf, filesApi } from "../file-preview/api";
import { OpenFileButton } from "../file-preview/OpenFileButton";
import { runState, settled } from "./skill-task-run";
import {
  FBA_LOGISTICS_SKILL, FORWARDERS_FILE, REVIEW_FILE, SCAN_FILE, STORES_FILE,
  amazonDeliveryWeek, deliveryEditBlock, deliveryEditPrompt,
  loadLogisticsRuns, loadStoreLookup, logisticsOutput, logisticsPrompt, logisticsStoreLabel, missingLogisticsHint, parseForwarders, parseReview, parseScan,
  parseStores, readLogisticsJson, rememberLogisticsRun, reportDeliveryWindow, reviewDecision, reviewDecisionOrder, reviewFields,
  storeLookup, storeLookupPrompt, trackingFields, showForwarderAttempts,
  type CurrentDeliveryWindow, type LogisticsRun, type LogisticsTurn, type ReportRow, type ReviewDecision,
} from "./fba-logistics-run";
import { WorkbenchPageHeader } from "./page-header";
import "./fba-logistics.css";

const POLL_MS = 4_000;
const dateTime = (value: number) => new Date(value).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
const displayTime = (value: string) => Number.isFinite(Date.parse(value)) ? dateTime(Date.parse(value)) : value;
function offsetDate(date: string, days: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}
function offsetMonth(month: string, months: number) {
  const result = new Date(`${month}T00:00:00Z`);
  result.setUTCMonth(result.getUTCMonth() + months);
  return result.toISOString().slice(0, 10);
}
const forwarderLabels: Record<string, string> = { feiwo: "飞沃 · Feiwo", wesa: "威飒 · Wesa", tiantai: "天泰 · Tiantai", yuntuo: "云驼 · Yuntuo" };
const forwarderDone = new Set(["matched", "provided_tracking"]);
const reviewColumns = [
  ["fba"], ["decision"], ["reason"], ["deadline"], ["store"],
] as const satisfies readonly (readonly (typeof reviewFields)[number][])[];
const trackingColumns = [
  ["store"], ["fba", "forwarder", "forwarder_number"], ["tracking_number", "carrier"], ["query_result", "tracking_status", "status_text"],
  ["eta", "eta_time_window", "delivered_date"], ["last_scan_at", "last_scan_location", "last_scan_event"], ["piece_scope", "queried_at"],
] as const satisfies readonly (readonly (typeof trackingFields)[number][])[];

function useTurnStatus(turn: LogisticsTurn | null, enabled: boolean) {
  return useQuery({
    queryKey: ["workbench-logistics-status", turn?.sessionId, turn?.turnId],
    enabled: enabled && !!turn,
    queryFn: async () => {
      const { state } = await sessionActions.turnState(turn!.sessionId, turn!.turnId);
      if (state !== "running") return state;
      const [questions, approvals] = await Promise.all([sessionActions.questions(), sessionActions.approvals()]);
      return runState(state, {
        question: questions.items.some(item => item.session_id === turn!.sessionId),
        approval: approvals.items.some(item => item.session_id === turn!.sessionId),
      });
    },
    refetchInterval: query => query.state.data && settled(query.state.data) ? false : POLL_MS,
    retry: false,
  });
}

function useLogisticsFile<T>(turn: LogisticsTurn | null, name: string, enabled: boolean, polling: boolean, parse: (value: unknown) => T) {
  return useQuery({
    queryKey: ["workbench-logistics-file", turn?.sessionId, turn?.output, turn?.turnId, name, polling],
    enabled: enabled && !!turn,
    queryFn: async () => {
      const value = await readLogisticsJson(turn!, name);
      return value === undefined ? null : parse(value);
    },
    refetchInterval: polling ? POLL_MS : false,
    retry: false,
  });
}

interface ReviewSelection {
  blocked: ReadonlyMap<ReportRow, string | null>;
  decisions: ReadonlyMap<ReportRow, ReviewDecision>;
  chosen: ReadonlySet<string>;
  disabled: boolean;
  toggle(id: string): void;
  toggleAll(): void;
}

function ReportTable({ groups, rows, title, selection, logisticsHints }: {
  groups: readonly (readonly string[])[];
  rows: ReportRow[];
  title: string;
  selection?: ReviewSelection;
  logisticsHints?: ReadonlyMap<string, string>;
}) {
  const { columns, dateEdit } = useUiText().fbaLogistics;
  const eligible = selection ? rows.filter(row => selection.blocked.get(row) === null) : [];
  const allSelected = eligible.length > 0 && eligible.length === selection?.chosen.size;
  const someSelected = !!selection?.chosen.size && !allSelected;
  return <Table label={title} focusable minWidth={selection ? undefined : "max-content"}
    className={`fba-logistics-table${selection ? " fba-logistics-review-table" : ""}`}>
      <thead><tr>
        {selection && <th className="fba-logistics-selection-cell" scope="col">
          <Checkbox checked={allSelected} disabled={selection.disabled || !eligible.length}
            ref={input => { if (input) input.indeterminate = someSelected; }} onChange={selection.toggleAll}>{dateEdit.selectAll}</Checkbox>
        </th>}
        {groups.map(([field]) => <th key={field} scope="col">{columns[field]}</th>)}
      </tr></thead>
      <tbody>{rows.map((row, index) => <tr key={JSON.stringify([row.store, row.fba, row.tracking_number, index])}>
        {selection && <td className="fba-logistics-selection-cell" title={selection.blocked.get(row) ?? undefined}>
          <Checkbox aria-label={dateEdit.selectRow(String(row.fba))}
            aria-description={selection.blocked.get(row) ?? undefined}
            checked={selection.chosen.has(String(row.fba))} disabled={selection.disabled || selection.blocked.get(row) !== null}
            onChange={() => selection.toggle(String(row.fba))} />
        </td>}
        {groups.map(([field, ...details]) => {
          const decision = field === "decision" ? selection?.decisions.get(row) : undefined;
          const value = decision ? dateEdit.decisions[decision] : row[field];
          const date = field === "deadline" && typeof value === "string" ? value.match(/^(\d{4}-\d{2}-\d{2})(?=[T ]|$)/u)?.[1] : undefined;
          const hint = field === "reason" ? logisticsHints?.get(String(row.fba)) : undefined;
          const text = hint && !String(value ?? "").includes(hint) ? [hint, value].filter(Boolean).join(" ") : date ?? value ?? "—";
          return <td key={field} className="fba-logistics-report-cell" data-column={field}>
            <span data-field={field}>{text}</span>
            {details.map(detail => row[detail] != null && row[detail] !== "" ? <small key={detail}>
              <span>{columns[detail]} </span><span data-field={detail}>{row[detail]}</span>
            </small> : null)}
          </td>;
        })}
      </tr>)}</tbody>
  </Table>;
}

function DateEditDialog({ rows, storeName, currentWindow, allowed, pending, error, onClose, onSubmit }: {
  rows: ReportRow[];
  storeName: string;
  currentWindow: CurrentDeliveryWindow | null;
  allowed: boolean;
  pending: boolean;
  error: string;
  onClose(): void;
  onSubmit(date: string): void;
}) {
  const { fbaLogistics: { dateEdit: copy }, permissions, filePreview, language } = useUiText();
  const locale = language.label === "Language" ? "en-US" : "zh-CN";
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = `${today.slice(0, 7)}-01`;
  const original = currentWindow ? amazonDeliveryWeek(currentWindow.start) : null;
  const initialDate = original && original.start === currentWindow?.start && original.end === currentWindow.end
    ? currentWindow.start : "";
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [shownMonth, setMonth] = useState<string | null>(null);
  const date = pickedDate ?? initialDate;
  const month = shownMonth ?? (initialDate >= currentMonth ? `${initialDate.slice(0, 7)}-01` : currentMonth);
  const week = amazonDeliveryWeek(date);
  const unchanged = !!week && currentWindow?.start === week.start && currentWindow.end === week.end;
  const isUnavailable = (start: string, end: string) => rows.some(row => row.candidate_status === "不可选"
    && start === row.candidate_start && end === row.candidate_end);
  const unavailable = !!week && isUnavailable(week.start, week.end);
  const nextMonth = offsetMonth(month, 1);
  const firstVisibleWeek = amazonDeliveryWeek(month)!.start;
  const lastVisibleWeek = amazonDeliveryWeek(offsetDate(nextMonth, -1))!.start;
  const visibleWeeks = [];
  for (let start = firstVisibleWeek; start <= lastVisibleWeek; start = offsetDate(start, 7)) visibleWeeks.push(start);
  const monthLabel = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" })
    .format(new Date(`${month}T00:00:00Z`));
  const dateFormat = new Intl.DateTimeFormat(locale, { timeZone: "UTC", dateStyle: "long" });
  const rangeLabel = (start: string, end: string) =>
    copy.range(dateFormat.format(new Date(`${start}T00:00:00Z`)), dateFormat.format(new Date(`${end}T00:00:00Z`)));
  const deadlines = new Set(rows.map(row => Date.parse(String(row.deadline))).filter(Number.isFinite));
  const cutoff = deadlines.size ? Math.min(...deadlines) : null;
  const cutoffLabel = cutoff === null ? null : new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", dateStyle: "long", timeStyle: "short", hourCycle: "h23",
  }).format(cutoff);
  const close = () => { if (!pending) onClose(); };
  return <Dialog size="lg" title={copy.dialogTitle} closeLabel={filePreview.close} busy={pending} onClose={close}
      description={copy.hint(rows.length)}
      footer={<>
        <Button disabled={pending} onClick={close}>{permissions.cancel}</Button>
        <Button variant="primary" disabled={pending || !allowed || !week || date < today || unavailable || unchanged}
          onClick={() => onSubmit(date)}>{copy.submit}</Button>
      </>}>
      <div className="fba-logistics-date-body">
        {cutoffLabel && <div className="fba-logistics-date-cutoff">
          <Clock3 size={17} aria-hidden />
          <span>{deadlines.size > 1 ? copy.earliestDeadline : copy.deadline} <strong>{copy.beijingTime(cutoffLabel)}</strong></span>
        </div>}
        <dl className="fba-logistics-date-selection">
          <dt>{copy.store}</dt>
          <dd>{storeName}</dd>
          <dt>{copy.shipments}</dt>
          <dd>{rows.length === 1 ? rows[0].fba : <details>
            <summary>{copy.selection(rows.length)}</summary>
            <ul>{rows.map((row, index) => <li key={`${row.fba}-${index}`}>{row.fba}</li>)}</ul>
          </details>}</dd>
        </dl>
        {rows.length === 1 && <dl className="fba-logistics-date-current">
          <dt>{copy.currentWindow}</dt>
          <dd>{currentWindow ? rangeLabel(currentWindow.start, currentWindow.end) : copy.unknownWindow}</dd>
        </dl>}
        <div className="fba-logistics-date-layout">
          <fieldset className="fba-logistics-calendar" disabled={pending}>
            <legend>{copy.target}</legend>
            <div className="fba-logistics-calendar-nav">
              <IconButton size="sm" icon={ChevronLeft} label={copy.previousMonth} disabled={month <= currentMonth}
                onClick={() => setMonth(offsetMonth(month, -1))} />
              <strong aria-live="polite" data-month={month}>{monthLabel}</strong>
              <IconButton size="sm" icon={ChevronRight} label={copy.nextMonth} onClick={() => setMonth(nextMonth)} />
            </div>
            <Table label={monthLabel} variant="plain">
              <colgroup><col span={7} style={{ width: "calc(100% / 7)" }} /></colgroup>
              <thead><tr>{copy.weekDays.map(day => <th key={day} scope="col">
                <span className="fba-logistics-calendar-weekday">{day}</span>
              </th>)}</tr></thead>
              <tbody>{visibleWeeks.map(start => {
                const end = offsetDate(start, 6);
                const disabledWeek = isUnavailable(start, end);
                const description = rangeLabel(start, end);
                return <tr key={start}>{copy.weekDays.map((_, index) => {
                  const day = offsetDate(start, index);
                  if (day < month || day >= nextMonth) return <td key={day} />;
                  const disabled = day < today || disabledWeek;
                  return <td key={day}>
                    <label className="fba-logistics-calendar-day" data-date={day} data-in-week={week?.start === start}
                      data-unavailable={disabled}
                      title={disabled ? copy.weekUnavailable : undefined}>
                      <span className="fba-logistics-calendar-input">
                        <Input type="radio" name="fba-logistics-target-week" value={day} checked={date === day} disabled={disabled}
                          aria-label={day} aria-description={description} onChange={() => { setPickedDate(day); setMonth(month); }} />
                      </span>
                      <span aria-hidden="true">{Number(day.slice(-2))}</span>
                    </label>
                  </td>;
                })}</tr>;
              })}</tbody>
            </Table>
          </fieldset>
          <aside className="fba-logistics-calendar-summary">
            <div className="fba-logistics-calendar-legend">
              <span className="fba-logistics-calendar-swatch" data-kind="selected" aria-hidden />
              <div>
                <strong>{unchanged ? copy.currentWeek : copy.selectedWeek}</strong>
                <p role="status">{week ? rangeLabel(week.start, week.end) : copy.pickWeek}</p>
              </div>
            </div>
            <div className="fba-logistics-calendar-legend">
              <span className="fba-logistics-calendar-swatch" data-kind="unavailable" aria-hidden />
              <span>{copy.weekUnavailable}</span>
            </div>
          </aside>
        </div>
        {(unavailable || error) && <Notice tone="danger" className="fba-logistics-date-error">{unavailable ? copy.unavailableWeek : error}</Notice>}
      </div>
  </Dialog>;
}

export function FbaLogisticsWorkbench({ ready, onBack, onOpenSession, onInstallSkill }: {
  ready: boolean;
  onBack(): void;
  onOpenSession(session: SessionPayload, turnId: string): Promise<void>;
  onInstallSkill(): void;
}) {
  const { fbaLogistics: copy, skillTask: common } = useUiText();
  const desktop = Boolean(window.lxe?.desktop);
  const enabled = desktop && ready;
  const skills = useUserSkillsQuery();
  const installed = skills.data?.items.some(item => item.name === FBA_LOGISTICS_SKILL && item.available);
  const [lookup, setLookup] = useState(loadStoreLookup);
  const [storeId, setStoreId] = useState("");
  const [runs, setRuns] = useState(loadLogisticsRuns);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<keyof typeof copy.pages>("review");
  const [checked, setChecked] = useState<{ turnId: string; ids: Set<string> } | null>(null);
  const [dateDialog, setDateDialog] = useState<ReportRow[] | null>(null);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [error, setError] = useState("");
  const latest = runs[0] ?? null;
  const batch = runs.find(item => item.output === selected) ?? null;
  const lookupStatus = useTurnStatus(lookup, enabled);
  const latestStatus = useTurnStatus(latest, enabled);
  const olderStatus = useTurnStatus(batch === latest ? null : batch, enabled);
  const batchStatus = batch === latest ? latestStatus : olderStatus;
  const lookupState = lookupStatus.data;
  const state = batchStatus.data;
  const lookupRunning = !!lookup && (!lookupState || !settled(lookupState));
  const activeRun = !!latest && (!latestStatus.data || !settled(latestStatus.data));
  const polling = !!batch && (!state || !settled(state));
  const storesQuery = useLogisticsFile(lookup, STORES_FILE, enabled, lookupRunning, parseStores);
  const scan = useLogisticsFile(batch, SCAN_FILE, enabled, polling, value => parseScan(value, batch!.store.id));
  const forwarders = useLogisticsFile(batch, FORWARDERS_FILE, enabled, polling, value => parseForwarders(value, batch!.store.id));
  const report = useLogisticsFile(batch, REVIEW_FILE, enabled, polling, parseReview);
  const review = report.data?.review;
  const singleShipment = dateDialog?.length === 1 ? dateDialog[0] : null;
  const currentWindow = singleShipment
    ? reportDeliveryWindow(singleShipment) ?? scan.data?.currentWindows.get(String(singleShipment.fba)) ?? null
    : null;
  useEffect(() => {
    if (!review?.length) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [review]);
  const workbooks = useQuery({
    queryKey: ["workbench-logistics-workbooks", batch?.sessionId, batch?.output, batch?.turnId, polling],
    enabled: enabled && !!batch,
    queryFn: async () => {
      try {
        const { entries } = await filesApi().call({ operation: "list", input: { session_id: batch!.sessionId, path: batch!.output } });
        return entries.filter(entry => entry.kind === "file" && /^改期核验-.*\.xlsx$/i.test(entry.name))
          .sort((a, b) => b.name.localeCompare(a.name));
      } catch (cause) {
        if (failureOf(cause).kind === "not_found") return [];
        throw cause;
      }
    },
    refetchInterval: polling ? POLL_MS : false,
    retry: false,
  });
  const stores = storesQuery.data ?? [];
  const store = stores.find(item => item.id === storeId);
  const canRun = enabled && installed === true && !busy && !lookupRunning && !activeRun;
  const canEditBatch = canRun && !!batch && !!state && state !== "missing" && settled(state) && !report.error;
  const blocked = new Map<ReportRow, string | null>();
  const decisions = new Map<ReportRow, ReviewDecision>();
  const editable: ReportRow[] = [];
  const decisionGroups = new Map<ReviewDecision, Set<string>>();
  for (const row of review ?? []) {
    const reason = deliveryEditBlock(row, now);
    const decision = reviewDecision(row, reason);
    blocked.set(row, reason ? copy.dateEdit.blocks[reason] : null);
    decisions.set(row, decision);
    if (reason) continue;
    editable.push(row);
    const group = decisionGroups.get(decision) ?? new Set<string>();
    group.add(String(row.fba));
    decisionGroups.set(decision, group);
  }
  const chosen = checked && checked.turnId === batch?.turnId
    ? editable.filter(row => checked.ids.has(String(row.fba))) : [];
  const chosenIds = new Set(chosen.map(row => String(row.fba)));
  const pick = (ids: Set<string>) => { if (batch) setChecked({ turnId: batch.turnId, ids }); };
  const toggleSelection = (ids: Iterable<string>, remove: boolean) => {
    const next = new Set(chosenIds);
    for (const id of ids) {
      if (remove) next.delete(id);
      else next.add(id);
    }
    pick(next);
  };
  const jobs = new Map(scan.data?.jobs.map(job => [job.fba, job]));
  for (const job of forwarders.data ?? []) jobs.set(job.fba, { ...job, createdDate: jobs.get(job.fba)?.createdDate });
  const logisticsHints = new Map<string, string>();
  for (const job of jobs.values()) {
    const hint = missingLogisticsHint(job, now, state === "completed");
    if (hint) logisticsHints.set(job.fba, copy.missingLogistics[hint]);
  }
  const reviewed = new Set(report.data?.review.map(row => row.fba));
  const showProgress = [...jobs.values()].filter(job => !reviewed.has(job.fba) || !forwarderDone.has(job.status) || job.retryAt);
  const withoutDates = report.data?.review.filter(row => !row.eta_first && !row.eta_last && !row.delivered_date).length ?? 0;
  const batchLabel = batch?.action === "date-change" && state === "completed" ? copy.dateEdit.finished
    : state === "completed" && (!report.data || !scan.data?.complete || showProgress.length > 0)
    ? showProgress.length ? copy.partial(showProgress.length) : copy.incomplete
    : state ? common.states[state] : common.starting;
  const rows = page === "review" ? report.data?.review : report.data?.tracking;
  const workbook = batch?.workbookName
    ? workbooks.data?.find(file => file.name === batch.workbookName)
    : workbooks.data?.[0];
  const issues = new Set([
    error, ...[skills, lookupStatus, latestStatus, olderStatus, storesQuery, scan, forwarders, report, workbooks]
      .flatMap(query => query.error ? [errorText(query.error)] : []),
    ...(scan.data?.issues ?? []),
  ].filter(Boolean));

  const act = async (action: () => Promise<unknown>) => {
    if (actionLock.current) return;
    actionLock.current = true; setBusy(true); setError("");
    try { await action(); } catch (cause) { setError(errorText(cause)); }
    finally { actionLock.current = false; setBusy(false); }
  };

  const loadStores = () => act(async () => {
    const output = logisticsOutput("stores", crypto.randomUUID());
    const sent = await sessionActions.send({ text: storeLookupPrompt(output) });
    const next = { sessionId: sent.session_id, turnId: sent.turn_id, output };
    storeLookup(next); setLookup(next);
  });

  const runAction = (action: Exclude<LogisticsRun["action"], "date-change">) => act(async () => {
    const source = action === "scan" ? null : batch;
    const target = source?.store ?? store;
    if (!target || (action !== "scan" && !source)) return;
    const now = Date.now();
    const output = source?.output ?? logisticsOutput("batch", crypto.randomUUID());
    const file = action === "export" ? `改期核验-${new Date(now).toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID()}.xlsx` : undefined;
    const sent = await sessionActions.send({
      ...(source ? { session_id: source.sessionId } : {}),
      text: logisticsPrompt(action, output, target, file),
    });
    const updated = { sessionId: sent.session_id, turnId: sent.turn_id, output, store: target,
      startedAt: source?.startedAt ?? now, action, ...(file ? { workbookName: file } : {}) };
    setRuns(rememberLogisticsRun(updated, runs)); setSelected(output);
    if (action === "scan") setPage("review");
  });

  const changeDate = (date: string) => act(async () => {
    if (!batch || !dateDialog || !canEditBatch) return;
    const week = amazonDeliveryWeek(date);
    if (!week || date < new Date().toISOString().slice(0, 10)) throw new Error(copy.dateEdit.invalidDate);
    const requested = [...new Set(dateDialog.map(row => String(row.fba)))];
    const current = new Map((review ?? []).map(row => [String(row.fba), row]));
    const checkedAt = Date.now();
    for (const id of requested) {
      const row = current.get(id);
      if (!row || deliveryEditBlock(row, checkedAt)) throw new Error(copy.dateEdit.changed);
      if (row.candidate_status === "不可选" && week.start === row.candidate_start && week.end === row.candidate_end) {
        throw new Error(copy.dateEdit.unavailableWeek);
      }
    }
    if (currentWindow?.start === week.start && currentWindow.end === week.end) return;
    const sent = await sessionActions.send({ session_id: batch.sessionId, text: deliveryEditPrompt(batch, requested, date, week) });
    const updated: LogisticsRun = { ...batch, sessionId: sent.session_id, turnId: sent.turn_id, action: "date-change" };
    setRuns(rememberLogisticsRun(updated, runs));
    setSelected(updated.output);
    setDateDialog(null);
    setChecked(null);
  });

  const openConversation = (turn: LogisticsTurn) => act(async () => {
    const { session } = await sessionActions.detail({ session_id: turn.sessionId, message_limit: 1 });
    await onOpenSession(session, turn.turnId);
  });
  const stop = (turn: LogisticsTurn, queued: boolean) => act(() => sessionActions.stop(turn.sessionId, queued ? undefined : turn.turnId));
  const refresh = () => act(() => Promise.all([batchStatus.refetch(), scan.refetch(), forwarders.refetch(), report.refetch(), workbooks.refetch()]));
  const working = state && !settled(state);
  const lookupDone = lookupState && settled(lookupState);

  return <section className="workbench-tool-view workbench-detail fba-logistics" aria-labelledby="fba-logistics-title">
    <WorkbenchPageHeader title={copy.title} titleId="fba-logistics-title" description={copy.subtitle} onBack={onBack} />
    {!desktop || !ready ? <p className="workbench-note">{desktop ? common.notReady : common.unavailable}</p> : null}
    {desktop && installed === false ? <div className="fba-logistics-bar workbench-settings-card">
      <span>{copy.skillMissing}</span><Button trailingIcon={ArrowUpRight} onClick={onInstallSkill}>{common.installSkill}</Button>
    </div> : null}
    <section className="workbench-settings-card fba-logistics-setup" aria-label={copy.store}>
      <label className="fba-logistics-field-label" htmlFor="fba-logistics-store">{copy.store}</label>
      <div className="fba-logistics-bar">
        <Select id="fba-logistics-store" className="fba-logistics-select" value={store ? store.id : ""} disabled={!stores.length || lookupRunning}
          onChange={event => setStoreId(event.target.value)}>
          <option value="">{copy.chooseStore}</option>
          {stores.map(item => <option key={item.id} value={item.id}>{logisticsStoreLabel(item.name)}</option>)}
        </Select>
        <Button icon={RefreshCw} loading={lookupRunning} disabled={!canRun} onClick={() => void loadStores()}>
          {lookup ? copy.refreshStores : copy.loadStores}
        </Button>
        <Button variant="primary" icon={Play} disabled={!canRun || !store} onClick={() => void runAction("scan")}>{copy.start}</Button>
        <span className="fba-logistics-meta">{copy.scope}</span>
      </div>
      {lookup ? <div className="fba-logistics-bar fba-logistics-lookup">
        {lookupRunning && <span role="status">{lookupState ? common.states[lookupState] : common.starting}</span>}
        {lookupDone && storesQuery.data?.length === 0 && <span>{copy.noStores}</span>}
        {lookupDone && storesQuery.data === null && <span>{copy.noStoreOutput}</span>}
        {(lookupRunning || (lookupDone && !stores.length)) && <Button trailingIcon={ArrowUpRight} disabled={busy} onClick={() => void openConversation(lookup)}>{common.openConversation}</Button>}
        {lookupRunning && lookupState && lookupState !== "stopping" && <Button icon={Square} disabled={busy} onClick={() => void stop(lookup, lookupState === "queued")}>{common.stop}</Button>}
      </div> : null}
    </section>
    {issues.size ? <Notice tone="danger" className="workbench-detail-notice">{[...issues].join("\n")}</Notice> : null}
    {latest && (
      <section className="workbench-settings-card fba-logistics-batch" aria-label={copy.batch}>
        <label className="fba-logistics-field-label" htmlFor="fba-logistics-batch">{copy.batches}</label>
        <div className="fba-logistics-bar">
          <Select id="fba-logistics-batch" className="fba-logistics-select" value={batch?.output ?? ""}
            onChange={event => { setSelected(event.target.value || null); setChecked(null); }}>
            <option value="">{copy.chooseBatch}</option>
            {runs.map(item => <option key={item.output} value={item.output}>{logisticsStoreLabel(item.store.name)} · {dateTime(item.startedAt)}</option>)}
          </Select>
          {batch && <>
            <div className="fba-logistics-status-group fba-logistics-meta">
              <span role="status">{working && batch.action === "export" ? `${copy.exporting} · `
                : working && batch.action === "date-change" ? `${copy.dateEdit.submitting} · ` : ""}{batchLabel}</span>
              {withoutDates > 0 && <span>{copy.withoutDates(withoutDates)}</span>}
            </div>
            <Button trailingIcon={ArrowUpRight} disabled={busy || !ready} onClick={() => void openConversation(batch)}>{common.openConversation}</Button>
            {working && state !== "stopping" ? <Button icon={Square} disabled={busy} onClick={() => void stop(batch, state === "queued")}>{common.stop}</Button> : null}
            <Button icon={RefreshCw} disabled={busy || !ready} onClick={() => void refresh()}>{common.refresh}</Button>
            <Button icon={Play} disabled={!canRun || !state || state === "missing"} onClick={() => void runAction("resume")}>{copy.resume}</Button>
            <Button icon={Download} disabled={!canRun || !state || state === "missing" || !report.data} onClick={() => void runAction("export")}>{copy.export}</Button>
          </>}
        </div>
        {batch && (workbook ? <div className="fba-logistics-bar fba-logistics-workbook">
          <span>{workbook.name}</span><OpenFileButton file={{ session_id: batch.sessionId, kind: "workspace", path: workbook.path }} label />
        </div> : batch.action === "export" && state && settled(state) && workbooks.data
          ? <p className="workbench-note">{copy.noWorkbook}</p> : null)}
      </section>
    )}
    {batch ? <>
      <ViewNav<keyof typeof copy.pages> label={copy.title} value={page} onSelect={setPage}
        items={(["review", "tracking"] as const).map(id => ({ id, label: copy.pages[id] }))} />
      {page === "review" && !!rows?.length && <div className="fba-logistics-bar fba-logistics-review-actions">
        <Button icon={CalendarDays} disabled={!canEditBatch || !chosen.length} onClick={() => { setError(""); setDateDialog(chosen); }}>
          {copy.dateEdit.title}
        </Button>
        <span className="fba-logistics-meta" role="status">{copy.dateEdit.selection(chosen.length)}</span>
        {decisionGroups.size > 0 && <div className="fba-logistics-decision-select" role="group" aria-label={copy.dateEdit.selectByDecision}>
          <span className="fba-logistics-meta" aria-hidden="true">{copy.dateEdit.selectByDecision}</span>
          {reviewDecisionOrder.map(decision => {
            const group = decisionGroups.get(decision);
            if (!group) return null;
            const checked = [...group].every(id => chosenIds.has(id));
            return <CheckboxChip key={decision} checked={checked} disabled={!canEditBatch}
              onChange={() => toggleSelection(group, checked)}>
              {copy.dateEdit.decisions[decision]} · {group.size}
            </CheckboxChip>;
          })}
        </div>}
      </div>}
      {rows?.length ? <ReportTable groups={page === "review" ? reviewColumns : trackingColumns} rows={rows} title={copy.pages[page]}
        logisticsHints={page === "review" ? logisticsHints : undefined}
        selection={page === "review" ? {
          blocked, decisions, chosen: chosenIds, disabled: !canEditBatch,
          toggle: id => toggleSelection([id], chosenIds.has(id)),
          toggleAll: () => pick(new Set(chosen.length === editable.length ? [] : editable.map(row => String(row.fba)))),
        } : undefined} />
        : <p className="workbench-note">{page === "tracking" ? copy.noTracking : polling && !scan.data ? copy.waitingForScan : copy.noReview}</p>}
      {page === "review" && showProgress.length > 0 ? <section className="fba-logistics-progress" aria-label={copy.progress}>
        <h2>{copy.progress}</h2>
        <ul>{showProgress.map(job => {
          const hint = logisticsHints.get(job.fba);
          return <li key={job.fba}>
            <strong>{job.fba}</strong> {job.warehouse} <span>{hint ? copy.noLogisticsRecord : copy.jobs[job.status] ?? job.status}</span>
            {hint && !reviewed.has(job.fba) && <small>{hint}</small>}
            {job.retryAt && <small>{copy.retryAt} {displayTime(job.retryAt)}</small>}
            {job.attempts.length > 0 && showForwarderAttempts(job, state === "completed") && <details className="fba-logistics-diagnostics">
              <summary>{copy.diagnostics}</summary>
              {job.attempts.map(attempt => <div key={attempt.provider}>
                <p>{forwarderLabels[attempt.provider] ?? attempt.provider} · {copy.attempts[attempt.status] ?? attempt.status}</p>
                {attempt.message && <pre>{attempt.message}</pre>}
              </div>)}
            </details>}
          </li>;
        })}</ul>
      </section> : null}
    </> : !latest && <p className="workbench-note">{copy.noBatch}</p>}
    {dateDialog && batch && <DateEditDialog rows={dateDialog} storeName={batch.store.name} currentWindow={currentWindow} allowed={canEditBatch} pending={busy} error={error}
      onClose={() => { setDateDialog(null); setError(""); }} onSubmit={date => void changeDate(date)} />}
  </section>;
}
