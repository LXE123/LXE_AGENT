import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent } from "react";

import { initialSidebarExpanded, storeSidebarExpanded } from "./sidebar-preference";

const PEEK_OPEN_DELAY_MS = 180;
const PEEK_CLOSE_DELAY_MS = 120;

export type SidebarDisplayMode = "collapsed" | "peek" | "expanded";

export function useThreeStateSidebar(storage?: Storage, available = true, startDrawerClosed = false) {
  const [dockCollapsed, setDockCollapsed] = useState(() => !initialSidebarExpanded(storage));
  const [drawerCollapsed, setDrawerCollapsed] = useState<boolean | null>(null);
  const collapsed = drawerCollapsed ?? dockCollapsed;
  // The floating drawer covers the destination. Keep its temporary state separate
  // from the saved dock preference when entering a page or resizing the window.
  useLayoutEffect(() => {
    if (!startDrawerClosed) {
      setDrawerCollapsed(null);
      return;
    }
    const drawer = window.matchMedia("(max-width: 920px)");
    const sync = () => setDrawerCollapsed(drawer.matches ? true : null);
    sync();
    drawer.addEventListener("change", sync);
    return () => drawer.removeEventListener("change", sync);
  }, [startDrawerClosed]);
  const [peekOpen, setPeekOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const openTimerRef = useRef(0);
  const closeTimerRef = useRef(0);
  const controlHoveredRef = useRef(false);
  const panelHoveredRef = useRef(false);
  const controlFocusedRef = useRef(false);
  const panelFocusedRef = useRef(false);
  const transientInteractionRef = useRef(false);
  const peekSuppressedRef = useRef(false);
  const keyboardModeRef = useRef(false);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;

  const clearOpenTimer = useCallback(() => {
    if (!openTimerRef.current) return;
    window.clearTimeout(openTimerRef.current);
    openTimerRef.current = 0;
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (!closeTimerRef.current) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = 0;
  }, []);

  const hasActiveRegion = useCallback(() => (
    controlHoveredRef.current
      || panelHoveredRef.current
      || transientInteractionRef.current
      || (keyboardModeRef.current && (controlFocusedRef.current || panelFocusedRef.current))
  ), []);

  // An expanded sidebar has no peek to hide, so focus inside it stays put.
  // Hiding the whole sidebar for a route still clears focus from it.
  const hidePeek = useCallback((hidingSidebar = false) => {
    if ((hidingSidebar || collapsedRef.current) && panelRef.current?.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
    }
    keyboardModeRef.current = false;
    setPeekOpen(false);
  }, []);

  // Route visibility is temporary; it must not overwrite the user's preference.
  useLayoutEffect(() => {
    if (available) return;
    clearOpenTimer();
    clearCloseTimer();
    controlHoveredRef.current = false;
    panelHoveredRef.current = false;
    controlFocusedRef.current = false;
    panelFocusedRef.current = false;
    transientInteractionRef.current = false;
    peekSuppressedRef.current = false;
    hidePeek(true);
  }, [available, clearOpenTimer, clearCloseTimer, hidePeek]);

  const scheduleClose = useCallback(() => {
    clearOpenTimer();
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = 0;
      if (!hasActiveRegion()) hidePeek();
    }, PEEK_CLOSE_DELAY_MS);
  }, [clearCloseTimer, clearOpenTimer, hasActiveRegion, hidePeek]);

  const scheduleOpen = useCallback(() => {
    clearCloseTimer();
    if (!collapsed || peekOpen || peekSuppressedRef.current) return;
    clearOpenTimer();
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = 0;
      if (collapsed && controlHoveredRef.current && !peekSuppressedRef.current) {
        setPeekOpen(true);
      }
    }, PEEK_OPEN_DELAY_MS);
  }, [clearCloseTimer, clearOpenTimer, collapsed, peekOpen]);

  const onTransientInteractionChange = useCallback((active: boolean) => {
    transientInteractionRef.current = active;
    clearCloseTimer();
    if (active) return;
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = 0;
      if (!hasActiveRegion()) hidePeek();
    }, PEEK_CLOSE_DELAY_MS);
  }, [clearCloseTimer, hasActiveRegion, hidePeek]);

  useEffect(() => {
    storeSidebarExpanded(!dockCollapsed, storage);
  }, [dockCollapsed, storage]);

  useEffect(() => () => {
    clearOpenTimer();
    clearCloseTimer();
  }, [clearCloseTimer, clearOpenTimer]);

  const setExpanded = useCallback((next: boolean) => {
    if (!available) return;
    clearOpenTimer();
    clearCloseTimer();
    peekSuppressedRef.current = !next;
    keyboardModeRef.current = false;
    setPeekOpen(false);
    if (drawerCollapsed !== null) setDrawerCollapsed(!next);
    else setDockCollapsed(!next);
  }, [available, clearCloseTimer, clearOpenTimer, drawerCollapsed]);
  const dismissDrawer = () => {
    if (drawerCollapsed === false) setExpanded(false);
  };
  const toggle = useCallback(() => setExpanded(collapsed), [collapsed, setExpanded]);

  const openForSearch = useCallback(() => {
    if (available && collapsed && !peekOpen) setPeekOpen(true);
  }, [available, collapsed, peekOpen]);

  const onEscape = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || !collapsed || !peekOpen || event.key !== "Escape") return;
    event.preventDefault();
    clearOpenTimer();
    clearCloseTimer();
    peekSuppressedRef.current = true;
    keyboardModeRef.current = false;
    setPeekOpen(false);
    toggleRef.current?.focus();
  }, [clearCloseTimer, clearOpenTimer, collapsed, peekOpen]);

  const controlProps = {
    onBlurCapture: (event: FocusEvent<HTMLDivElement>) => {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      controlFocusedRef.current = false;
      peekSuppressedRef.current = false;
      scheduleClose();
    },
    onFocusCapture: () => {
      controlFocusedRef.current = true;
      clearCloseTimer();
      if (collapsed && !peekSuppressedRef.current) {
        if (!controlHoveredRef.current && !panelHoveredRef.current) keyboardModeRef.current = true;
        setPeekOpen(true);
      }
    },
    onKeyDownCapture: onEscape,
    onPointerEnter: () => {
      // A fresh visit also clears suppression after a keyboard toggle, where
      // the pointer may never have entered (and therefore never left) here.
      if (!controlHoveredRef.current) peekSuppressedRef.current = false;
      controlHoveredRef.current = true;
      keyboardModeRef.current = false;
      scheduleOpen();
    },
    onPointerLeave: () => {
      controlHoveredRef.current = false;
      peekSuppressedRef.current = false;
      scheduleClose();
    },
  };

  const panelProps = {
    onBlurCapture: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      panelFocusedRef.current = false;
      scheduleClose();
    },
    onFocusCapture: () => {
      panelFocusedRef.current = true;
      if (!controlHoveredRef.current && !panelHoveredRef.current) keyboardModeRef.current = true;
      clearCloseTimer();
    },
    onKeyDownCapture: onEscape,
    onPointerEnter: () => {
      panelHoveredRef.current = true;
      keyboardModeRef.current = false;
      clearCloseTimer();
    },
    onPointerLeave: () => {
      panelHoveredRef.current = false;
      scheduleClose();
    },
  };

  const expanded = !collapsed;
  const mode: SidebarDisplayMode = expanded ? "expanded" : available && peekOpen ? "peek" : "collapsed";
  // Keep the last visible geometry while fading out. A docked list must never
  // turn into a floating peek on the first frame of a collapse.
  useLayoutEffect(() => {
    if (mode !== "collapsed") panelRef.current?.toggleAttribute("data-docked", mode === "expanded");
  }, [mode]);
  return {
    available,
    collapsed,
    controlProps,
    dismissDrawer,
    expanded,
    mode,
    onTransientInteractionChange,
    openForSearch,
    panelProps,
    panelRef,
    peekOpen: available && peekOpen,
    setExpanded,
    toggle,
    toggleRef,
    visible: available && mode !== "collapsed",
  };
}
