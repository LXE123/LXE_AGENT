import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { dashboardRouteFromHistory, readStoredCapabilityView, storeCapabilityView, type CapabilityView, type Navigate } from "./navigation";

export function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function useDashboardNavigation() {
  const lastCapabilityView = useRef<CapabilityView>(undefined);
  const lastView = useCallback(() => lastCapabilityView.current ?? readStoredCapabilityView(browserStorage()), []);
  const restore = useCallback(() => dashboardRouteFromHistory(window.history.state, lastView()), [lastView]);
  const [route, setRoute] = useState(restore);

  useLayoutEffect(() => {
    // Give even a bare capabilities entry its original view for a later Back.
    const entry = window.history.state;
    if (entry?.section !== route.section || entry.view !== route.view || !Object.hasOwn(entry, "view")) {
      window.history.replaceState(route, "");
    }
    if (route.section === "capabilities") {
      lastCapabilityView.current = route.view;
      storeCapabilityView(route.view, browserStorage());
    }
  }, [route]);

  useEffect(() => {
    const handlePopState = () => setRoute(restore());
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [restore]);

  const navigate: Navigate = (...[section, view]) => {
    const next = dashboardRouteFromHistory(view === undefined ? { section } : { section, view }, lastView());
    const current = window.history.state;
    if (window.location.pathname === "/" && current?.section === next.section && current.view === next.view) return;
    window.history.pushState(next, "", "/");
    if (next.section === "capabilities") lastCapabilityView.current = next.view;
    setRoute(next);
  };

  return { route, navigate };
}
