import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Popover } from "./popover";
import { SelectButton } from "./field";

export function Picker({ name, label, value, children, wide = false, placeholder = "请选择", disabled, invalid, describedBy }: {
  name: string; label: string; value: string; wide?: boolean; disabled?: boolean;
  invalid?: boolean; describedBy?: string; placeholder?: string;
  children(close: () => void): ReactNode;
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
  return <div className="ui-picker">
    <SelectButton name={name} ref={setTrigger} disabled={disabled} aria-invalid={invalid} aria-describedby={describedBy} aria-label={`${label}：${value || placeholder}`}
      aria-expanded={open} aria-controls={id} popoverTarget={id}
      onClick={event => { event.preventDefault(); setOpen(!open); }}>{value || placeholder}</SelectButton>
    <Popover id={id} ref={popup} open={open} onOpenChange={setOpen} anchor={trigger} placement="bottom-end"
      role="group" aria-label={label} className={wide ? "ui-picker-popup ui-calendar-popup" : "ui-picker-popup"}>
      {open && children(close)}
    </Popover>
  </div>;
}
