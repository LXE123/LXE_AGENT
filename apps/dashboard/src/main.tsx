import { CompanionProvider } from "./shared/companions";
import { Notice } from "./shared/ui/notice";
import { dashboardPages, dashboardNavigation, type PageContext } from "./pages";
import { SessionSidebar } from "./features/sessions/SessionSidebar";
import { useDashboardNavigation, browserStorage } from "./shared/use-dashboard-navigation";
import { useSessionWorkspace } from "./features/sessions/use-session-workspace";
import { useModelActions } from "./api/model-actions";
import { usePageQueryReports } from "./shared/use-page-query-status";
import { useConversationEvents } from "./features/sessions/use-conversation-events";
import { Fragment, useEffect, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  DesktopCloudState,
  DesktopHealth,
} from "@lxe/desktop-protocol";

import "./styles.css";
import "./shared/motion";
import "./features/capabilities/theme.css";
import "./features/workbench/index-theme.css";
import "./features/workbench/detail-theme.css";
import "./desktop/update-control.css";
import "./shared/navigation-rail.css";
import "./shared/app-chrome.css";
import "./shared/app-frame.css";
import { SidebarStatus } from "./desktop/sidebar-status";
import { DashboardQueryProvider } from "./api/query-client";
import { useCurrentModelQuery, useModelsQuery } from "./api/queries";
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
import { NavigationButton, NavigationRail } from "./shared/navigation-rail";
import { DASHBOARD_SECTION_IDS } from "./shared/navigation";
import { SkillTypeCatalogContext } from "./shared/skill-type-catalog";
import { AppFrame } from "./shared/app-frame";

