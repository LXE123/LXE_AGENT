import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, type HTMLAttributes, type Ref } from "react";
import "./popover.css";

export type Placement = "bottom-start" | "bottom-end" | "top-start" | "top-end";

export interface PopoverProps extends Omit<HTMLAttributes<HTMLDivElement>, "popover"> {
  open: boolean;
  onOpenChange(open: boolean): void;
  anchor: HTMLElement | null;
  placement?: Placement;
  restoreFocus?: boolean;
  /** The invoking button when the positioning anchor is a split control. */
  focusTarget?: HTMLElement | null;
  /** "visible" lets a short fixed-size layer show a tooltip outside its box; default "auto" scrolls. */
  overflow?: "auto" | "visible";
  ref?: Ref<HTMLDivElement>;
}

// Chromium supports the source option ahead of the project's DOM typings.
interface AnchoredPopover extends HTMLDivElement {
  showPopover(options?: { source: HTMLElement }): void;
}

export function Popover({ open, onOpenChange, anchor, placement = "bottom-start", restoreFocus = true,
  focusTarget = anchor, overflow = "auto", className, ref, onToggle, ...props }: PopoverProps) {
  const layer = useRef<AnchoredPopover>(null);
  useImperativeHandle(ref, () => layer.current!, []);

  // Read focus before native dismissal can move it back to the previous active element.
  const beforeToggle = useEffectEvent((event: ToggleEvent) => {
    if (event.target !== event.currentTarget || event.newState !== "closed" || !restoreFocus) return;
    if (layer.current?.contains(document.activeElement) || document.activeElement === document.body) {
      focusTarget?.focus({ preventScroll: true });
    }
  });

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const el = layer.current!;
    el.addEventListener("beforetoggle", beforeToggle);
    if (!el.matches(":popover-open")) el.showPopover({ source: anchor });
    return () => {
      if (el.matches(":popover-open")) el.hidePopover();
      el.removeEventListener("beforetoggle", beforeToggle);
    };
  }, [open, anchor]);

  return <div {...props} ref={layer} popover="auto" data-placement={placement} data-overflow={overflow}
    className={["ui-popover", className].filter(Boolean).join(" ")}
    onToggle={event => {
      if (event.target === event.currentTarget && event.newState === "closed" && open && !event.currentTarget.matches(":popover-open")) {
        onOpenChange(false);
      }
      onToggle?.(event);
    }} />;
}
