import { Notice } from "./shared/ui/notice";
import { AutomationsPage } from "./features/automations/AutomationsPage";
import { VietnamSettingsWorkbench } from "./features/workbench/vietnam-settings-view";
import { AmazonV2SettingsWorkbench } from "./features/workbench/amazon-v2-settings-view";
import { SkillTaskWorkbench } from "./features/workbench/skill-task-view";
import { SessionSidebar } from "./features/sessions/SessionSidebar";
import { ConversationPage } from "./features/sessions/ConversationPage";
import { CapabilitiesPage } from "./features/capabilities/CapabilitiesPage";
import { useDashboardNavigation, browserStorage } from "./shared/use-dashboard-navigation";
import { useSessionWorkspace } from "./features/sessions/use-session-workspace";
import { useModelActions } from "./api/model-actions";
import { useMcpActions } from "./api/mcp-actions";
import { useConversationEvents } from "./features/sessions/use-conversation-events";
import { useEffect, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  DesktopCloudState,
  DesktopHealth,
} from "@lxe/desktop-protocol";

import "./styles.css";
import "./features/home/theme.css";
import "./features/capabilities/theme.css";
import "./features/stats/theme.css";
import "./features/workbench/index-theme.css";
import "./features/workbench/detail-theme.css";
import "./desktop/update-control.css";
import "./shared/navigation-rail.css";
import "./shared/app-chrome.css";
import "./shared/app-frame.css";
import { SidebarStatus } from "./desktop/sidebar-status";
import { DashboardQueryProvider } from "./api/query-client";
import {
  queryError,
  useCommandsQuery,
  useCurrentModelQuery,
  useModelsQuery,
  useSkillsQuery,
  useToolsetsQuery,
  useMcpServersQuery,
} from "./api/queries";
import { formatDate, formatNumber } from "./shared/format";
import {
  I18nContext,
  LANGUAGE_STORAGE_KEY,
  UI_TEXT,
  initialLanguage
} from "./shared/i18n";
import type { Language } from "./shared/i18n";
import {
  DARK_MEDIA_QUERY,
  FONT_SIZE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  initialDashboardFontSize,
  initialDashboardTheme,
  resolveTheme,
} from "./shared/appearance";
import type { DetailTarget } from "./shared/ui/detail-target";
import { DetailModal } from "./features/details/view";
import { DashboardHome } from "./features/home/view";
import { RuntimeStatusPopover } from "./features/runtime-status/view";
import { StatsView } from "./features/stats/view";
import { TeamSkillsPage } from "./features/team-skills/view";
import { SyntheticPerformerWorkbench } from "./features/workbench/view";
import { WorkbenchIndex } from "./features/workbench/index-view";
import { InputAssetsWorkbench, useInputAssetSlots } from "./features/workbench/input-assets-view";
import { DesktopShell } from "./desktop/shell";
import type { DesktopSettingsSection } from "./desktop/settings-model";
import { DashboardRootErrorBoundary } from "./root-error-boundary";
import { useThreeStateSidebar } from "./shared/use-three-state-sidebar";
import { SidebarResizer } from "./shared/sidebar-resizer";
import { NavigationRail } from "./shared/navigation-rail";
import { parseWorkbenchTaskView, workbenchParent, type DashboardSection } from "./shared/navigation";
import { AppFrame } from "./shared/app-frame";
const DOCS_HOME_PATH = "README.md";

