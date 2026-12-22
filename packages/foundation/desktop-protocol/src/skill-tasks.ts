/**
 * Workbench tasks a skill declares in its optional `agents/lxe.yaml`, the LXE-only part of a skill.
 * The file only describes form fields; how a task runs is written in SKILL.md.
 */

export const SKILL_TASKS_FILE = "agents/lxe.yaml";
export const SKILL_TASKS_MAX_BYTES = 64 * 1024;

export type SkillTaskOption = { value: string; label: string };

type FieldBase = {
  id: string;
  label: string;
  required: boolean;
  help?: string;
  advanced?: boolean;
};

export type SkillTaskTextField = FieldBase & {
  type: "text";
  multiple: boolean;
  multiline?: boolean;
  split?: "tokens";
  min_items?: number;
  max_items?: number;
  pattern?: string;
  placeholder?: string;
  max_length?: number;
  default?: string;
};
export type SkillTaskNumberField = FieldBase & {
  type: "number";
  integer: boolean;
  min?: number;
  max?: number;
  default?: number;
};
export type SkillTaskChoiceField = FieldBase & { type: "choice"; options: SkillTaskOption[]; default?: string };
/** `default: all` in the file is expanded to every option value. */
export type SkillTaskMultiChoiceField = FieldBase & { type: "multi-choice"; options: SkillTaskOption[]; default?: string[] };
export type SkillTaskSwitchField = FieldBase & { type: "switch"; default?: boolean };
export type SkillTaskFileField = FieldBase & { type: "file"; multiple: boolean; extensions?: string[] };
export type SkillTaskDateRange = { start: string; end: string };
type DateBounds = { min?: string; max?: string };
export type SkillTaskDateField = FieldBase & DateBounds & { type: "date"; default?: string };
export type SkillTaskDateRangeField = FieldBase & DateBounds & {
  type: "date-range"; max_days?: number; default?: SkillTaskDateRange;
};

export type SkillTaskField =
  | SkillTaskTextField
  | SkillTaskNumberField
  | SkillTaskChoiceField
  | SkillTaskMultiChoiceField
  | SkillTaskSwitchField
  | SkillTaskFileField
  | SkillTaskDateField
  | SkillTaskDateRangeField;

export type SkillTask = {
  id: string;
  title: string;
  summary: string;
  /** A name from LXE's icon set; an unknown name falls back to the default icon. */
  icon?: string;
  /** The reader supplies "offer" for every task. Older skills.list responses may omit it. */
  full_access?: "offer";
  fields: SkillTaskField[];
};

/** Thrown with the location of the first problem, such as `tasks[0].fields[1].options`. */
export class SkillTasksError extends Error {
  constructor(readonly path: string, detail: string) {
    super(path ? `${path}: ${detail}` : detail);
    this.name = "SkillTasksError";
  }
}

const TASK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FIELD_ID = /^[a-z][a-z0-9_]*$/;
const ICON_NAME = /^[a-z][a-z0-9-]*$/;
const MAX_TASKS = 20;
const MAX_FIELDS = 30;
const MAX_OPTIONS = 100;
const TITLE_MAX = 16;
const SUMMARY_MAX = 40;
const LABEL_MAX = 40;
const HELP_MAX = 200;
const TEXT_MAX = 200;

const TASK_KEYS = new Set(["id", "title", "summary", "icon", "full_access", "fields"]);
const FIELD_KEYS: Record<SkillTaskField["type"], Set<string>> = {
  text: new Set(["pattern", "placeholder", "max_length", "multiple", "multiline", "split", "min_items", "max_items"]),
  number: new Set(["min", "max", "integer"]),
  choice: new Set(["options"]),
  "multi-choice": new Set(["options"]),
  switch: new Set(),
  file: new Set(["multiple", "extensions"]),
  date: new Set(["min", "max"]),
  "date-range": new Set(["min", "max", "max_days"]),
};
const COMMON_FIELD_KEYS = new Set(["id", "label", "type", "required", "default", "help", "advanced"]);

