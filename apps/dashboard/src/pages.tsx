import { Fragment, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { AutomationsPage } from "./features/automations/AutomationsPage";
import { WorkbenchPage } from "./features/workbench/WorkbenchPage";
import { ConversationPage } from "./features/sessions/ConversationPage";
import { CapabilitiesPage } from "./features/capabilities/CapabilitiesPage";
import { ActivityPage } from "./features/stats/ActivityPage";
import { TeamSkillsPage } from "./features/team-skills/view";
import type { SessionWorkspace } from "./features/sessions/use-session-workspace";
import type { UiText } from "./shared/i18n";
import {
  HOME_ENTRY, HOME_SHORTCUT_IDS, STANDALONE_PAGE_IDS,
  type DashboardRoute, type DashboardSection, type HomePage, type Navigate,
} from "./shared/navigation";
import { navigationIcons } from "./shared/navigation-icons";
import type { DetailTarget } from "./shared/ui/detail-target";
import { usePageQueryStatus, type QueryStatus, type ReportPageQueryStatus } from "./shared/use-page-query-status";

export type PageContext = {
  route: DashboardRoute;
  navigate: Navigate;
  reportPageQueryStatus: ReportPageQueryStatus;
  runtimeReady: boolean;
  setError: (message: string) => void;
  setDetailTarget: (target: DetailTarget) => void;
  workspace: Pick<SessionWorkspace, "selection" | "conversation" | "sidebar" | "actions" | "queryStatus">;
  sessionModel: ComponentProps<typeof ConversationPage>["model"];
  modelsQuery: QueryStatus;
  sessionModelQuery: QueryStatus;
  assetSlots: ComponentProps<typeof WorkbenchPage>["assetSlots"];
};

function SessionsPage({ workspace, sessionModel, modelsQuery, sessionModelQuery, reportPageQueryStatus }: PageContext) {
  usePageQueryStatus("sessions", reportPageQueryStatus, [...workspace.queryStatus, modelsQuery, sessionModelQuery]);
  return <ConversationPage selection={workspace.selection} conversation={workspace.conversation} workspace={workspace.sidebar}
    actions={workspace.actions} model={sessionModel} />;
}

type PageDefinition = {
  label: (t: UiText) => string;
  icon: ReactElement;
  dividerBefore?: boolean;
  contentClassName: string;
  focusClassName?: string;
  detailThemeClassName?: string;
  keepAlive?: boolean;
  showRefreshIndicator?: boolean;
  render: (ctx: PageContext, visible: boolean) => ReactElement | null;
};

export const dashboardPages: Record<DashboardSection, PageDefinition> = {
  sessions: {
    label: t => t.nav.sessions,
    icon: navigationIcons.sessions,
    contentClassName: "content-panel-fill",
    focusClassName: "sessions-focus",
    showRefreshIndicator: false,
    render: ctx => <SessionsPage {...ctx} />,
  },
  workbench: {
    label: t => t.nav.workbench,
    icon: navigationIcons.workbench,
    contentClassName: "workbench-theme",
    keepAlive: true,
    render: ({ route, navigate, runtimeReady, assetSlots, workspace }) => <WorkbenchPage
      view={route.section === "workbench" ? route.view : undefined} navigate={navigate}
      ready={runtimeReady} assetSlots={assetSlots} defaultDirectory={workspace.sidebar.defaultDirectory}
      onOpenSession={workspace.actions.openSessionRun} />,
  },
  automations: {
    label: t => t.nav.automations,
    icon: navigationIcons.automations,
    contentClassName: "automations-theme",
    render: ({ workspace, runtimeReady }) => <AutomationsPage defaultWorkspaceId={workspace.sidebar.activeWorkspaceId}
      ready={runtimeReady} onOpenSession={workspace.actions.openSessionRun} />,
  },
  capabilities: {
    label: t => t.nav.capabilities,
    icon: navigationIcons.capabilities,
    contentClassName: "capabilities-theme",
    detailThemeClassName: "capabilities-theme",
    // Keep in-flight reads and MCP saves alive. The page unmounts its view when hidden.
    keepAlive: true,
    render: ({ route, navigate, runtimeReady, workspace, setDetailTarget, setError, reportPageQueryStatus }) => <CapabilitiesPage
      view={route.section === "capabilities" ? route.view : undefined} onViewChange={view => navigate("capabilities", view)}
      setError={setError} reportPageQueryStatus={reportPageQueryStatus}
      dashboardRuntimeReady={runtimeReady} onOpenDetail={setDetailTarget} startSkillConversation={workspace.actions.startSkillConversation} />,
  },
  activity: {
    label: t => t.nav.activity,
    icon: navigationIcons.activity,
    contentClassName: "activity-theme",
    render: ({ runtimeReady }) => <ActivityPage enabled={runtimeReady} />,
  },
  "team-skills": {
    label: t => t.teamSkills.name,
    icon: navigationIcons["team-skills"],
    dividerBefore: true,
    contentClassName: "team-skills-panel",
    keepAlive: true,
    render: (_ctx, visible) => <TeamSkillsPage visible={visible} />,
  },
};

export function dashboardNavigation(t: UiText, homePage: HomePage | undefined, expanded: boolean) {
  const item = (id: DashboardSection) => {
    const { label, icon, dividerBefore } = dashboardPages[id];
    return { id, label: label(t), icon, dividerBefore };
  };
  const shortcuts = homePage ? HOME_SHORTCUT_IDS.map(item) : [];
  // A hover peek keeps the rail stable until the sidebar is explicitly expanded.
  return {
    rail: [item(HOME_ENTRY), ...(expanded ? [] : shortcuts), ...STANDALONE_PAGE_IDS.map(item)],
    shortcuts: expanded ? shortcuts : [],
  };
}

/** Only the active layout provides the canvas. Inactive layouts retain keepAlive state. */
export function PagePanel({ ids, context, status }: {
  ids: readonly DashboardSection[]; context: PageContext; status: ReactNode;
}) {
  const current = context.route.section;
  const active = ids.includes(current);
  return <section className={active ? "main-panel" : undefined} hidden={!active}>
    <section className={active ? `content-panel ${dashboardPages[current].contentClassName}` : undefined}>
      {active && status}
      {ids.map(id => {
        const page = dashboardPages[id];
        const visible = id === current;
        return visible || page.keepAlive
          ? <Fragment key={id}>{page.render(context, visible)}</Fragment>
          : null;
      })}
    </section>
  </section>;
}
