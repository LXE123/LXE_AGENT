import { useLayoutEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Tooltip } from "./tooltip";
import "./tabs.css";

interface NavItem<T extends string> {
  id: T;
  label: string;
}
interface NavigationProps<T extends string> {
  label: string;
  value: T;
  className?: string;
}

interface TabsProps<T extends string> extends NavigationProps<T> {
  variant?: "default" | "metrics";
  items: readonly (NavItem<T> & { adornment?: ReactNode; tooltip?: string })[];
  onValueChange(value: T): void;
  children: ReactNode;
}

/** An in-page panel. The selected tab is the list's single keyboard stop. */
export function Tabs<T extends string>({ label, value, onValueChange, items, className, variant, children }: TabsProps<T>) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const keyboardTarget = useRef<T | null>(null);
  useLayoutEffect(() => {
    const active = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (keyboardTarget.current === value) active?.focus({ preventScroll: true });
    keyboardTarget.current = null;
    active?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [value]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      case "ArrowLeft":
      case "ArrowRight": {
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        const step = (event.key === "ArrowRight") !== rtl ? 1 : -1;
        next = (index + step + items.length) % items.length;
        break;
      }
      default: return;
    }
    event.preventDefault();
    const target = items[next]!.id;
    if (value === target) {
      list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    } else {
      keyboardTarget.current = target;
      onValueChange(target);
    }
  }

  return <>
    <div ref={list} role="tablist" data-variant={variant} aria-label={label} className={className ? `ui-tabs ${className}` : "ui-tabs"}>
      {items.map(({ id: itemId, label, adornment, tooltip }, index) => {
        const selected = value === itemId;
        const activate = () => { if (!selected) onValueChange(itemId); };
        return <Tooltip key={itemId} content={tooltip}>
          <button id={`${id}-tab-${encodeURIComponent(itemId)}`} type="button" role="tab" className="ui-tab-item"
            aria-selected={selected} aria-controls={`${id}-panel`} tabIndex={selected ? 0 : -1}
            onFocus={activate} onClick={activate} onKeyDown={event => navigate(event, index)}>
            {label}{adornment}
          </button>
        </Tooltip>;
      })}
    </div>
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${encodeURIComponent(value)}`}>{children}</div>
  </>;
}

interface ViewNavProps<T extends string> extends NavigationProps<T> {
  items: readonly NavItem<T>[];
  variant?: "default" | "inline";
  onSelect(value: T): void;
}

/** Page navigation keeps every destination in the normal Tab order. */
export function ViewNav<T extends string>({ label, value, onSelect, items, className, variant }: ViewNavProps<T>) {
  return <nav aria-label={label} data-variant={variant} className={className ? `ui-view-nav ${className}` : "ui-view-nav"}>
    {items.map(item => <button key={item.id} type="button" className="ui-tab-item"
      aria-current={value === item.id ? "page" : undefined} onClick={() => onSelect(item.id)}>
      {item.label}
    </button>)}
  </nav>;
}