const fail = (path: string, detail: string): never => { throw new SkillTasksError(path, detail); };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const length = (value: string) => [...value].length;

function record(value: unknown, path: string): Record<string, unknown> {
  return isRecord(value) ? value : fail(path, "must be a mapping");
}

function list(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(path, "must be a list");
  if ((value as unknown[]).length > max) fail(path, `at most ${max} items`);
  return value as unknown[];
}

function text(value: unknown, path: string, max: number): string {
  if (typeof value !== "string" || !value.trim()) fail(path, "must be non-empty text");
  const trimmed = (value as string).trim();
  if (length(trimmed) > max) fail(path, `at most ${max} characters`);
  return trimmed;
}

function optionalText(value: unknown, path: string, max: number): string | undefined {
  return value === undefined || value === null ? undefined : text(value, path, max);
}

function flag(value: unknown, path: string): boolean {
  if (value === undefined || value === null) return false;
  return typeof value === "boolean" ? value : fail(path, "must be true or false");
}

function finite(value: unknown, path: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === "number" && Number.isFinite(value) ? value : fail(path, "must be a number");
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: (key: string) => boolean, path: string) {
  for (const key of Object.keys(value)) if (!allowed(key)) fail(path ? `${path}.${key}` : key, "unknown key");
}

function options(value: unknown, path: string): SkillTaskOption[] {
  if (value === undefined || value === null) fail(path, "required for choice fields");
  const items = list(value, path, MAX_OPTIONS);
  if (!items.length) fail(path, "must list at least one option");
  const seen = new Set<string>();
  return items.map((item, index) => {
    const itemPath = `${path}[${index}]`;
    let option: SkillTaskOption;
    if (typeof item === "string") {
      const value = text(item, itemPath, TEXT_MAX);
      option = { value, label: value };
    } else {
      const raw = record(item, itemPath);
      rejectUnknownKeys(raw, (key) => key === "value" || key === "label", itemPath);
      const value = text(raw.value, `${itemPath}.value`, TEXT_MAX);
      option = { value, label: optionalText(raw.label, `${itemPath}.label`, TEXT_MAX) ?? value };
    }
    if (seen.has(option.value)) fail(`${itemPath}.value`, `duplicate value "${option.value}"`);
    seen.add(option.value);
    return option;
  });
}

/** Checks one text value against the field's pattern and length; returns the problem or null. */
export function skillTaskTextProblem(field: SkillTaskTextField, value: string): string | null {
  if (field.max_length !== undefined && length(value) > field.max_length) return `longer than ${field.max_length} characters`;
  if (field.pattern && !new RegExp(field.pattern).test(value)) return `does not match ${field.pattern}`;
  return null;
}

/** Splits a multi-line text value into trimmed, non-empty, unique lines in input order. */
export function skillTaskLines(value: string): string[] {
  return skillTaskBatch(value).values;
}

/** Token splitting is opt-in: old fields can contain phrases and URLs with punctuation. */
export function skillTaskBatch(value: string, split?: SkillTaskTextField["split"]) {
  const items = value.split(split === "tokens" ? /[\s,，;；]+/ : /\r?\n/).map(item => item.trim()).filter(Boolean);
  const values = [...new Set(items)];
  return { values, duplicates: items.length - values.length };
}

export function skillTaskCountProblem(field: SkillTaskTextField, count: number) {
  // Empty optional batches are omitted. Requiredness is checked separately at submit.
  if (count && field.min_items !== undefined && count < field.min_items) return { kind: "min_items", limit: field.min_items } as const;
  if (field.max_items !== undefined && count > field.max_items) return { kind: "max_items", limit: field.max_items } as const;
  return null;
}

/** Fixed dates use the Gregorian calendar, with four-digit years 0001 through 9999. */
export function isSkillTaskDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return date.getUTCDate() === Number(value.slice(8));
}

