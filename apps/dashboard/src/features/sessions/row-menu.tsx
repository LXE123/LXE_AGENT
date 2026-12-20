import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";

export type RowMenuTarget = { anchor: HTMLElement; focusTarget: HTMLElement; pointerTime?: number };

export function isContextMenuKey(event: KeyboardEvent) {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

export function useRowMenuPointer() {
  const ref = useRef<HTMLSpanElement>(null);
  const release = useRef<AbortController | null>(null);
  useEffect(() => () => release.current?.abort(), []);
  function openAtPointer(event: MouseEvent, focusTarget: HTMLElement, open: (target: RowMenuTarget) => void) {
    const { clientX, clientY, timeStamp } = event;
    release.current?.abort();
    function show() {
      const anchor = ref.current;
      if (!anchor || !focusTarget.isConnected) return;
      anchor.style.left = `${clientX}px`;
      anchor.style.top = `${clientY}px`;
      open({ anchor, focusTarget, pointerTime: timeStamp });
    }
    // macOS sends contextmenu on press. Opening before release lets the same gesture light-dismiss the popover.
    if (!event.buttons) { show(); return; }
    const gesture = new AbortController();
    release.current = gesture;
    const options = { signal: gesture.signal, capture: true };
    window.addEventListener("pointerup", () => { gesture.abort(); show(); }, options);
    window.addEventListener("pointercancel", () => gesture.abort(), options);
    window.addEventListener("blur", () => gesture.abort(), { signal: gesture.signal });
  }
  // The transformed sidebar would make a fixed descendant relative to the sidebar.
  const pointerAnchor = typeof document !== "undefined" && createPortal(
    <span ref={ref} className="row-menu-pointer" aria-hidden="true" />, document.body);
  return { openAtPointer, pointerAnchor };
}