function App({
  desktopCloud,
  desktopHealth,
  language,
  onLanguageChange,
  onOpenDesktopSettings,
  setupComplete,
}: {
  desktopCloud: DesktopCloudState;
  desktopHealth: DesktopHealth;
  language: Language;
  onLanguageChange: (language: Language) => void;
  onOpenDesktopSettings?: (section?: DesktopSettingsSection) => void;
  setupComplete: boolean;
}) {
  const t = UI_TEXT[language];
  const { activeSection, capabilityView, activityView, workbenchView, openDashboardSection, openWorkbenchView, openCapabilityView, openActivityView } = useDashboardNavigation();
  const assetSlots = useInputAssetSlots();
  const assetSlotStatus = assetSlots.slots
    ? t.inputAssets.slotSummary(
        assetSlots.slots.filter((slot) => slot.current !== null).length,
        assetSlots.slots.length,
      )
    : "";
  const [error, setError] = useState("");
  const [detailTarget, setDetailTarget] = useState<DetailTarget>(null);
  const sidebarAvailable = activeSection === "home" || activeSection === "sessions";
  const sidebar = useThreeStateSidebar(browserStorage(), sidebarAvailable);
  const dashboardRuntimeReady = desktopHealth.gateway === "ready"
    && desktopHealth.agent_cli === "ready";

  const workspace = useSessionWorkspace({
    activeSection, runtimeReady: dashboardRuntimeReady, defaultDirectory: desktopHealth.workspace_root,
    onEnterSessions: () => openDashboardSection("sessions"), onOpenSearch: sidebar.openForSearch, onError: setError,
  });
  const { selectedSessionId, newConversation, selectedSession } = workspace.selection;
  const { openSession, startSkillConversation } = workspace.actions;
  const capabilitiesOpen = activeSection === "capabilities";
  const modelsQuery = useModelsQuery(
    dashboardRuntimeReady
      && (activeSection === "sessions" || (capabilitiesOpen && capabilityView === "models")),
  );
  const currentModelQuery = useCurrentModelQuery(dashboardRuntimeReady);
  const sessionModelQuery = useCurrentModelQuery(dashboardRuntimeReady && Boolean(selectedSessionId), selectedSessionId || undefined);
  const skillsQuery = useSkillsQuery(
    dashboardRuntimeReady && capabilitiesOpen && capabilityView === "skills",
  );
  const commandsQuery = useCommandsQuery(
    dashboardRuntimeReady && capabilitiesOpen && capabilityView === "skills",
  );
  const toolsetsQuery = useToolsetsQuery(
    dashboardRuntimeReady && capabilitiesOpen && capabilityView === "tools",
  );
  const mcpServersQuery = useMcpServersQuery(
    dashboardRuntimeReady && capabilitiesOpen && capabilityView === "connections",
  );
  useConversationEvents();

  useEffect(() => {
    if (!dashboardRuntimeReady) setDetailTarget(null);
  }, [dashboardRuntimeReady]);

  const { setCurrentModel, setCurrentThinkingLevel, modelSaving, thinkingSaving } = useModelActions({
    current: sessionModelQuery.data, sessionId: selectedSessionId || undefined,
    models: modelsQuery.data?.items ?? [], onError: setError,
  });
  const { toggleMcpServer, savingId: mcpSavingId } = useMcpActions(setError);

  const showDashboardHome = activeSection === "home";
  const hasEmbeddedPageHeader = activeSection === "capabilities"
    || activeSection === "team-skills"
    || activeSection === "activity"
    || activeSection === "workbench"
    || activeSection === "sessions"
    || activeSection === "automations";
  const activeQueries = activeSection === "sessions"
    ? [...workspace.queryStatus, modelsQuery, sessionModelQuery]
    : activeSection === "capabilities" && capabilityView === "models"
      ? [modelsQuery, currentModelQuery]
      : activeSection === "capabilities" && capabilityView === "tools"
        ? [toolsetsQuery]
        : activeSection === "capabilities" && capabilityView === "skills"
          ? [skillsQuery, commandsQuery]
          : activeSection === "capabilities" && capabilityView === "connections"
            ? [mcpServersQuery]
            : [];
  const showRefreshIndicator = dashboardRuntimeReady && activeSection !== "sessions"
    && activeQueries.some((current) => current.isFetching && !current.isPending);
  const backgroundError = dashboardRuntimeReady
    ? activeQueries.find((current) => current.isRefetchError)?.error
    : undefined;
  const visibleError = dashboardRuntimeReady ? error || queryError(backgroundError) : "";

  const tabs: Array<{ id: DashboardSection; label: string }> = [
    { id: "home", label: t.nav.home },
    { id: "sessions", label: t.nav.sessions },
    { id: "workbench", label: t.nav.workbench },
    { id: "automations", label: language === "zh" ? "定时任务" : "Automations" },
    { id: "capabilities", label: t.nav.capabilities },
    { id: "activity", label: t.nav.activity },
    { id: "team-skills", label: t.teamSkills.name },
  ];
  const pageTitle = activeSection === "home"
    ? t.home.title
    : activeSection === "sessions"
      ? newConversation ? t.conversation.newTitle : selectedSession?.title || t.sessions.title
      : t.app.title;
  const pageSubtitle = activeSection === "home"
    ? ""
    : activeSection === "sessions"
      ? selectedSession
        ? `${formatDate(selectedSession.last_active_at)} · ${formatNumber(selectedSession.input_tokens + selectedSession.output_tokens)} ${t.sessions.tokenSuffix}`
        : ""
      : "";
  const workbenchTask = parseWorkbenchTaskView(workbenchView);
  const runtimeStatusNavigationKey = `${activeSection}:${workbenchView}:${capabilityView}:${activityView}:${selectedSessionId}`;
  const runtimeStatusPopover = (
    <RuntimeStatusPopover
      currentModel={currentModelQuery.data ?? null}
      desktopCloud={desktopCloud}
      desktopHealth={desktopHealth}
      enabled={dashboardRuntimeReady}
      navigationKey={runtimeStatusNavigationKey}
      onOpenModels={() => openCapabilityView("models")}
      onOpenSettings={(section) => onOpenDesktopSettings?.(section)}
    />
  );
  const shellClassName = [
    "app-shell",
    sidebarAvailable ? "" : "sidebar-unavailable",
    sidebar.collapsed ? "sidebar-collapsed" : "",
    sidebar.peekOpen ? "sidebar-peeking" : "",
    activeSection === "sessions" ? "sessions-focus" : "",
  ].filter(Boolean).join(" ");

  return (
    <>
      <AppFrame className={shellClassName}
        navigation={<NavigationRail
          items={tabs}
          activeSection={activeSection}
          label={t.nav.aria}
          onNavigate={openDashboardSection}
          footer={<SidebarStatus onOpen={() => onOpenDesktopSettings?.("status")} />}
        />}
        sidebar={<SessionSidebar sidebar={sidebar} data={workspace.sidebar} actions={workspace.actions} />}
        resizer={<SidebarResizer expanded={sidebarAvailable && sidebar.expanded} storage={browserStorage()} />}
      >
        <section className={showDashboardHome ? "main-panel dashboard-home-panel" : "main-panel"}>
          {!showDashboardHome && !hasEmbeddedPageHeader ? (
            <header className={`main-header tab-${activeSection}`}>
              <div className="main-title">
                <h2>{pageTitle}</h2>
                {pageSubtitle ? <p>{pageSubtitle}</p> : null}
              </div>
            </header>
          ) : null}
          <section className={[
            "content-panel",
            activeSection === "sessions" ? "content-panel-fill" : "",
            activeSection === "home" ? "home-theme" : "",
            activeSection === "capabilities" ? "capabilities-theme" : "",
            activeSection === "automations" ? "automations-theme" : "",
            activeSection === "activity" ? "activity-theme" : "",
            activeSection === "workbench" ? "workbench-theme" : "",
            activeSection === "team-skills" ? "team-skills-panel" : "",
          ].filter(Boolean).join(" ")}>
            {visibleError ? (
              <Notice tone="danger" className="dashboard-query-notice">
                {t.common.errorPrefix(t.errors.api, visibleError)}
              </Notice>
            ) : null}
            {showRefreshIndicator ? (
              <div className="dashboard-refresh-indicator" role="status">{t.common.updating}</div>
            ) : null}
            {activeSection === "sessions" ? (
              <ConversationPage
                selection={workspace.selection}
                conversation={workspace.conversation}
                workspace={workspace.sidebar}
                actions={workspace.actions}
                setupComplete={setupComplete}
                model={{
                  currentModel: selectedSessionId ? sessionModelQuery.data ?? null : null,
                  models: modelsQuery.data?.items ?? [],
                  modelLoading: dashboardRuntimeReady && (!selectedSessionId || modelsQuery.isPending || sessionModelQuery.isPending),
                  modelSaving, thinkingSaving,
                  onModelChange: setCurrentModel,
                  onThinkingLevelChange: setCurrentThinkingLevel,
                }}
              />
            ) : null}
            {activeSection === "automations" ? <AutomationsPage defaultWorkspaceId={workspace.sidebar.activeWorkspaceId} ready={dashboardRuntimeReady} onOpenSession={workspace.actions.openSessionRun} /> : null}
            {activeSection === "home" ? (
              <DashboardHome
                enabled={dashboardRuntimeReady}
                onOpenSession={openSession}
                onOpenSessions={() => openDashboardSection("sessions")}
                onOpenStats={() => openActivityView("stats")}
              />
            ) : null}
            {activeSection === "workbench" && (workbenchView === "tasks" || workbenchView === "tools") ? (
              <WorkbenchIndex
                view={workbenchView}
                ready={dashboardRuntimeReady}
                assetStatus={assetSlotStatus}
                onOpen={openWorkbenchView}
                onOpenTeamSkills={() => openDashboardSection("team-skills")}
                syntheticPerformerStatus=""
              />
            ) : null}
            {activeSection === "workbench" && workbenchView === "synthetic-performer" ? (
              <SyntheticPerformerWorkbench onBack={() => openWorkbenchView(workbenchParent(workbenchView))} />
            ) : null}
            {activeSection === "workbench" && workbenchView === "vietnam-settings" ? (
              <VietnamSettingsWorkbench onBack={() => openWorkbenchView(workbenchParent(workbenchView))} />
            ) : null}
            {activeSection === "workbench" && workbenchView === "amazon-v2-settings" ? (
              <AmazonV2SettingsWorkbench onBack={() => openWorkbenchView(workbenchParent(workbenchView))} />
            ) : null}
            {activeSection === "workbench" && workbenchTask ? (
              <SkillTaskWorkbench
                key={workbenchView}
                skillName={workbenchTask.skill}
                taskId={workbenchTask.task}
                ready={dashboardRuntimeReady}
                defaultDirectory={desktopHealth.workspace_root}
                onBack={() => openWorkbenchView(workbenchParent(workbenchView))}
                onOpenSession={workspace.actions.openSessionRun}
                onInstallSkill={() => openDashboardSection("team-skills")}
              />
            ) : null}
            <TeamSkillsPage visible={activeSection === "team-skills"} />
            {activeSection === "workbench" && workbenchView === "input-assets" ? (
              <InputAssetsWorkbench
                error={assetSlots.error}
                loading={assetSlots.loading}
                onBack={() => openWorkbenchView(workbenchParent(workbenchView))}
                refresh={assetSlots.refresh}
                slots={assetSlots.slots}
              />
            ) : null}
            {activeSection === "capabilities" ? (
              <CapabilitiesPage
                capabilityView={capabilityView}
                openCapabilityView={openCapabilityView}
                dashboardRuntimeReady={dashboardRuntimeReady}
                modelsQuery={modelsQuery}
                currentModelQuery={currentModelQuery}
                skillsQuery={skillsQuery}
                commandsQuery={commandsQuery}
                toolsetsQuery={toolsetsQuery}
                mcpServersQuery={mcpServersQuery}
                onOpenDetail={setDetailTarget}
                startSkillConversation={startSkillConversation}
                mcpSavingId={mcpSavingId}
                toggleMcpServer={toggleMcpServer}
              />
            ) : null}
            {activeSection === "activity" ? (
              <section className="workspace-view">
                <header className="workspace-view-header">
                  <h1>{t.nav.activity}</h1>
                  <p>{t.usage.description}</p>
                </header>
                <div className="workspace-view-content">
                  <StatsView enabled={dashboardRuntimeReady} />
                </div>
              </section>
            ) : null}
          </section>
        </section>
      </AppFrame>
      <DetailModal
        themeClassName={capabilitiesOpen ? "capabilities-theme" : undefined}
        enabled={dashboardRuntimeReady}
        target={detailTarget}
        onClose={() => setDetailTarget(null)}
      />

      <div className={activeSection === "sessions" ? "runtime-status-host sessions-focus" : "runtime-status-host"}>
        {runtimeStatusPopover}
      </div>
    </>
  );
}

