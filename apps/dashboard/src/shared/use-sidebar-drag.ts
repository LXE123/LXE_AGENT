import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";

const collapseAt = 80;
const reopenAt = 112;

type Options = {
  side: "left" | "right";
  owner: string | null;
  visible: boolean;
  width: number;
  minWidth: number;
  maxWidth: number;
  setExpanded(expanded: boolean): void;
  commit(width: number): void;
};

type Drag = {
  handle: HTMLDivElement;
  id: number;
  x: number;
  start: number;
  width: number;
  collapsed: boolean;
  frame?: number;
};

// Keep the captured separator mounted through a collapse, even if its panel
// unmounts. Only a release on the open side replaces the saved width.
export function useSidebarDrag({ side, owner, visible, width, minWidth, maxWidth, setExpanded, commit }: Options) {
  const active = useRef<Drag | null>(null);
  const [liveWidth, setLiveWidth] = useState<number | "collapsed" | null>(null);

  function release() {
    const drag = active.current;
    if (!drag) return;
    active.current = null;
    if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
    if (drag.handle.hasPointerCapture(drag.id)) drag.handle.releasePointerCapture(drag.id);
  }

  useLayoutEffect(() => {
    setLiveWidth(null);
    return release;
  }, [owner]);

  // Keep the fading panel at its minimum width on release. The next open
  // (including a hover peek) uses its saved width again.
  useLayoutEffect(() => {
    if (visible) setLiveWidth(value => value === "collapsed" ? null : value);
  }, [visible]);

  function move(drag: Drag, x: number) {
    // Measure the gesture before clamping. The rail stays outside the left
    // width and a small reversal near the threshold must not toggle it twice.
    const raw = drag.start + (side === "left" ? x - drag.x : drag.x - x);
    const collapsed = drag.collapsed ? raw < reopenAt : raw <= collapseAt;
    if (collapsed !== drag.collapsed) {
      drag.collapsed = collapsed;
      setExpanded(!collapsed);
    }
    drag.width = Math.round(Math.max(minWidth, Math.min(maxWidth, raw)));
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const drag = active.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (event.type === "pointerup") {
      move(drag, event.clientX);
      if (!drag.collapsed && drag.width !== drag.start) commit(drag.width);
    }
    release();
    setLiveWidth(drag.collapsed ? "collapsed" : null);
  }

  return {
    width: typeof liveWidth === "number" ? Math.min(liveWidth, maxWidth)
      : liveWidth === "collapsed" && !visible ? minWidth : width,
    dragging: typeof liveWidth === "number",
    bindings: {
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (owner === null || active.current || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        active.current = { handle: event.currentTarget, id: event.pointerId, x: event.clientX, start: width, width, collapsed: false };
        setLiveWidth(width);
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const drag = active.current;
        if (!drag || drag.id !== event.pointerId) return;
        const previous = drag.width;
        move(drag, event.clientX);
        if (drag.width === previous) return;
        drag.frame ??= requestAnimationFrame(() => {
          drag.frame = undefined;
          setLiveWidth(drag.width);
        });
      },
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
    },
  };
}
