import { Temporal } from "@js-temporal/polyfill";
import type { AutomationDefinition, AutomationSchedule } from "@lxe/desktop-protocol";
import type { automationsZh } from "../../shared/text/automations";

export function localTime(at: number, zone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: "minute" });
}
export function instant(value: string, zone: string): number {
  return Temporal.PlainDateTime.from(value).toZonedDateTime(zone, { disambiguation: "reject" }).epochMilliseconds;
}

export const weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Weekday = typeof weekdays[number];
const frequencies = ["daily", "weekly", "monthly", "yearly"] as const;
export type Frequency = typeof frequencies[number];
const isFrequency = (value: string): value is Frequency => frequencies.some(frequency => frequency === value);
export type ScheduleMode = Frequency | "weekdays" | "custom" | "once" | "interval" | "preserved";
export interface ScheduleDraft {
  mode: ScheduleMode;
  frequency: Frequency;
  every: number;
  weekdays: Weekday[];
  monthDay: number;
  month: number;
  time: string;
  startDate: string;
  onceAt: string;
  minutes: number;
}

export function newScheduleDraft(zone: string, now = Date.now()): ScheduleDraft {
  const today = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone);
  return { mode: "daily", frequency: "daily", every: 1, weekdays: [weekdays[today.dayOfWeek - 1]],
    monthDay: today.day, month: today.month, time: "09:00", startDate: today.toPlainDate().toString(),
    onceAt: localTime(today.add({ hours: 1 }).with({ minute: 0, second: 0, millisecond: 0 }).epochMilliseconds, zone), minutes: 60 };
}

const number = (text: string | undefined, fallback: number, min: number, max: number): number | null => {
  if (text === undefined) return fallback;
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
};

