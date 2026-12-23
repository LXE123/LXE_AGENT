import type { DesktopDraftAttachmentPayload, SessionArtifactPayload, SessionDetailPayload } from "@lxe/desktop-protocol";
import {
  calendarDayDifference, isSkillTaskDate, relativeDateOffset, skillTaskBatch, skillTaskCountProblem, type SkillTask, type SkillTaskDateField,
  type SkillTaskDateRange, type SkillTaskDateRangeField, type SkillTaskField, type SkillTaskFileField,
} from "@lxe/desktop-protocol/skill-tasks";
import { Temporal } from "@js-temporal/polyfill";
import type { SessionRunPhase } from "@lxe/protocol/session-status";
import { isInvocableSkillName } from "@lxe/protocol/skill-references";

/** What the form holds while editing: text and number fields keep the typed text. */
export type SkillTaskFormValue = string | boolean | string[] | SkillTaskDateRange;
export type SkillTaskForm = Record<string, SkillTaskFormValue>;
/** What is sent to the skill, keyed by field id. */
export type SkillTaskParam = string | number | boolean | string[] | SkillTaskDateRange;
export type SkillTaskParams = Record<string, SkillTaskParam>;

export type SkillTaskProblem =
  | { kind: "required" | "pick" | "number" | "integer" | "file" }
  | { kind: "min" | "max" | "too_long" | "max_days" | "min_items" | "max_items"; limit: number }
  | { kind: "date_min" | "date_max"; limit: string }
  | { kind: "partial_range" | "date_order" | "date_bounds" | "invalid_date" }
  | { kind: "pattern"; values: string[] };

export interface SkillTaskRun {
  id: string;
  created_at: number;
  session_id: string;
  turn_id: string;
  /** The parameters as shown to people, so history still reads after the task definition changes. */
  scope: Array<{ label: string; value: string }>;
  full_access?: boolean;
}

export type SkillTaskRunState =
  | "queued" | "running" | "waiting_input" | "waiting_approval" | "stopping"
  | "completed" | "error" | "cancelled" | "unknown" | "missing";

export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function latestRunStatus(
  latest: SkillTaskRun | null, active: SkillTaskRun | null,
  state: SkillTaskRunState | null, pastStates: Readonly<Record<string, SkillTaskRunState>>,
) {
  // Only one run at a time, whichever run is on screen: the newest run's own state decides,
  // and an unknown state counts as busy until a lookup says otherwise.
  const latestState = latest === null ? null : latest.id === active?.id ? state : pastStates[latest.id] ?? null;
  const latestBusy = latest !== null && (latestState === null || !settled(latestState));
  return { latestState, latestBusy };
}

export function taskRunControls(state: SkillTaskRunState | null, gone: boolean) {
  const finished = state !== null && settled(state);
  return {
    waiting: state === "waiting_input" || state === "waiting_approval",
    progress: state !== null && !finished,
    stopPhase: !gone && !finished && state !== "stopping" ? state : null,
    refresh: !gone && finished && state !== "missing",
    forget: gone || finished,
  };
}

/** Empty form for a task: the declared defaults, else nothing chosen. */
export function initialForm(task: SkillTask, today = localToday()): SkillTaskForm {
  return Object.fromEntries(task.fields.map(field => [field.id, defaultValue(field, today)]));
}

export function localToday(now = new Date()): string {
  return Temporal.PlainDate.from({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }).toString();
}

export function resolveDateLiteral(literal: string, today: string): string {
  const days = relativeDateOffset(literal);
  return days === undefined ? literal : Temporal.PlainDate.from(today).add({ days }).toString();
}

export function resolvedDateBounds(field: SkillTaskDateField | SkillTaskDateRangeField, today: string) {
  return { min: field.min && resolveDateLiteral(field.min, today), max: field.max && resolveDateLiteral(field.max, today) };
}

function defaultValue(field: SkillTaskField, today: string): SkillTaskFormValue {
  switch (field.type) {
    case "text": return field.default ?? "";
    case "number": return field.default === undefined ? "" : String(field.default);
    case "choice": return field.default ?? "";
    case "multi-choice": return field.default ?? [];
    case "switch": return field.default ?? false;
    case "file": return [];
    case "date": return field.default ? resolveDateLiteral(field.default, today) : "";
    case "date-range": return field.default
      ? { start: resolveDateLiteral(field.default.start, today), end: resolveDateLiteral(field.default.end, today) }
      : { start: "", end: "" };
  }
}

