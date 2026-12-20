import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ICON } from "../icon-size";
import { useUiText, type UiText } from "../i18n";
import { Button } from "./button";
import { Picker } from "./picker";
import "./date-field.css";

type CalendarProps = {
  value: string;
  min?: string;
  max?: string;
  copy: UiText["datePicker"];
  onChange(value: string): void;
};

function Calendar({ value, min, max, copy, onChange }: CalendarProps) {
  const today = Temporal.Now.plainDateISO();
  const lower = min ? Temporal.PlainDate.from(min) : undefined;
  const upper = max ? Temporal.PlainDate.from(max) : undefined;
  const beforeMin = (day: Temporal.PlainDate) => lower !== undefined && Temporal.PlainDate.compare(day, lower) < 0;
  const afterMax = (day: Temporal.PlainDate) => upper !== undefined && Temporal.PlainDate.compare(day, upper) > 0;
  function boundedCursor(day: Temporal.PlainDate) {
    if (lower && beforeMin(day)) return lower;
    if (upper && afterMax(day)) return upper;
    return day;
  }
  const [cursor, setCursor] = useState(() => boundedCursor(value ? Temporal.PlainDate.from(value) : today));
  const root = useRef<HTMLDivElement>(null);
  const month = cursor.with({ day: 1 });
  const first = month.subtract({ days: month.dayOfWeek - 1 });
  useEffect(() => { root.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(); }, [cursor]);
  function navigate(event: KeyboardEvent) {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    let next: Temporal.PlainDate;
    if (delta !== undefined) next = cursor.add({ days: delta });
    else if (event.key === "Home") next = cursor.subtract({ days: cursor.dayOfWeek - 1 });
    else if (event.key === "End") next = cursor.add({ days: 7 - cursor.dayOfWeek });
    else if (event.key === "PageUp" || event.key === "PageDown") next = cursor.add({ months: event.key === "PageUp" ? -1 : 1 });
    else return;
    event.preventDefault();
    setCursor(boundedCursor(next));
  }

  return <div ref={root} className="ui-calendar">
    <div className="ui-calendar-heading">
      <button className="ui-calendar-arrow" type="button" aria-label={copy.previous} disabled={beforeMin(month.subtract({ days: 1 }))}
        onClick={() => setCursor(boundedCursor(cursor.subtract({ months: 1 })))}><ChevronLeft size={ICON.md}/></button>
      <strong aria-live="polite">{copy.month(month.year, month.month)}</strong>
      <button className="ui-calendar-arrow" type="button" aria-label={copy.next} disabled={afterMax(month.add({ months: 1 }))}
        onClick={() => setCursor(boundedCursor(cursor.add({ months: 1 })))}><ChevronRight size={ICON.md}/></button>
    </div>
    <div className="ui-calendar-week" aria-hidden="true">{copy.week.map(day => <span key={day}>{day}</span>)}</div>
    <div role="grid" aria-label={copy.choose} onKeyDown={navigate}>{Array.from({ length: 6 }, (_, row) => <div role="row" key={row}>{Array.from({ length: 7 }, (_, col) => {
      const day = first.add({ days: row * 7 + col }), iso = day.toString();
      return <button className="ui-calendar-day" type="button" role="gridcell" key={iso} tabIndex={day.equals(cursor) ? 0 : -1}
        aria-label={copy.day(day.year, day.month, day.day)} aria-selected={iso === value} aria-current={day.equals(today) ? "date" : undefined}
        disabled={beforeMin(day) || afterMax(day)} data-outside={day.month !== month.month} onClick={() => onChange(iso)}>{day.day}</button>;
    })}</div>)}</div>
  </div>;
}

type DateFieldProps = Omit<CalendarProps, "copy"> & {
  name: string; label: string; disabled?: boolean; invalid?: boolean; describedBy?: string;
  clearable?: boolean; copy?: UiText["datePicker"];
};

export function DateField({ name, label, value, min, max, onChange, disabled, clearable, invalid, describedBy, copy: override }: DateFieldProps) {
  const defaultCopy = useUiText().datePicker;
  const copy = override ?? defaultCopy;
  const date = value ? Temporal.PlainDate.from(value) : undefined;
  return <Picker wide name={name} label={label} value={date ? copy.day(date.year, date.month, date.day) : ""}
    placeholder={copy.placeholder} disabled={disabled} invalid={invalid} describedBy={describedBy}>{close => <>
      <Calendar value={value} min={min} max={max} copy={copy} onChange={day => { onChange(day); close(); }}/>
      {clearable && value && <Button variant="ghost" size="sm" onClick={() => { onChange(""); close(); }}>{copy.clear}</Button>}
    </>}</Picker>;
}
