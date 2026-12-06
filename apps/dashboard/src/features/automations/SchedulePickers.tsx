import { Popover } from "../../shared/ui/popover";
import { SelectButton } from "../../shared/ui/field";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeft, ChevronRight, Check } from "lucide-react";
import { ICON } from "../../shared/icon-size";

function Picker({ name, label, value, children, wide = false }: {
  name: string; label: string; value: string; wide?: boolean; children(close: () => void): ReactNode;
}) {
  const id = useId();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); trigger?.focus(); };
  useLayoutEffect(() => {
    if (!open) return;
    const selected = popup.current!.querySelectorAll<HTMLElement>('[tabindex="0"]');
    // For the time picker, reveal the current minute as well as the focused hour.
    selected.forEach(control => control.scrollIntoView({ block: "nearest" }));
    selected[0]?.focus();
  }, [open]);
  return <div className="automation-picker">
    <SelectButton name={name} ref={setTrigger} aria-label={`${label}：${value || "请选择"}`}
      aria-expanded={open} aria-controls={id} popoverTarget={id}
      onClick={event => { event.preventDefault(); setOpen(!open); }}>{value || "请选择"}</SelectButton>
    <Popover id={id} ref={popup} open={open} onOpenChange={setOpen} anchor={trigger} placement="bottom-end"
      role="group" aria-label={label} className={wide ? "automation-picker-popup automation-calendar-popup" : "automation-picker-popup"}>
      {open && children(close)}
    </Popover>
  </div>;
}

export function ChoiceField({ name, label, value, options, onChange }: {
  name: string; label: string; value: string; options: ReadonlyArray<readonly [string, string]>; onChange(value: string): void;
}) {
  return <Picker name={name} label={label} value={options.find(item => item[0] === value)?.[1] ?? value}>{close =>
    <div role="listbox" aria-label={label} onKeyDown={event => {
      const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
      const index = buttons.indexOf(document.activeElement as HTMLElement);
      const next = event.key === "ArrowDown" ? (index + 1) % buttons.length : event.key === "ArrowUp" ? (index - 1 + buttons.length) % buttons.length
        : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : null;
      if (next !== null) { event.preventDefault(); buttons[next]?.focus(); }
    }}>{options.map(([key, text]) => <button className="automation-picker-option" type="button" role="option" key={key} data-value={key} aria-selected={key === value} tabIndex={key === value ? 0 : -1}
      onClick={() => { onChange(key); close(); }}>{text}{key === value && <Check size={ICON.sm}/>}</button>)}</div>
  }</Picker>;
}

function Calendar({ value, onChange }: { value: string; onChange(value: string): void }) {
  const selected = value ? Temporal.PlainDate.from(value) : Temporal.Now.plainDateISO();
  const [cursor, setCursor] = useState(selected);
  const root = useRef<HTMLDivElement>(null);
  const month = cursor.with({ day: 1 });
  const first = month.subtract({ days: month.dayOfWeek - 1 });
  useEffect(() => { root.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(); }, [cursor.toString()]);
  function navigate(event: React.KeyboardEvent) {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (delta !== undefined) { event.preventDefault(); setCursor(cursor.add({ days: delta })); }
    else if (["PageUp", "PageDown", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      setCursor(event.key === "Home" ? cursor.subtract({ days: cursor.dayOfWeek - 1 }) : event.key === "End" ? cursor.add({ days: 7 - cursor.dayOfWeek }) : cursor.add({ months: event.key === "PageUp" ? -1 : 1 }));
    }
  }
  return <div ref={root} className="automation-calendar">
    <div className="automation-calendar-heading"><button className="automation-month-arrow" type="button" aria-label="上个月" onClick={() => setCursor(cursor.subtract({ months: 1 }))}><ChevronLeft size={ICON.md}/></button><strong aria-live="polite">{month.year} 年 {month.month} 月</strong><button className="automation-month-arrow" type="button" aria-label="下个月" onClick={() => setCursor(cursor.add({ months: 1 }))}><ChevronRight size={ICON.md}/></button></div>
    <div className="automation-calendar-week" aria-hidden="true">{["一", "二", "三", "四", "五", "六", "日"].map(day => <span key={day}>{day}</span>)}</div>
    <div role="grid" aria-label="选择日期" onKeyDown={navigate}>{Array.from({ length: 6 }, (_, row) => <div role="row" key={row}>{Array.from({ length: 7 }, (_, col) => {
      const day = first.add({ days: row * 7 + col }), iso = day.toString();
      return <button className="automation-day" type="button" role="gridcell" key={iso} tabIndex={iso === cursor.toString() ? 0 : -1}
        aria-label={`${day.year}年${day.month}月${day.day}日`} aria-selected={iso === value} aria-current={iso === Temporal.Now.plainDateISO().toString() ? "date" : undefined}
        data-outside={day.month !== month.month} onClick={() => onChange(iso)}>{day.day}</button>;
    })}</div>)}</div>
  </div>;
}

export function DateField({ name, label, value, onChange }: { name: string; label: string; value: string; onChange(value: string): void }) {
  const date = value ? Temporal.PlainDate.from(value) : undefined;
  return <Picker wide name={name} label={label} value={date ? `${date.year}年${date.month}月${date.day}日` : ""}>{close =>
    <Calendar value={value} onChange={value => { onChange(value); close(); }}/>
  }</Picker>;
}

export function TimeField({ name, label, value, onChange }: { name: string; label: string; value: string; onChange(value: string): void }) {
  return <Picker name={name} label={label} value={value}>{close => <div className="automation-time-columns">{["小时", "分钟"].map((label, col) =>
    <div key={label}><span>{label}</span><div role="listbox" aria-label={label} onKeyDown={event => {
      const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
      const index = options.indexOf(document.activeElement as HTMLElement);
      const next = event.key === "ArrowDown" ? (index + 1) % options.length : event.key === "ArrowUp" ? (index - 1 + options.length) % options.length : event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : null;
      if (next !== null) { event.preventDefault(); options[next]?.focus(); }
    }}>{Array.from({ length: col ? 60 : 24 }, (_, index) => {
      const part = String(index).padStart(2, "0"), selected = part === (value || "09:00").split(":")[col];
      return <button className="automation-picker-option" type="button" key={part} role="option" aria-selected={selected} tabIndex={selected ? 0 : -1}
        onClick={() => { const parts = (value || "09:00").split(":"); parts[col] = part; onChange(parts.join(":")); if (col) close(); }}>{part}</button>;
    })}</div></div>)}</div>}</Picker>;
}