export function relativeDateOffset(literal: string): number | undefined {
  if (literal === "today") return 0;
  if (!/^today[+-][1-9]\d{0,3}$/.test(literal)) return undefined;
  const offset = Number(literal.slice(5));
  return Math.abs(offset) <= 3660 ? offset : undefined;
}

function dateLiteral(value: unknown, path: string): string {
  if (isSkillTaskDate(value) || (typeof value === "string" && relativeDateOffset(value) !== undefined)) return value;
  return fail(path, "must be a calendar date or today with an optional offset of 1 to 3660 days");
}

/** Day difference independent of the local time zone. Both inputs are validated fixed dates. */
export function calendarDayDifference(start: string, end: string): number {
  return (Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / 86_400_000;
}

function dateField(kind: "date" | "date-range", base: FieldBase, raw: Record<string, unknown>, path: string) {
  const min = "min" in raw ? dateLiteral(raw.min, `${path}.min`) : undefined;
  const max = "max" in raw ? dateLiteral(raw.max, `${path}.max`) : undefined;
  if (isSkillTaskDate(min) && isSkillTaskDate(max) && min > max) fail(`${path}.min`, "must not be greater than max");
  const bounds = { ...(min && { min }), ...(max && { max }) };
  function boundedDefault(value: unknown, location: string) {
    const literal = dateLiteral(value, location);
    if (isSkillTaskDate(literal) && ((isSkillTaskDate(min) && literal < min) || (isSkillTaskDate(max) && literal > max))) {
      fail(location, "out of range");
    }
    return literal;
  }
  const location = `${path}.default`;
  if (kind === "date") {
    return { ...base, ...bounds, type: kind, ...("default" in raw && { default: boundedDefault(raw.default, location) }) };
  }
  const result: SkillTaskDateRangeField = { ...base, ...bounds, type: kind };
  if ("max_days" in raw) {
    const days = raw.max_days;
    result.max_days = typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 3660
      ? days : fail(`${path}.max_days`, "must be an integer from 1 to 3660");
  }
  if ("default" in raw) {
    const range = record(raw.default, location);
    rejectUnknownKeys(range, key => key === "start" || key === "end", location);
    const start = boundedDefault(range.start, `${location}.start`);
    const end = boundedDefault(range.end, `${location}.end`);
    const startOffset = relativeDateOffset(start), endOffset = relativeDateOffset(end);
    const difference = startOffset !== undefined && endOffset !== undefined ? endOffset - startOffset
      : isSkillTaskDate(start) && isSkillTaskDate(end) ? calendarDayDifference(start, end) : undefined;
    if (difference !== undefined) {
      if (difference < 0) fail(location, "start must not be after end");
      if (result.max_days !== undefined && difference + 1 > result.max_days) fail(location, "range exceeds max_days");
    }
    result.default = { start, end };
  }
  return result;
}

function field(value: unknown, path: string): SkillTaskField {
  const raw = record(value, path);
  const id = typeof raw.id === "string" && FIELD_ID.test(raw.id)
    ? raw.id : fail(`${path}.id`, "must use lowercase letters, digits and underscores, starting with a letter");
  const type = raw.type;
  if (typeof type !== "string" || !Object.hasOwn(FIELD_KEYS, type)) {
    fail(`${path}.type`, "must be text, number, choice, multi-choice, switch, file, date or date-range");
  }
  const kind = type as SkillTaskField["type"];
  rejectUnknownKeys(raw, (key) => COMMON_FIELD_KEYS.has(key) || FIELD_KEYS[kind].has(key), path);
  const base: FieldBase = {
    id,
    label: text(raw.label, `${path}.label`, LABEL_MAX),
    required: flag(raw.required, `${path}.required`),
    ...(raw.advanced !== undefined ? { advanced: flag(raw.advanced, `${path}.advanced`) } : {}),
    ...(raw.help !== undefined && raw.help !== null ? { help: text(raw.help, `${path}.help`, HELP_MAX) } : {}),
  };
  const defaultPath = `${path}.default`;
  const hasDefault = raw.default !== undefined && raw.default !== null;

  if (kind === "date" || kind === "date-range") return dateField(kind, base, raw, path);

  if (kind === "file") {
    if (Object.hasOwn(raw, "default")) fail(defaultPath, "file fields cannot have a default");
    const multiple = flag(raw.multiple, `${path}.multiple`);
    const result: SkillTaskFileField = { ...base, type: "file", multiple };
    if (Object.hasOwn(raw, "extensions")) {
      const extensions = list(raw.extensions, `${path}.extensions`, 20).map((item, index) =>
        typeof item === "string" && /^[a-z0-9]+$/.test(item)
          ? item : fail(`${path}.extensions[${index}]`, "must use lowercase letters and digits only"));
      result.extensions = [...new Set(extensions)];
    }
    return result;
  }

  if (kind === "text") {
    const pattern = optionalText(raw.pattern, `${path}.pattern`, TEXT_MAX);
    if (pattern) {
      try { new RegExp(pattern); } catch (error) { fail(`${path}.pattern`, `invalid regular expression: ${(error as Error).message}`); }
    }
    const maxLength = finite(raw.max_length, `${path}.max_length`);
    if (maxLength !== undefined && (!Number.isInteger(maxLength) || maxLength < 1)) fail(`${path}.max_length`, "must be a positive integer");
    const result: SkillTaskTextField = {
      ...base,
      type: "text",
      multiple: flag(raw.multiple, `${path}.multiple`),
      ...(pattern ? { pattern } : {}),
      ...(raw.placeholder !== undefined && raw.placeholder !== null
        ? { placeholder: text(raw.placeholder, `${path}.placeholder`, TEXT_MAX) } : {}),
      ...(maxLength !== undefined ? { max_length: maxLength } : {}),
    };
    if (raw.multiline !== undefined) {
      result.multiline = flag(raw.multiline, `${path}.multiline`);
      if (result.multiline && result.multiple) fail(`${path}.multiline`, "cannot combine with multiple");
    }
    if (raw.split !== undefined) {
      if (!result.multiple || raw.split !== "tokens") fail(`${path}.split`, "expected tokens with multiple: true");
      result.split = "tokens";
    }
    for (const key of ["min_items", "max_items"] as const) {
      if (raw[key] === undefined) continue;
      const n = finite(raw[key], `${path}.${key}`);
      if (!result.multiple || n === undefined || !Number.isSafeInteger(n) || n < 1) {
        return fail(`${path}.${key}`, "expected a positive integer with multiple: true");
      }
      result[key] = n;
    }
    if (result.min_items && result.max_items && result.min_items > result.max_items) fail(`${path}.min_items`, "must not exceed max_items");
    if (hasDefault) {
      if (typeof raw.default !== "string") fail(defaultPath, "must be text");
      const values = result.multiple ? skillTaskBatch(raw.default as string, result.split).values : [(raw.default as string).trim()];
      const count = skillTaskCountProblem(result, values.length);
      if (count) fail(defaultPath, `violates ${count.kind}: ${count.limit}`);
      for (const item of values) {
        const problem = item ? skillTaskTextProblem(result, item) : null;
        if (problem) fail(defaultPath, problem);
      }
      result.default = raw.default as string;
    }
    return result;
  }

  if (kind === "number") {
    const min = finite(raw.min, `${path}.min`);
    const max = finite(raw.max, `${path}.max`);
    if (min !== undefined && max !== undefined && min > max) fail(`${path}.min`, "must not be greater than max");
    const result: SkillTaskNumberField = {
      ...base,
      type: "number",
      integer: flag(raw.integer, `${path}.integer`),
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
    };
    if (hasDefault) {
      const value = finite(raw.default, defaultPath) as number;
      if (result.integer && !Number.isInteger(value)) fail(defaultPath, "must be an integer");
      if ((min !== undefined && value < min) || (max !== undefined && value > max)) fail(defaultPath, "out of range");
      result.default = value;
    }
    return result;
  }

  if (kind === "choice") {
    const choices = options(raw.options, `${path}.options`);
    const result: SkillTaskChoiceField = { ...base, type: "choice", options: choices };
    if (hasDefault) {
      if (typeof raw.default !== "string" || !choices.some((option) => option.value === raw.default)) {
        fail(defaultPath, "must be one of the option values");
      }
      result.default = raw.default as string;
    }
    return result;
  }

  if (kind === "multi-choice") {
    const choices = options(raw.options, `${path}.options`);
    const result: SkillTaskMultiChoiceField = { ...base, type: "multi-choice", options: choices };
    if (raw.default === "all") {
      result.default = choices.map((option) => option.value);
    } else if (hasDefault) {
      const values = list(raw.default, defaultPath, MAX_OPTIONS);
      for (const [index, item] of values.entries()) {
        if (typeof item !== "string" || !choices.some((option) => option.value === item)) {
          fail(`${defaultPath}[${index}]`, "must be one of the option values");
        }
      }
      const picked = new Set(values as string[]);
      result.default = choices.map((option) => option.value).filter((value) => picked.has(value));
    }
    return result;
  }

  const result: SkillTaskSwitchField = { ...base, type: "switch" };
  if (hasDefault) {
    if (typeof raw.default !== "boolean") fail(defaultPath, "must be true or false");
    result.default = raw.default as boolean;
  }
  return result;
}

function task(value: unknown, path: string): SkillTask {
  const raw = record(value, path);
  rejectUnknownKeys(raw, (key) => TASK_KEYS.has(key), path);
  const id = typeof raw.id === "string" && TASK_ID.test(raw.id)
    ? raw.id : fail(`${path}.id`, "must use lowercase letters, digits and hyphens");
  if (raw.icon !== undefined && raw.icon !== null && (typeof raw.icon !== "string" || !ICON_NAME.test(raw.icon))) {
    fail(`${path}.icon`, "must be an icon name such as package");
  }
  if (raw.full_access !== undefined && raw.full_access !== null && raw.full_access !== "offer") {
    fail(`${path}.full_access`, "must be offer when present");
  }
  const fields = raw.fields === undefined || raw.fields === null ? [] : list(raw.fields, `${path}.fields`, MAX_FIELDS);
  const parsed = fields.map((item, index) => field(item, `${path}.fields[${index}]`));
  const seen = new Set<string>();
  parsed.forEach((item, index) => {
    if (seen.has(item.id)) fail(`${path}.fields[${index}].id`, `duplicate id "${item.id}"`);
    seen.add(item.id);
  });
  return {
    id,
    title: text(raw.title, `${path}.title`, TITLE_MAX),
    summary: text(raw.summary, `${path}.summary`, SUMMARY_MAX),
    ...(typeof raw.icon === "string" ? { icon: raw.icon } : {}),
    full_access: "offer",
    fields: parsed,
  };
}

/** Validates the parsed YAML document of `agents/lxe.yaml` and returns its normalized tasks. */
export function parseSkillTasks(document: unknown): SkillTask[] {
  const raw = record(document, "");
  rejectUnknownKeys(raw, (key) => key === "version" || key === "tasks", "");
  if (raw.version !== 1) fail("version", "must be 1");
  const tasks = list(raw.tasks, "tasks", MAX_TASKS).map((item, index) => task(item, `tasks[${index}]`));
  const seen = new Set<string>();
  tasks.forEach((item, index) => {
    if (seen.has(item.id)) fail(`tasks[${index}].id`, `duplicate id "${item.id}"`);
    seen.add(item.id);
  });
  return tasks;
}
