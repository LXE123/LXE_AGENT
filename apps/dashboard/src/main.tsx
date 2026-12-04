import { Notice } from "./shared/ui/notice";
import { dashboardPages, dashboardRailItems, type PageContext } from "./pages";
import { SessionSidebar } from "./features/sessions/SessionSidebar";
import { useDashboardNavigation, browserStorage } from "./shared/use-dashboard-navigation";
import { useSessionWorkspace } from "./features/sessions/use-session-workspace";
import { useModelActions } from "./api/model-actions";
import { useMcpActions } from "./api/mcp-actions";
import { useConversationEvents } from "./features/sessions/use-conversation-events";
import { Fragment, useEffect, useLayoutEffect, useState } from "react";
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
import { RuntimeStatusPopover } from "./features/runtime-status/view";
import { useInputAssetSlots } from "./features/workbench/input-assets-view";
import { DesktopShell } from "./desktop/shell";
import type { DesktopSettingsSection } from "./desktop/settings-model";
import { DashboardRootErrorBoundary } from "./root-error-boundary";
import { useThreeStateSidebar } from "./shared/use-three-state-sidebar";
import { SidebarResizer } from "./shared/sidebar-resizer";
import { NavigationRail } from "./shared/navigation-rail";
import { DASHBOARD_SECTION_IDS } from "./shared/navigation";
import { AppFrame } from "./shared/app-frame";

function App({
  desktopCloud,
  desktopHealth,
  language,
  onOpenDesktopSettings,
  setupComplete,
}: {
  desktopCloud: DesktopCloudState;
  desktopHealth: DesktopHealth;
  language: Language;
  onOpenDesktopSettings?: (section?: DesktopSettingsSection) => void;
  setupComplete: boolean;
}) {
  const t = UI_TEXT[language];
  const navigation = useDashboardNavigation();
  const { activeSection, capabilityView, activityView, workbenchView, openDashboardSection, openCapabilityView } = navigation;
  const activePage = dashboardPages[activeSection];
  const assetSlots = useInputAssetSlots();
  const [error, setError] = useState("");
  const [detailTarget, setDetailTarget] = useState<DetailTarget>(null);
  const sidebarAvailable = activePage.sidebarAvailable ?? false;
  const sidebar = useThreeStateSidebar(browserStorage(), sidebarAvailable);
  const dashboardRuntimeReady = desktopHealth.gateway === "ready"
    && desktopHealth.agent_cli === "ready";

  const workspace = useSessionWorkspace({
    activeSection, runtimeReady: dashboardRuntimeReady, defaultDirectory: desktopHealth.workspace_root,
    onEnterSessions: () => openDashboardSection("sessions"), onOpenSearch: sidebar.openForSearch, onError: setError,
  });
  const { selectedSessionId } = workspace.selection;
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

  const pageContext: PageContext = {
    navigation, runtimeReady: dashboardRuntimeReady, workspace, assetSlots, setupComplete, setError, setDetailTarget,
    // Read the session query flags only when rendering the conversation.
    get sessionModel() {
      return {
        currentModel: selectedSessionId ? sessionModelQuery.data ?? null : null,
        models: modelsQuery.data?.items ?? [],
        modelLoading: dashboardRuntimeReady && (!selectedSessionId || modelsQuery.isPending || sessionModelQuery.isPending),
        modelSaving, thinkingSaving,
        onModelChange: setCurrentModel,
        onThinkingLevelChange: setCurrentThinkingLevel,
      };
    },
    capabilities: {
      modelsQuery, currentModelQuery, skillsQuery, commandsQuery, toolsetsQuery, mcpServersQuery, mcpSavingId, toggleMcpServer,
    },
  };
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
    activePage.focusClassName,
  ].filter(Boolean).join(" ");

  return (
    <>
      <AppFrame className={shellClassName}
        navigation={<NavigationRail
          items={dashboardRailItems(t)}
          activeSection={activeSection}
          label={t.nav.aria}
          onNavigate={openDashboardSection}
          footer={<SidebarStatus onOpen={() => onOpenDesktopSettings?.("status")} />}
        />}
        sidebar={<SessionSidebar sidebar={sidebar} data={workspace.sidebar} actions={workspace.actions} />}
        resizer={<SidebarResizer expanded={sidebarAvailable && sidebar.expanded} storage={browserStorage()} />}
      >
        <section className={["main-panel", activePage.mainPanelClassName].filter(Boolean).join(" ")}>
          <section className={`content-panel ${activePage.contentClassName}`}>
            {visibleError ? (
              <Notice tone="danger" className="dashboard-query-notice">
                {t.common.errorPrefix(t.errors.api, visibleError)}
              </Notice>
            ) : null}
            {showRefreshIndicator ? (
              <div className="dashboard-refresh-indicator" role="status">{t.common.updating}</div>
            ) : null}
            {DASHBOARD_SECTION_IDS.map(id => {
              const page = dashboardPages[id];
              const visible = id === activeSection;
              return visible || page.keepAlive
                ? <Fragment key={id}>{page.render(pageContext, visible)}</Fragment>
                : null;
            })}
          </section>
        </section>
      </AppFrame>
      <DetailModal
        themeClassName={activePage.detailThemeClassName}
        enabled={dashboardRuntimeReady}
        target={detailTarget}
        onClose={() => setDetailTarget(null)}
      />

      <div className={["runtime-status-host", activePage.focusClassName].filter(Boolean).join(" ")}>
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