function dateRange(value: unknown): value is SkillTaskDateRange {
  return typeof value === "object" && value !== null && "start" in value && "end" in value
    && typeof value.start === "string" && typeof value.end === "string";
}

function fitsControl(field: SkillTaskField, value: unknown): value is SkillTaskFormValue {
  switch (field.type) {
    case "text": return typeof value === "string";
    case "date": return value === "" || isSkillTaskDate(value);
    case "date-range": return dateRange(value) && (!value.start || isSkillTaskDate(value.start)) && (!value.end || isSkillTaskDate(value.end));
    case "switch": return typeof value === "boolean";
    case "file": return false;
    case "multi-choice": return Array.isArray(value) && value.every(item => field.options.some(option => option.value === item));
    case "choice": return field.options.some(option => option.value === value);
    // This runs on every render, so accept any draft a number input reports (e.g. "1."), not only finished numbers.
    case "number": return typeof value === "string" && (value === "" || Number.isFinite(Number(value)));
  }
}

/** Keeps saved values that still fit the current definition; anything else falls back to the default. */
export function restoreForm(task: SkillTask, saved: unknown, today = localToday()): SkillTaskForm {
  const form = initialForm(task, today);
  if (!saved || typeof saved !== "object") return form;
  const values = saved as Record<string, unknown>;
  for (const field of task.fields) {
    const value = values[field.id];
    if (fitsControl(field, value)) form[field.id] = value;
  }
  return form;
}

/** Preview and submit use the same trimmed values, item limits and validation order. */
export function taskTextInput(field: Extract<SkillTaskField, { type: "text" }>, raw: string) {
  const { values, duplicates } = field.multiple ? skillTaskBatch(raw, field.split)
    : { values: raw.trim() ? [raw.trim()] : [], duplicates: 0 };
  const pattern = field.pattern && new RegExp(field.pattern);
  let tooLong = false;
  const invalid = values.filter(value => {
    if (field.max_length !== undefined && [...value].length > field.max_length) {
      tooLong = true;
      return true;
    }
    return pattern && !pattern.test(value);
  });
  let problem: SkillTaskProblem | null = skillTaskCountProblem(field, values.length);
  if (tooLong) problem = { kind: "too_long", limit: field.max_length! };
  else if (invalid.length && problem?.kind !== "max_items") problem = { kind: "pattern", values: invalid };
  else if (!values.length && field.required) problem = { kind: "required" };
  return { values, duplicates, invalid, problem };
}

export const MAX_TASK_FILES = 20;
export type RejectedTaskFile = { name: string; reason: "extension" | "limit" };

/** Keep the first valid files in picker/drop order. An invalid replacement preserves the old file. */
export function selectTaskFiles(field: SkillTaskFileField, current: readonly DesktopDraftAttachmentPayload[], selected: readonly DesktopDraftAttachmentPayload[]) {
  const items = field.multiple ? [...current] : [];
  const rejected: RejectedTaskFile[] = [];
  const limit = field.multiple ? MAX_TASK_FILES : 1;
  for (const file of selected) {
    const dot = file.name.lastIndexOf(".");
    const extension = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "";
    if (field.extensions?.length && !field.extensions.includes(extension)) {
      rejected.push({ name: file.name, reason: "extension" });
    } else if (items.some(item => item.attachment_id === file.attachment_id
      || (file.reference_key && item.reference_key === file.reference_key))) {
      continue;
    } else if (items.length >= limit) {
      rejected.push({ name: file.name, reason: "limit" });
    } else {
      items.push(file);
    }
  }
  return { items: items.length ? items : [...current], rejected };
}

