import type { ComponentProps, ReactElement } from "react";
import { AutomationsPage } from "./features/automations/AutomationsPage";
import { WorkbenchPage } from "./features/workbench/WorkbenchPage";
import { ConversationPage } from "./features/sessions/ConversationPage";
import { CapabilitiesPage } from "./features/capabilities/CapabilitiesPage";
import { DashboardHome } from "./features/home/view";
import { ActivityPage } from "./features/stats/ActivityPage";
import { TeamSkillsPage } from "./features/team-skills/view";
import type { SessionWorkspace } from "./features/sessions/use-session-workspace";
import type { UiText } from "./shared/i18n";
import { DASHBOARD_SECTION_IDS, type DashboardSection } from "./shared/navigation";
import { navigationIcons } from "./shared/navigation-icons";
import type { DetailTarget } from "./shared/ui/detail-target";
import type { useDashboardNavigation } from "./shared/use-dashboard-navigation";

export type PageContext = {
  navigation: ReturnType<typeof useDashboardNavigation>;
  runtimeReady: boolean;
  setError: (message: string) => void;
  setDetailTarget: (target: DetailTarget) => void;
  workspace: Pick<SessionWorkspace, "selection" | "conversation" | "sidebar" | "actions">;
  setupComplete: boolean;
  sessionModel: ComponentProps<typeof ConversationPage>["model"];
  assetSlots: ComponentProps<typeof WorkbenchPage>["assetSlots"];
  capabilities: Pick<ComponentProps<typeof CapabilitiesPage>,
    "modelsQuery" | "currentModelQuery" | "skillsQuery" | "commandsQuery" | "toolsetsQuery" |
    "mcpServersQuery" | "mcpSavingId" | "toggleMcpServer">;
};

type PageDefinition = {
  label: (t: UiText) => string;
  icon: ReactElement;
  dividerBefore?: boolean;
  contentClassName: string;
  sidebarAvailable?: boolean;
  mainPanelClassName?: string;
  focusClassName?: string;
  detailThemeClassName?: string;
  keepAlive?: boolean;
  render: (ctx: PageContext, visible: boolean) => ReactElement;
};

export const dashboardPages: Record<DashboardSection, PageDefinition> = {
  home: {
    label: t => t.nav.home,
    icon: navigationIcons.home,
    contentClassName: "home-theme",
    sidebarAvailable: true,
    mainPanelClassName: "dashboard-home-panel",
    render: ({ runtimeReady, workspace, navigation }) => <DashboardHome enabled={runtimeReady}
      onOpenSession={workspace.actions.openSession} onOpenSessions={() => navigation.openDashboardSection("sessions")}
      onOpenStats={() => navigation.openActivityView("stats")} />,
  },
  sessions: {
    label: t => t.nav.sessions,
    icon: navigationIcons.sessions,
    contentClassName: "content-panel-fill",
    sidebarAvailable: true,
    focusClassName: "sessions-focus",
    render: ({ workspace, setupComplete, sessionModel }) => <ConversationPage
      selection={workspace.selection} conversation={workspace.conversation} workspace={workspace.sidebar}
      actions={workspace.actions} setupComplete={setupComplete} model={sessionModel} />,
  },
  workbench: {
    label: t => t.nav.workbench,
    icon: navigationIcons.workbench,
    contentClassName: "workbench-theme",
    render: ({ navigation, runtimeReady, assetSlots, workspace }) => <WorkbenchPage
      workbenchView={navigation.workbenchView} openWorkbenchView={navigation.openWorkbenchView}
      ready={runtimeReady} assetSlots={assetSlots} defaultDirectory={workspace.sidebar.defaultDirectory}
      onOpenSession={workspace.actions.openSessionRun} onOpenTeamSkills={() => navigation.openDashboardSection("team-skills")} />,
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
    render: ({ capabilities, runtimeReady, navigation, workspace, setDetailTarget }) => <CapabilitiesPage
      {...capabilities} capabilityView={navigation.capabilityView} openCapabilityView={navigation.openCapabilityView}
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

export function dashboardRailItems(t: UiText) {
  return DASHBOARD_SECTION_IDS.map(id => {
    const { label, icon, dividerBefore } = dashboardPages[id];
    return { id, label: label(t), icon, dividerBefore };
  });
}