function App({
  desktopCloud,
  desktopHealth,
  mediaKeysOnly,
  language,
  onOpenDesktopSettings,
}: {
  desktopCloud: DesktopCloudState;
  desktopHealth: DesktopHealth;
  mediaKeysOnly: boolean;
  language: Language;
  onOpenDesktopSettings?: (section?: DesktopSettingsSection) => void;
}) {
  const t = UI_TEXT[language];
  const { route, navigate } = useDashboardNavigation();
  const activeSection = route.section;
  const activePage = dashboardPages[activeSection];
  const assetSlots = useInputAssetSlots();
  const [error, setError] = useState("");
  const [detailTarget, setDetailTarget] = useState<DetailTarget>(null);
  const sidebarAvailable = activePage.sidebarAvailable ?? false;
  const sidebar = useThreeStateSidebar(browserStorage(), sidebarAvailable, activeSection === "workbench");
  const dashboardRuntimeReady = desktopHealth.gateway === "ready"
    && desktopHealth.agent_cli === "ready";

  const workspace = useSessionWorkspace({
    activeSection, runtimeReady: dashboardRuntimeReady, defaultDirectory: desktopHealth.workspace_root,
    navigate, onOpenSearch: sidebar.openForSearch, onError: setError,
  });
  const { selectedSessionId } = workspace.selection;
  const waitingCount = workspace.sidebar.waitingStates.size;
  const sidebarExpanded = sidebarAvailable && sidebar.expanded;
  const { rail, sidebarItem } = dashboardNavigation(t, sidebarExpanded);
  const railItems = rail.map(item => item.id === "sessions" && waitingCount > 0
    ? { ...item, attention: { label: t.nav.sessionsWaiting(item.label, waitingCount) } }
    : item);
  const modelsQuery = useModelsQuery(dashboardRuntimeReady && activeSection === "sessions");
  const currentModelQuery = useCurrentModelQuery(dashboardRuntimeReady);
  const sessionModelQuery = useCurrentModelQuery(dashboardRuntimeReady && Boolean(selectedSessionId), selectedSessionId || undefined);
  useConversationEvents();

  useEffect(() => {
    if (!dashboardRuntimeReady) setDetailTarget(null);
  }, [dashboardRuntimeReady]);

  const { setCurrentModel, setCurrentThinkingLevel, modelSaving, thinkingSaving } = useModelActions({
    current: sessionModelQuery.data, sessionId: selectedSessionId || undefined,
    models: modelsQuery.data?.items ?? [], onError: setError,
  });
  const { reports, reportPageQueryStatus } = usePageQueryReports();
  const report = reports[activeSection];
  const showRefreshIndicator = dashboardRuntimeReady && activePage.showRefreshIndicator !== false && report?.refreshing;
  const visibleError = dashboardRuntimeReady ? error || report?.refetchError : "";

  const pageContext: PageContext = {
    route, navigate, reportPageQueryStatus, runtimeReady: dashboardRuntimeReady,
    workspace, assetSlots, setError, setDetailTarget,
    modelsQuery, sessionModelQuery,
    // Read the session query flags only when rendering the conversation.
    get sessionModel() {
      // The current model can be a default without credentials. Only the catalog tells us if there are alternatives.
      const models = modelsQuery.data?.items;
      const modelSetup = dashboardRuntimeReady && onOpenDesktopSettings && models
        && !models.some(row => row.selectable && row.model_options.length)
        ? { openSettings: onOpenDesktopSettings, mediaKeysOnly, signedIn: desktopCloud.auth_mode === "account" && !desktopCloud.account_expired }
        : undefined;
      return {
        currentModel: dashboardRuntimeReady && selectedSessionId ? sessionModelQuery.data ?? null : null,
        models: models ?? [],
        modelSetup,
        runtimeUnavailableMessage: desktopHealth.gateway === "starting" || desktopHealth.agent_cli === "starting"
          ? t.conversation.starting : t.conversation.unavailable,
        modelLoading: dashboardRuntimeReady && !modelSetup && (!selectedSessionId || modelsQuery.isPending || sessionModelQuery.isPending),
        modelSaving, thinkingSaving,
        onModelChange: setCurrentModel,
        onThinkingLevelChange: setCurrentThinkingLevel,
      };
    },
  };
  const runtimeStatusNavigationKey = `${activeSection}:${route.view ?? ""}:${selectedSessionId}`;
  const runtimeStatusPopover = (
    <RuntimeStatusPopover
      currentModel={currentModelQuery.data ?? null}
      desktopCloud={desktopCloud}
      desktopHealth={desktopHealth}
      enabled={dashboardRuntimeReady}
      navigationKey={runtimeStatusNavigationKey}
      onOpenModels={() => navigate("capabilities", "models")}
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
    <SkillTypeCatalogContext.Provider value={desktopCloud.skill_type_catalog}>
      <AppFrame className={shellClassName} sidebarExpanded={sidebarExpanded}
        navigation={<NavigationRail
          items={railItems}
          activeSection={activeSection}
          label={t.nav.aria}
          onNavigate={navigate}
          footer={<SidebarStatus onOpen={() => onOpenDesktopSettings?.()} />}
        />}
        sidebar={<SessionSidebar sidebar={sidebar} data={workspace.sidebar} actions={workspace.actions}>
          {sidebarItem && <NavigationButton sidebar item={sidebarItem} activeSection={activeSection}
            onNavigate={section => { sidebar.dismissDrawer(); navigate(section); }} />}
        </SessionSidebar>}
        resizer={<SidebarResizer available={sidebarAvailable} mode={sidebar.mode}
          setExpanded={sidebar.setExpanded} storage={browserStorage()} />}
      >
        <section className="main-panel">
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
    </SkillTypeCatalogContext.Provider>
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
    const root = document.documentElement;
    root.dataset.themeSwitching = "";
    root.dataset.theme = resolved;
    // Native controls - scrollbars, selects, form widgets - follow this and
    // nothing else, so leaving it out gives light scrollbars on a dark page.
    root.style.colorScheme = resolved;
    // Paint the new palette once before restoring ordinary hover transitions.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { delete root.dataset.themeSwitching; });
    });
    // Preserve "system" so nativeTheme can release an earlier manual override.
    // Native chrome and embedded pages then receive the same browser preference.
    void window.lxe?.desktop?.applyAppearance(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // The selected theme still applies when persistent storage is unavailable.
    }
    return () => {
      cancelAnimationFrame(frame);
      delete root.dataset.themeSwitching;
    };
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
        {({ cloud, health, openSettings, mediaKeysOnly }) => (
          <App
            desktopCloud={cloud}
            mediaKeysOnly={mediaKeysOnly}
            desktopHealth={health}
            language={language}
            onOpenDesktopSettings={window.lxe ? openSettings : undefined}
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
      <CompanionProvider><DashboardApplication /></CompanionProvider>
    </DashboardQueryProvider>
  </DashboardRootErrorBoundary>
);
