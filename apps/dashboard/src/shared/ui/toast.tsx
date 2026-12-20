import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { animateTransition, motionEnabled } from "../motion";
import { afterFade } from "./use-exit-presence";
import { Notice } from "./notice";
import "./toast.css";

type ToastTone = "success" | "danger" | "neutral";
interface ToastProps {
  tone: ToastTone;
  onDismiss(): void;
  duration?: number | null;
  dismissLabel?: string;
  children: ReactNode;
}

// Bottom-anchored stack. Measure only when the region resizes, never on
// animation frames. Add the remaining offset if a second toast arrives mid-move.
function trackStack(region: HTMLElement) {
  let positions = new Map<HTMLElement, number>();
  const observer = new ResizeObserver(() => {
    const height = region.clientHeight;
    const fits = height < window.innerHeight;
    const wasFit = region.hasAttribute("data-fit");
    region.toggleAttribute("data-fit", fits);
    if (wasFit && !fits) region.scrollTop = region.scrollHeight;
    if (!fits) {
      positions.clear();
      return;
    }
    const next = new Map<HTMLElement, number>();
    for (const toast of region.querySelectorAll<HTMLElement>(":scope > .ui-toast:not(:empty)")) {
      next.set(toast, toast.offsetTop - height);
    }
    if (!motionEnabled()) {
      positions = next;
      return;
    }
    const style = getComputedStyle(region);
    for (const [toast, top] of next) {
      const previous = positions.get(toast);
      if (previous === undefined || previous === top) continue;
      animateTransition(toast, [{ translate: `0 ${previous - top}px` }, { translate: "0 0" }], {
        duration: parseFloat(style.getPropertyValue("--duration-base")),
        easing: style.getPropertyValue("--ease-out").trim(),
        composite: "add",
      });
    }
    positions = next;
  });
  observer.observe(region);
  return observer;
}

function createRegion() {
  const element = document.createElement("div");
  element.className = "ui-toast-region";
  element.popover = "manual";
  const stack = trackStack(element);

  // A body-level sibling of showModal() is inert even when painted in the top layer.
  // Move the one live region, preserving its portals, when the active modal changes.
  function place() {
    const host = document.activeElement?.closest("dialog:modal") ?? Array.from(document.querySelectorAll("dialog:modal")).at(-1) ?? document.body;
    if (host !== element.parentElement) host.append(element);
    if (!element.matches(":popover-open")) element.showPopover();
  }
  function onDialogToggle(event: Event) {
    if (event.target instanceof HTMLDialogElement) queueMicrotask(() => {
      if (sharedRegion?.element === element) place();
    });
  }
  document.addEventListener("beforetoggle", onDialogToggle, true);
  return {
    element, place, users: 0,
    remove() {
      document.removeEventListener("beforetoggle", onDialogToggle, true);
      stack.disconnect();
      element.remove();
    },
  };
}

let sharedRegion: ReturnType<typeof createRegion> | undefined;

export function Toast({ tone, onDismiss, duration = 6000, dismissLabel, children }: ToastProps) {
  const [region, setRegion] = useState<HTMLElement>();
  const [ready, setReady] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const dismiss = useEffectEvent(onDismiss);
  const close = () => setLeaving(true);

  useLayoutEffect(() => {
    const region = sharedRegion ??= createRegion();
    region.users++;
    region.place();
    setRegion(region.element);
    return () => {
      if (--region.users === 0) {
        region.remove();
        sharedRegion = undefined;
      }
    };
  }, []);

  useEffect(() => {
    if (!region) return;
    // Let Chromium expose the empty status/alert before adding the message.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setReady(true)); });
    return () => cancelAnimationFrame(frame);
  }, [region]);

  useLayoutEffect(() => {
    if (ready && region) region.scrollTop = region.scrollHeight;
  }, [region, ready]);

  useLayoutEffect(() => {
    if (leaving) return afterFade(ref.current, dismiss);
  }, [leaving]);

  useEffect(() => {
    if (!ready || leaving || hovered || focused || duration === null) return;
    const timer = window.setTimeout(close, duration);
    return () => window.clearTimeout(timer);
  }, [ready, leaving, hovered, focused, duration]);

  const toast = <div ref={ref} inert={leaving} className="ui-toast" data-tone={tone} role={tone === "danger" ? "alert" : "status"}
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    {(ready || typeof document === "undefined") &&
      <Notice tone={tone} role="none" onDismiss={close} dismissLabel={dismissLabel}>{children}</Notice>}
  </div>;
  if (typeof document === "undefined") return toast;
  return region ? createPortal(toast, region) : null;
}