// Read only the subset the form can express without changing its meaning.
// More complex rules remain intact and can still be previewed/saved by the editor.
export function scheduleDraft(definition: Pick<AutomationDefinition, "schedule" | "timezone">): ScheduleDraft {
  const { schedule, timezone } = definition;
  const anchor = schedule.kind === "once" ? schedule.at : schedule.kind === "rrule" ? schedule.start_at : Date.now();
  const draft = newScheduleDraft(timezone, anchor);
  if (schedule.kind === "once") return { ...draft, mode: "once", onceAt: localTime(schedule.at, timezone) };
  if (schedule.kind === "interval") return { ...draft, mode: "interval", minutes: schedule.minutes };
  const preserved = { ...draft, mode: "preserved" as const };
  const parts = schedule.rule.trim().replace(/^RRULE:/i, "").toUpperCase().split(";");
  const fields: Record<string, string> = {};
  for (const part of parts) {
    const match = /^([A-Z]+)=([^=;]+)$/.exec(part);
    if (!match || fields[match[1]] !== undefined) return preserved;
    fields[match[1]] = match[2];
  }
  const frequency = fields.FREQ?.toLowerCase();
  if (!isFrequency(frequency)) return preserved;
  const allowed = ["FREQ", "INTERVAL", "BYHOUR", "BYMINUTE", "BYSECOND", "WKST",
    ...(frequency === "weekly" ? ["BYDAY"] : []),
    ...(frequency === "monthly" || frequency === "yearly" ? ["BYMONTHDAY"] : []),
    ...(frequency === "yearly" ? ["BYMONTH"] : [])];
  if (Object.keys(fields).some(key => !allowed.includes(key)) || (fields.WKST && fields.WKST !== "MO")) return preserved;
  // YEARLY with BYMONTHDAY but no BYMONTH expands across all months of eligible
  // years. Filling in the anchor month would silently remove occurrences.
  if (frequency === "yearly" && fields.BYMONTHDAY !== undefined && fields.BYMONTH === undefined) return preserved;
  const start = Temporal.Instant.fromEpochMilliseconds(anchor).toZonedDateTimeISO(timezone);
  const every = number(fields.INTERVAL, 1, 1, 999);
  const hour = number(fields.BYHOUR, start.hour, 0, 23), minute = number(fields.BYMINUTE, start.minute, 0, 59);
  const second = number(fields.BYSECOND, start.second, 0, 0);
  const monthDay = number(fields.BYMONTHDAY, start.day, 1, 31), month = number(fields.BYMONTH, start.month, 1, 12);
  if (every === null || hour === null || minute === null || second !== 0 || monthDay === null || month === null) return preserved;
  const selected = fields.BYDAY?.split(",") ?? draft.weekdays;
  if (selected.some(day => !weekdays.includes(day as Weekday)) || new Set(selected).size !== selected.length) return preserved;
  const days = weekdays.filter(day => selected.includes(day));
  const mode = every !== 1 ? "custom" : frequency === "weekly" && days.join() === "MO,TU,WE,TH,FR" ? "weekdays" : frequency;
  return { ...draft, mode, frequency, every, weekdays: days, monthDay, month,
    time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
}

export function changeScheduleMode(draft: ScheduleDraft, mode: ScheduleMode, zone?: string, now = Date.now()): ScheduleDraft {
  const frequency = mode === "weekdays" ? "weekly" : isFrequency(mode) ? mode : draft.frequency;
  return { ...draft, ...(mode === "once" && draft.mode !== "once" && zone ? { onceAt: newScheduleDraft(zone, now).onceAt } : {}), mode, frequency, every: mode === "custom" ? draft.every : 1,
    weekdays: mode === "weekdays" ? ["MO", "TU", "WE", "TH", "FR"] : draft.weekdays };
}

export function calendarFrequency(draft: ScheduleDraft): Frequency {
  return draft.mode === "custom" ? draft.frequency : draft.mode === "weekdays" ? "weekly" : draft.mode as Frequency;
}

type ScheduleIssue =
  | { code: "resetSchedule" | "missingOnceTime" | "invalidTime" | "missingWeekday" | "invalidMonth" }
  | { code: "intervalMinutes" | "repeatInterval" | "monthDay"; min: number; max: number };

export class ScheduleValidationError extends Error {
  constructor(readonly issue: ScheduleIssue) {
    super(issue.code);
  }
}

export function buildSchedule(draft: ScheduleDraft, zone: string): AutomationSchedule {
  if (draft.mode === "preserved") throw new ScheduleValidationError({ code: "resetSchedule" });
  if (draft.mode === "once") {
    if (!draft.onceAt || !draft.onceAt.includes("T")) throw new ScheduleValidationError({ code: "missingOnceTime" });
    return { kind: "once", at: instant(draft.onceAt, zone) };
  }
  if (draft.mode === "interval") {
    if (!Number.isInteger(draft.minutes) || draft.minutes < 1 || draft.minutes > 525600) throw new ScheduleValidationError({ code: "intervalMinutes", min: 1, max: 525600 });
    return { kind: "interval", minutes: draft.minutes };
  }
  const frequency = calendarFrequency(draft), every = draft.mode === "custom" ? draft.every : 1;
  if (!isFrequency(frequency) || !Number.isInteger(every) || every < 1 || every > 999) throw new ScheduleValidationError({ code: "repeatInterval", min: 1, max: 999 });
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time)) throw new ScheduleValidationError({ code: "invalidTime" });
  const [hour, minute] = draft.time.split(":").map(Number);
  const parts = [`FREQ=${frequency.toUpperCase()}`, ...(every === 1 ? [] : [`INTERVAL=${every}`])];
  if (frequency === "weekly") {
    const selected = draft.mode === "weekdays" ? weekdays.slice(0, 5) : weekdays.filter(day => draft.weekdays.includes(day));
    if (!selected.length) throw new ScheduleValidationError({ code: "missingWeekday" });
    parts.push(`BYDAY=${selected.join(",")}`);
  }
  if (frequency === "monthly" || frequency === "yearly") {
    if (!Number.isInteger(draft.monthDay) || draft.monthDay < 1 || draft.monthDay > 31) throw new ScheduleValidationError({ code: "monthDay", min: 1, max: 31 });
    if (frequency === "yearly") {
      if (!Number.isInteger(draft.month) || draft.month < 1 || draft.month > 12) throw new ScheduleValidationError({ code: "invalidMonth" });
      // A leap year permits Feb 29; the scheduler skips years without that date.
      Temporal.PlainDate.from({ year: 2000, month: draft.month, day: draft.monthDay }, { overflow: "reject" });
      parts.push(`BYMONTH=${draft.month}`);
    }
    parts.push(`BYMONTHDAY=${draft.monthDay}`);
  }
  parts.push(`BYHOUR=${hour}`, `BYMINUTE=${minute}`);
  return { kind: "rrule", rule: parts.join(";"), start_at: Temporal.PlainDate.from(draft.startDate).toZonedDateTime(zone).epochMilliseconds };
}

type ScheduleText = typeof automationsZh.automations.schedule;

export function draftLabel(draft: ScheduleDraft, text: ScheduleText): string {
  if (draft.mode === "preserved") return text.preserved;
  if (draft.mode === "once") return text.modes.once;
  if (draft.mode === "interval") return text.everyUnits(draft.minutes, text.unit("minutes", draft.minutes));
  if (draft.mode === "weekdays") return text.atTime(text.modes.weekdays, draft.time);
  const frequency = calendarFrequency(draft), every = draft.mode === "custom" ? draft.every : 1;
  let label = every === 1 ? text.modes[frequency] : text.everyUnits(every, text.unit(frequency, every));
  if (frequency === "weekly") label = text.onWeekdays(label, weekdays.filter(day => draft.weekdays.includes(day)).map(day => text.weekdays[day]));
  if (frequency === "monthly") label = text.onMonthDay(label, draft.monthDay);
  if (frequency === "yearly") label = text.onYearDay(label, draft.month, draft.monthDay);
  return text.atTime(label, draft.time);
}

export function scheduleLabel(definition: AutomationDefinition, text: ScheduleText): string {
  return draftLabel(scheduleDraft(definition), text);
}
