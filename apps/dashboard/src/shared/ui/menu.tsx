import { createContext, isValidElement, useCallback, useContext, useId, useImperativeHandle, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { ICON } from "../icon-size";
import { Popover, type Placement, type PopoverProps } from "./popover";
import "./menu.css";

export function useMenu({ placement }: { placement?: Placement } = {}) {
  const id = useId();
  const [startAt, setStartAt] = useState<"first" | "last" | null>(null);
  const open = startAt !== null;
  const setOpen = useCallback((value: boolean) => setStartAt(value ? "first" : null), []);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return {
    open, setOpen,
    triggerProps: {
      ref: setTrigger,
      "aria-haspopup": "menu" as const,
      "aria-expanded": open,
      "aria-controls": open ? id : undefined,
      popoverTarget: open ? id : undefined,
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        setOpen(!open);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        setStartAt(event.key === "ArrowUp" ? "last" : "first");
      },
    },
    menuProps: { id, open, onOpenChange: setOpen, anchor: trigger, focusTarget: trigger, placement, focusLast: startAt === "last" },
  };
}

interface MenuProps extends Pick<PopoverProps, "id" | "open" | "onOpenChange" | "anchor" | "focusTarget" | "placement" | "className" | "ref"> {
  label: string;
  children: ReactNode;
  focusLast?: boolean;
  wrapLabels?: boolean;
}

const SelectContext = createContext<(action: () => void) => void>(action => action());

function enabledItems(menu: HTMLElement) {
  return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"], button, summary')].filter(item =>
    !item.matches(':disabled, [aria-disabled="true"]') && !item.closest("[inert]") && item.checkVisibility({ visibilityProperty: true }));
}

export function Menu({ label, className, children, open, onOpenChange, anchor, focusTarget = anchor,
  focusLast = false, wrapLabels = false, ref, ...props }: MenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => menu.current!, []);
  useLayoutEffect(() => {
    if (open && anchor) enabledItems(menu.current!).at(focusLast ? -1 : 0)?.focus();
  }, [open, anchor, focusLast]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") { onOpenChange(false); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = enabledItems(event.currentTarget);
    const current = items.indexOf(document.activeElement as HTMLElement);
    if (!items.length) return;
    const index = event.key === "Home" ? 0 : event.key === "End" ? -1
      : event.key === "ArrowUp" ? Math.max(current, 0) - 1 : (current + 1) % items.length;
    items.at(index)?.focus();
  }

  function select(action: () => void) {
    // A selected action can immediately open a dialog, which captures its opener synchronously.
    if (menu.current?.matches(":popover-open")) menu.current.hidePopover();
    focusTarget?.focus({ preventScroll: true });
    onOpenChange(false);
    action();
  }

  return <Popover {...props} anchor={anchor} focusTarget={focusTarget} open={open} onOpenChange={onOpenChange}
    ref={menu} role="menu" aria-label={label} data-wrap-labels={wrapLabels || undefined}
    className={["ui-menu", className].filter(Boolean).join(" ")} onKeyDown={navigate}>
    <SelectContext.Provider value={select}>{children}</SelectContext.Provider>
  </Popover>;
}

interface MenuItemProps {
  icon?: LucideIcon | ReactElement;
  description?: ReactNode;
  detail?: ReactNode;
  tone?: "default" | "danger";
  disabled?: boolean;
  onSelect(): void;
  children: ReactNode;
  title?: string;
  className?: string;
}

function Item({ icon: Icon, tone = "default", disabled, onSelect, children, title, className, checked, detail, description }:
  MenuItemProps & { checked?: boolean }) {
  const select = useContext(SelectContext);
  return <button type="button" role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked}
    className={["ui-menu-item", className].filter(Boolean).join(" ")} data-tone={tone} title={title}
    tabIndex={-1} disabled={disabled} onClick={() => select(onSelect)}>
    {Icon && (isValidElement(Icon) ? Icon : <Icon aria-hidden="true" size={ICON.sm} />)}
    <span className="ui-menu-item-copy">
      <span className="ui-menu-item-text">{children}</span>
      {description != null && <span className="ui-menu-item-description">{description}</span>}
    </span>
    {detail != null && <span className="ui-menu-item-detail">{detail}</span>}
    {checked && <Check aria-hidden="true" size={ICON.sm} />}
  </button>;
}

export function MenuItem(props: MenuItemProps) {
  return <Item {...props} />;
}

export function MenuItemRadio(props: Pick<MenuItemProps, "icon" | "description" | "detail" | "disabled" | "onSelect" | "children" | "title"> & {
  checked: boolean;
}) {
  return <Item {...props} />;
}

export function MenuSeparator() {
  return <div role="separator" className="ui-menu-separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="ui-menu-label">{children}</div>;
}