export function dateProblem(field: SkillTaskDateField | SkillTaskDateRangeField, value: SkillTaskFormValue | undefined,
  { min, max }: ReturnType<typeof resolvedDateBounds>): SkillTaskProblem | undefined {
  if (min && max && min > max) return { kind: "date_bounds" };
  if (value !== undefined && (field.type === "date" ? typeof value !== "string" : !dateRange(value))) return { kind: "invalid_date" };
  const single = typeof value === "string" ? value : "";
  const { start, end } = field.type === "date-range" && dateRange(value) ? value : { start: single, end: single };
  if (!start && !end) return field.required ? { kind: "required" } : undefined;
  if (!start || !end) return { kind: "partial_range" };
  if (!isSkillTaskDate(start) || !isSkillTaskDate(end)) return { kind: "invalid_date" };
  if (min && (start < min || end < min)) return { kind: "date_min", limit: min };
  if (max && (start > max || end > max)) return { kind: "date_max", limit: max };
  if (start > end) return { kind: "date_order" };
  if (field.type === "date-range" && field.max_days && calendarDayDifference(start, end) + 1 > field.max_days) {
    return { kind: "max_days", limit: field.max_days };
  }
}

/** File names go in the parameters; their draft IDs travel separately in the same order. */
export function taskParams(task: SkillTask, form: SkillTaskForm,
  files: ReadonlyMap<string, { items: readonly DesktopDraftAttachmentPayload[] }> = new Map(), today = localToday()) {
  const params: SkillTaskParams = Object.create(null);
  const problems: Record<string, SkillTaskProblem> = Object.create(null);
  const attachmentIds: string[] = [];
  for (const field of task.fields) {
    const value = form[field.id];
    switch (field.type) {
      case "date":
      case "date-range": {
        const problem = dateProblem(field, value, resolvedDateBounds(field, today));
        if (problem) problems[field.id] = problem;
        else if (field.type === "date" && typeof value === "string" && value) params[field.id] = value;
        else if (dateRange(value) && value.start) params[field.id] = { start: value.start, end: value.end };
        break;
      }
      case "file": {
        const items = files.get(field.id)?.items ?? [];
        if (items.length) {
          params[field.id] = field.multiple ? items.map(item => item.name) : items[0]!.name;
          attachmentIds.push(...items.map(item => item.attachment_id));
        } else if (field.required) problems[field.id] = { kind: "file" };
        break;
      }
      case "text": {
        const raw = typeof value === "string" ? value : "";
        const { values, problem } = taskTextInput(field, raw);
        if (problem) problems[field.id] = problem;
        else if (values.length) params[field.id] = field.multiple ? values : values[0]!;
        break;
      }
      case "number": {
        const raw = typeof value === "string" ? value.trim() : "";
        if (!raw) { if (field.required) problems[field.id] = { kind: "required" }; break; }
        const number = Number(raw);
        if (!Number.isFinite(number)) problems[field.id] = { kind: "number" };
        else if (field.integer && !Number.isInteger(number)) problems[field.id] = { kind: "integer" };
        else if (field.min !== undefined && number < field.min) problems[field.id] = { kind: "min", limit: field.min };
        else if (field.max !== undefined && number > field.max) problems[field.id] = { kind: "max", limit: field.max };
        else params[field.id] = number;
        break;
      }
      case "choice": {
        const chosen = typeof value === "string" && field.options.some(option => option.value === value) ? value : "";
        if (chosen) params[field.id] = chosen;
        else if (field.required) problems[field.id] = { kind: "pick" };
        break;
      }
      case "multi-choice": {
        const picked = new Set(Array.isArray(value) ? value : []);
        const chosen = field.options.map(option => option.value).filter(item => picked.has(item));
        if (chosen.length) params[field.id] = chosen;
        else if (field.required) problems[field.id] = { kind: "pick" };
        break;
      }
      case "switch":
        params[field.id] = value === true;
        break;
    }
  }
  return { params, problems, attachmentIds };
}

const RESERVED = /^(?:true|false|yes|no|on|off|null|~|[-+.\d].*)$/i;
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N}_\-. ]*$/u;

/** A YAML scalar: plain when that cannot be misread, otherwise a JSON (double-quoted YAML) string. */
function scalar(value: string | number | boolean): string {
  if (typeof value !== "string") return String(value);
  return PLAIN.test(value) && !RESERVED.test(value) && !value.endsWith(" ") ? value : JSON.stringify(value);
}

