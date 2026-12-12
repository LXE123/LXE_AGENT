import { useLayoutEffect, useRef, useState } from "react";
import type { SidebarDisplayMode } from "./use-three-state-sidebar";
import { useSidebarDrag } from "./use-sidebar-drag";
import { useUiText } from "./i18n";
import {
  initialSidebarWidth, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, storeSidebarWidth,
} from "./sidebar-preference";

// Keep live drag updates here so the conversation does not rerender on every move.
export function SidebarResizer({ available, mode, setExpanded, storage }: {
  available: boolean; mode: SidebarDisplayMode; setExpanded(expanded: boolean): void; storage?: Storage;
}) {
  const t = useUiText();
  const handle = useRef<HTMLDivElement>(null);
  const [preference, setPreference] = useState(() => initialSidebarWidth(storage));
  const [room, setRoom] = useState(window.innerWidth);
  const maximum = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, room - 400));
  function commit(width: number) {
    setPreference(width);
    storeSidebarWidth(width, storage);
  }
  const { width, dragging, bindings } = useSidebarDrag({
    side: "left", owner: available ? "sessions" : null, visible: mode !== "collapsed",
    width: Math.min(preference, maximum), minWidth: SIDEBAR_MIN_WIDTH, maxWidth: maximum, setExpanded, commit,
  });

  useLayoutEffect(() => {
    const shell = handle.current!.closest<HTMLElement>(".app-shell")!;
    const measure = () => setRoom(handle.current!.parentElement!.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(handle.current!.parentElement!);
    return () => {
      observer.disconnect();
      shell.style.removeProperty("--app-sidebar-width");
      shell.removeAttribute("data-sidebar-resizing");
    };
  }, []);

  useLayoutEffect(() => {
    const shell = handle.current!.closest<HTMLElement>(".app-shell")!;
    shell.style.setProperty("--app-sidebar-width", `${width}px`);
    shell.toggleAttribute("data-sidebar-resizing", dragging);
  }, [width, dragging]);

  return (
    <div
      ref={handle}
      className="sidebar-resizer"
      hidden={!available || mode !== "expanded"}
      role="separator"
      tabIndex={0}
      aria-label={t.sidebar.resize}
      aria-controls="app-sidebar"
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={maximum}
      aria-valuenow={width}
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const next = width + (event.key === "ArrowLeft" ? -10 : 10);
        commit(Math.max(SIDEBAR_MIN_WIDTH, Math.min(maximum, next)));
      }}
      {...bindings}
    />
  );
}
