import { Check } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { Picker } from "../../shared/ui/picker";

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

export function TimeField({ name, label, value, onChange }: { name: string; label: string; value: string; onChange(value: string): void }) {
  const copy = useUiText().automations.schedule;
  return <Picker name={name} label={label} value={value}>{close => <div className="automation-time-columns">{[copy.hours, copy.minutes].map((label, col) =>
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
