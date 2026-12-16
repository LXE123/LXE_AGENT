import type { ReactNode } from "react";
import { PagePanel, type PageContext, type dashboardNavigation } from "./pages";
import { SessionSidebar } from "./features/sessions/SessionSidebar";
import { SidebarExpanded } from "./shared/app-frame";
import { HOME_PAGE_IDS, homePageFor, type DashboardSection } from "./shared/navigation";
import { NavigationButton } from "./shared/navigation-rail";
import { SidebarResizer } from "./shared/sidebar-resizer";
import { browserStorage } from "./shared/use-dashboard-navigation";
import { useThreeStateSidebar } from "./shared/use-three-state-sidebar";

export function useHomeLayout(section: DashboardSection) {
  const page = homePageFor(section);
  const sidebar = useThreeStateSidebar(browserStorage(), page !== undefined, page === "workbench");
  const className = sidebar.available ? [
    sidebar.collapsed ? "sidebar-collapsed" : "",
    sidebar.peekOpen ? "sidebar-peeking" : "",
  ].filter(Boolean).join(" ") : "sidebar-unavailable";
  return { page, sidebar, className };
}

/** Share the workspace list across Home pages and retain its scroll position while away. */
export function HomeLayout({ layout, shortcuts, context, status }: {
  layout: ReturnType<typeof useHomeLayout>;
  shortcuts: ReturnType<typeof dashboardNavigation>["shortcuts"];
  context: PageContext;
  status: ReactNode;
}) {
  const { sidebar } = layout;
  const { workspace, route, navigate } = context;
  return <>
    <SessionSidebar sidebar={sidebar} data={workspace.sidebar} actions={workspace.actions}>
      {shortcuts.map(item => <NavigationButton key={item.id} sidebar item={item} activeSection={route.section}
        onNavigate={section => { sidebar.dismissDrawer(); navigate(section); }} />)}
    </SessionSidebar>
    <SidebarExpanded.Provider value={sidebar.available && sidebar.expanded}>
      <PagePanel ids={HOME_PAGE_IDS} context={context} status={status} />
    </SidebarExpanded.Provider>
    <SidebarResizer available={sidebar.available} mode={sidebar.mode}
      setExpanded={sidebar.setExpanded} storage={browserStorage()} />
  </>;
}