/** The message that starts the run. The skill's SKILL.md says how to carry out each task id. */
export function taskPrompt(skill: string, task: SkillTask, params: SkillTaskParams): string {
  if (!isInvocableSkillName(skill)) throw new Error("Invalid skill name for / invocation: " + skill);
  const lines = Object.entries(params).flatMap(([key, value]) => Array.isArray(value)
    ? value.length ? [`  ${key}:`, ...value.map(item => `    - ${scalar(item)}`)] : [`  ${key}: []`]
    : dateRange(value) ? [`  ${key}: { start: ${scalar(value.start)}, end: ${scalar(value.end)} }`]
    : [`  ${key}: ${scalar(value)}`]);
  const attachments = task.fields.filter(field => field.type === "file").flatMap(field => {
    const names = params[field.id];
    return (Array.isArray(names) ? names : typeof names === "string" ? [names] : [])
      .map(name => `${field.id}（${field.label}）：${JSON.stringify(name)}`);
  });
  return [
    `/${skill}`,
    "",
    `工作台任务：${task.title}（${task.id}）`,
    "下面的参数已在表单中确认，不再重复询问；执行中遇到需要用户决定的情况照常提问。",
    "",
    "```yaml",
    `task: ${task.id}`,
    lines.length ? "params:" : "params: {}",
    ...lines,
    "```",
    ...(attachments.length ? ["", "请按以下顺序匹配本条消息中的文件引用，用对应的 Absolute path 读取文件。",
      ...attachments.map((item, index) => `${index + 1}. ${item}`)] : []),
  ].join("\n");
}

/** The parameters in words, in field order, for the run panel and history. */
export function runScope(task: SkillTask, params: SkillTaskParams, words: { on: string; off: string }): SkillTaskRun["scope"] {
  return task.fields.flatMap(field => {
    const value = params[field.id];
    if (value === undefined) return [];
    const label = (item: string) => "options" in field ? field.options.find(option => option.value === item)?.label ?? item : item;
    const text = Array.isArray(value) ? value.map(label).join("、")
      : typeof value === "boolean" ? value ? words.on : words.off
      : dateRange(value) ? `${value.start} – ${value.end}`
      : label(String(value));
    return [{ label: field.label, value: text }];
  });
}

/** One line for a history row: the first two values, shortened. */
export function scopeSummary(scope: SkillTaskRun["scope"]): string {
  return scope.slice(0, 2).map(item => item.value.length > 40 ? `${item.value.slice(0, 40)}…` : item.value).join(" · ");
}

/** Turn status plus pending questions or approvals, as the page shows it. */
export function runState(phase: SessionRunPhase | "missing", waiting: { question: boolean; approval: boolean }): SkillTaskRunState {
  if (phase !== "running") return phase;
  return waiting.question ? "waiting_input" : waiting.approval ? "waiting_approval" : "running";
}

export const settled = (state: SkillTaskRunState): boolean =>
  state === "completed" || state === "error" || state === "cancelled" || state === "missing";

/**
 * A deleted conversation answers `sessions.detail` with "session not found". The RPC code does not
 * survive the IPC hop, so the runtime's message is the signal; anything else is a real error.
 */
export const conversationDeleted = (error: unknown): boolean =>
  /\bsession not found\b/i.test(error instanceof Error ? error.message : String(error));

/**
 * Sent files, the reply and the failure are all matched by turn_id.
 * A single turn can contain multiple user messages, including answers to the assistant's questions.
 * The reply is every final text block in order (one response can hold several), else the last nonempty text.
 * The error is the turn's own failure message, kept apart from any text written before it failed.
 */
