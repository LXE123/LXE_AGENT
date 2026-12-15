import { Children, cloneElement, useCallback, useId, useLayoutEffect, useRef, useState,
  type HTMLAttributes, type ReactElement, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { computeAccessibleName } from "dom-accessibility-api";
import "./tooltip.css";

type TriggerProps = HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> };
interface TooltipProps {
  content: ReactNode;
  preview?: boolean;
  placement?: "top" | "bottom" | "left" | "right";
  children: ReactElement<TriggerProps>;
}

let lastClosed: { id: string; time: number } | undefined;

// Only focus the user moved with the keyboard shows a bubble. Focus a closing menu or dialog
// restores to its trigger (after Escape, Enter or a click) stays quiet, so each Escape closes one layer.
const NAVIGATION_KEYS = new Set(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);
let keyboardNavigation = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", event => { keyboardNavigation = NAVIGATION_KEYS.has(event.key); }, true);
  window.addEventListener("pointerdown", () => { keyboardNavigation = false; }, true);
}

// Native pointer events also reach disabled controls. Keep their native disabled and focus behavior.
function listen(trigger: HTMLElement, bubble: HTMLDivElement, id: string) {
  let timer: number | undefined;
  let focusFrame: number | undefined;
  const isOpen = () => bubble.matches(":popover-open");
  function cancelDelay() {
    window.clearTimeout(timer);
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame);
    window.removeEventListener("keydown", escape, true);
  }
  function hide() {
    cancelDelay();
    if (isOpen()) bubble.hidePopover();
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (isOpen()) {
      event.preventDefault();
      event.stopPropagation();
    }
    hide();
  }
  function show() {
    cancelDelay();
    if (!trigger.isConnected || !trigger.checkVisibility()) return;
    const layer = bubble as HTMLDivElement & { showPopover(options: { source: HTMLElement }): void };
    if (!isOpen()) layer.showPopover({ source: trigger });
    window.addEventListener("keydown", escape, true);
  }
  function enter(event: PointerEvent) {
    if (event.pointerType === "touch" || isOpen()) return;
    cancelDelay();
    if (lastClosed && lastClosed.id !== id && performance.now() - lastClosed.time < 300) show();
    else {
      timer = window.setTimeout(show, 500);
      window.addEventListener("keydown", escape, true);
    }
  }
  function focus(event: FocusEvent & { sourceCapabilities?: { firesTouchEvents: boolean } }) {
    if (event.sourceCapabilities?.firesTouchEvents || !keyboardNavigation || !trigger.matches(":focus-visible")) return;
    // Chromium may restore focus while another top-layer operation is still running.
    // Show at the next paint, after that operation has returned, without the hover delay.
    cancelDelay();
    window.addEventListener("keydown", escape, true);
    focusFrame = requestAnimationFrame(() => {
      if (trigger.matches(":focus-visible")) show();
    });
  }
  function closed(event: ToggleEvent) {
    if (event.newState === "closed") {
      lastClosed = { id, time: performance.now() };
      cancelDelay();
    }
  }
  const events = new AbortController();
  const options = { signal: events.signal };
  trigger.addEventListener("pointerenter", enter, options);
  trigger.addEventListener("pointerleave", hide, options);
  trigger.addEventListener("pointerdown", hide, options);
  trigger.addEventListener("focus", focus, options);
  trigger.addEventListener("blur", hide, options);
  bubble.addEventListener("beforetoggle", closed, options);
  return () => { hide(); events.abort(); };
}

export function Tooltip({ content, placement = "top", preview, children }: TooltipProps) {
  const child = Children.only(children);
  const trigger = useRef<HTMLElement>(null);
  const id = useId();
  const enabled = content != null && content !== false && content !== "";
  const explicitName = child.props["aria-labelledby"] ? undefined : child.props["aria-label"];
  const [computedName, setComputedName] = useState<string>();
  const forwardedRef = child.props.ref;
  const bindTrigger = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    trigger.current = element;
    // React has inserted the portal by the time it attaches the trigger ref.
    const layer = enabled && element.ownerDocument.getElementById(id);
    const unlisten = layer instanceof HTMLDivElement ? listen(element, layer, id) : undefined;
    const release = typeof forwardedRef === "function" ? forwardedRef(element) : undefined;
    if (forwardedRef && typeof forwardedRef !== "function") forwardedRef.current = element;
    return () => {
      unlisten?.();
      trigger.current = null;
      if (release) release();
      else if (typeof forwardedRef === "function") forwardedRef(null);
      else if (forwardedRef) forwardedRef.current = null;
    };
  }, [id, enabled, forwardedRef]);
  useLayoutEffect(() => {
    if (typeof content === "string" && explicitName === undefined && trigger.current) {
      setComputedName(computeAccessibleName(trigger.current));
    }
  }, [child, content, explicitName]);

  const name = explicitName ?? computedName ?? (child.type === "button" && !child.props["aria-labelledby"] ? child.props.children : undefined);
  const repeatsName = typeof content === "string" && content === name;
  const describedBy = [child.props["aria-describedby"], enabled && !repeatsName && id].filter(Boolean).join(" ") || undefined;
  const bubble = enabled && <div className="ui-tooltip" popover="hint" data-placement={placement} data-preview={preview || undefined}
    id={id} role={repeatsName ? undefined : "tooltip"} aria-hidden={repeatsName || undefined}>{content}</div>;
  return <>
    {cloneElement(child, { ref: bindTrigger, "aria-describedby": describedBy })}
    {typeof document === "undefined" ? bubble : createPortal(bubble, document.body)}
  </>;
}
