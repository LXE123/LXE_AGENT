import { useEffect, useEffectEvent, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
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

function createRegion() {
  const element = document.createElement("div");
  element.className = "ui-toast-region";
  element.popover = "manual";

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
  const dismiss = useEffectEvent(onDismiss);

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

  useEffect(() => {
    if (!ready || hovered || focused || duration === null) return;
    const timer = window.setTimeout(dismiss, duration);
    return () => window.clearTimeout(timer);
  }, [ready, hovered, focused, duration]);

  const toast = <div className="ui-toast" data-tone={tone} role={tone === "danger" ? "alert" : "status"}
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    {(ready || typeof document === "undefined") &&
      <Notice tone={tone} role="none" onDismiss={onDismiss} dismissLabel={dismissLabel}>{children}</Notice>}
  </div>;
  if (typeof document === "undefined") return toast;
  return region ? createPortal(toast, region) : null;
}