export function runOutcome(detail: Pick<SessionDetailPayload, "turns" | "items">, turnId: string): { files: SessionArtifactPayload[]; reply: string; error: string } {
  const files = new Map(detail.turns.filter(turn => turn.turn_id === turnId)
    .flatMap(turn => turn.artifacts.map(file => [file.artifact_id, file] as const)));
  let last = "", error = "";
  const final: string[] = [];
  for (const item of detail.items) {
    if (item.turn_id !== turnId) continue;
    if (item.kind === "error") {
      if (item.message.trim()) error = item.message.trim();
      continue;
    }
    if (item.kind !== "text" || !item.text.trim()) continue;
    last = item.text.trim();
    if (item.presentation === "final") final.push(last);
  }
  return { files: [...files.values()], reply: final.length ? final.join("\n\n") : last, error };
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const browserStorage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const MAX_RUNS = 10;
const key = (skill: string, task: string, what: "runs" | "form" | "full-access") => `lxe.workbench.skill-task.${skill}/${task}.${what}.v1`;

function readJson(name: string, storage: Storage | null): unknown {
  try { const raw = storage?.getItem(name); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function writeJson(name: string, value: unknown, storage: Storage | null): void {
  try { storage?.setItem(name, JSON.stringify(value)); } catch { /* History is a convenience; the sessions keep the real record. */ }
}

function validRun(value: unknown): SkillTaskRun | null {
  if (!value || typeof value !== "object") return null;
  const run = value as Record<string, unknown>;
  const text = (name: string) => typeof run[name] === "string" && run[name] ? run[name] as string : null;
  const id = text("id"), session = text("session_id"), turn = text("turn_id");
  if (!id || !session || !turn || typeof run.created_at !== "number") return null;
  const scope = Array.isArray(run.scope) ? run.scope.filter((item): item is { label: string; value: string } =>
    Boolean(item) && typeof item.label === "string" && typeof item.value === "string") : [];
  return { id, created_at: run.created_at, session_id: session, turn_id: turn, scope, ...(run.full_access === true ? { full_access: true } : {}) };
}

/** Newest first, per skill and task. Losing it only hides the shortcut; the conversations remain. */
export function loadRuns(skill: string, task: string, storage: Storage | null = browserStorage()): SkillTaskRun[] {
  const value = readJson(key(skill, task, "runs"), storage);
  return Array.isArray(value) ? value.map(validRun).filter((run): run is SkillTaskRun => run !== null) : [];
}

export function recordRun(skill: string, task: string, run: SkillTaskRun, storage: Storage | null = browserStorage()): SkillTaskRun[] {
  const runs = [run, ...loadRuns(skill, task, storage).filter(item => item.id !== run.id)].slice(0, MAX_RUNS);
  writeJson(key(skill, task, "runs"), runs, storage);
  return runs;
}

/** Drops one run from this page's history; the conversation and its files are left alone. */
export function forgetRun(skill: string, task: string, id: string, storage: Storage | null = browserStorage()): SkillTaskRun[] {
  const runs = loadRuns(skill, task, storage).filter(run => run.id !== id);
  writeJson(key(skill, task, "runs"), runs, storage);
  return runs;
}

export function loadForm(skill: string, task: SkillTask, storage: Storage | null = browserStorage(), today = localToday()): SkillTaskForm {
  return restoreForm(task, readJson(key(skill, task.id, "form"), storage), today);
}

export function saveForm(skill: string, task: SkillTask, form: SkillTaskForm, storage: Storage | null = browserStorage()): void {
  const saved = Object.fromEntries(task.fields.filter(field => field.type !== "file").map(field => [field.id, form[field.id]]));
  writeJson(key(skill, task.id, "form"), saved, storage);
}

type FullAccessPreference = { enabled: boolean; confirmed: boolean };

export function loadFullAccess(skill: string, task: string, storage: Storage | null = browserStorage()): FullAccessPreference {
  const saved = readJson(key(skill, task, "full-access"), storage);
  // The old switch only saved true after the person confirmed.
  if (typeof saved === "boolean") return { enabled: saved, confirmed: saved };
  if (saved && typeof saved === "object" && "enabled" in saved && typeof saved.enabled === "boolean") {
    return { enabled: saved.enabled, confirmed: "confirmed" in saved && saved.confirmed === true };
  }
  return { enabled: true, confirmed: false };
}

/** Older skills.list responses can omit the offer. */
export const runsWithFullAccess = (task: SkillTask, saved: boolean): boolean => task.full_access === "offer" && saved;

export function saveFullAccess(skill: string, task: string, value: FullAccessPreference, storage: Storage | null = browserStorage()): void {
  writeJson(key(skill, task, "full-access"), value, storage);
}