function DashboardApplication() {
  const [language, setLanguage] = useState<Language>(() => initialLanguage());
  const [fontSize, setFontSize] = useState(() => initialDashboardFontSize());
  const [theme, setTheme] = useState(() => initialDashboardTheme());
  const [prefersDark, setPrefersDark] = useState(
    () => window.matchMedia?.(DARK_MEDIA_QUERY).matches ?? false,
  );
  const t = UI_TEXT[language];

  // "system" has to keep following the OS after the window is already open, so
  // the query stays subscribed rather than being read once at startup.
  useEffect(() => {
    const query = window.matchMedia?.(DARK_MEDIA_QUERY);
    if (!query) return;
    const listener = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, []);

  useLayoutEffect(() => {
    const resolved = resolveTheme(theme, prefersDark);
    document.documentElement.dataset.theme = resolved;
    // Native controls - scrollbars, selects, form widgets - follow this and
    // nothing else, so leaving it out gives light scrollbars on a dark page.
    document.documentElement.style.colorScheme = resolved;
    // Preserve "system" so nativeTheme can release an earlier manual override.
    // Native chrome and embedded pages then receive the same browser preference.
    void window.lxe?.desktop?.applyAppearance(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // The selected theme still applies when persistent storage is unavailable.
    }
  }, [theme, prefersDark]);

  useLayoutEffect(() => {
    document.documentElement.dataset.fontSize = fontSize;
    try {
      window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, fontSize);
    } catch {
      // The selected font size still works when persistent storage is unavailable.
    }
  }, [fontSize]);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    } catch {
      // The active language still works when persistent storage is unavailable.
    }
  }, [language]);

  return (
    <I18nContext.Provider value={t}>
      <DesktopShell
        fontSize={fontSize}
        language={language}
        onFontSizeChange={setFontSize}
        onLanguageChange={setLanguage}
        onThemeChange={setTheme}
        theme={theme}
      >
        {({ cloud, health, openSettings, setupComplete }) => (
          <App
            desktopCloud={cloud}
            desktopHealth={health}
            language={language}
            onLanguageChange={setLanguage}
            onOpenDesktopSettings={window.lxe ? openSettings : undefined}
            setupComplete={setupComplete}
          />
        )}
      </DesktopShell>
    </I18nContext.Provider>
  );
}

// Reuse the root across vite HMR full-reloads of this entry module.
const rootContainer = document.getElementById("root")! as HTMLElement & {
  __appRoot?: ReturnType<typeof createRoot>;
};
const appRoot = rootContainer.__appRoot ?? createRoot(rootContainer);
rootContainer.__appRoot = appRoot;
appRoot.render(
  <DashboardRootErrorBoundary>
    <DashboardQueryProvider>
      <DashboardApplication />
    </DashboardQueryProvider>
  </DashboardRootErrorBoundary>
);
