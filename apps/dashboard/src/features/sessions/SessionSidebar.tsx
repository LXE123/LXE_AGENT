import { IconButton } from "../../shared/ui/button";
import { useEffect, type ReactNode } from "react";
import { SessionRenameDialog } from "./session-rename";
import { PanelLeft, Search } from "lucide-react";
import { useUiText } from "../../shared/i18n";
import type { useThreeStateSidebar } from "../../shared/use-three-state-sidebar";
import type { SessionWorkspace } from "./use-session-workspace";
import { WorkspacesIndex } from "./workspaces";
import { useSidebarScrollbar } from "./use-sidebar-scrollbar";
import "./sidebar-theme.css";

type Props = Readonly<{
  children?: ReactNode;
  sidebar: ReturnType<typeof useThreeStateSidebar>;
  data: SessionWorkspace["sidebar"];
  actions: Pick<SessionWorkspace["actions"], "openSearch" | "expandWorkspace" | "renameWorkspace" | "deleteWorkspace" | "retryWorkspaces" | "chooseNewWorkspace" | "changeSearch" | "sessionIndex" | "renameSession" | "cancelSessionRename">;
}>;

export function SessionSidebar({ sidebar, data, actions, children }: Props) {
  const t = useUiText();
  // Only list inputs cross the memo boundary. In particular, display changes on every stream tick.
  const {
    currentBlank, expanded, display, workspaces, defaultDirectory, activeWorkspaceId, enabled,
    workspaceError, workspacesLoading, renamingSession, ...index
  } = data;
  const sessionSidebarExpanded = sidebar.expanded;
  const sidebarMode = sidebar.mode;
  const sidebarVisible = sidebar.visible;
  useSidebarScrollbar(sidebar.panelRef, sidebarVisible);
  useEffect(() => {
    if (!renamingSession) return;
    sidebar.onTransientInteractionChange(true);
    return () => sidebar.onTransientInteractionChange(false);
  }, [Boolean(renamingSession), sidebar.onTransientInteractionChange]);
  return <>
    {renamingSession ? <SessionRenameDialog key={renamingSession.session_id} session={renamingSession} onClose={actions.cancelSessionRename} onRename={actions.renameSession} /> : null}
    <div
      hidden={!sidebar.available}
      className={sidebarVisible ? "sidebar-window-controls sidebar-visible" : "sidebar-window-controls"}
      {...sidebar.controlProps}
    >
      <IconButton
        icon={PanelLeft}
        aria-controls="app-sidebar"
        aria-expanded={sidebarVisible}
        label={sessionSidebarExpanded ? t.sidebar.collapse : t.sidebar.expand}
        className={
          sidebarVisible
            ? "sidebar-icon-button sidebar-toggle-button is-open"
            : "sidebar-icon-button sidebar-toggle-button"
        }
        onClick={sidebar.toggle}
        ref={sidebar.toggleRef} />
    </div>
    {sidebar.available && sessionSidebarExpanded ? <button
      className="sidebar-dismiss"
      type="button"
      aria-label={t.sidebar.collapse}
      onClick={sidebar.toggle}
      tabIndex={-1}
    /> : null}
    <aside
      hidden={!sidebar.available}
      aria-hidden={!sidebarVisible}
      aria-label={t.workspaces.title}
      className={`app-sidebar conversation-chrome-theme is-${sidebarMode}`}
      id="app-sidebar"
      inert={!sidebarVisible}
      ref={sidebar.panelRef}
      {...sidebar.panelProps}
    >
      <div className="sidebar-list-header">
        <span>{t.app.title}</span>
        <IconButton
          icon={Search}
          label={t.sessions.searchAria}
          aria-pressed={index.searchOpen}
          className={
            index.searchOpen
              ? "sidebar-icon-button sidebar-search-button is-selected"
              : "sidebar-icon-button sidebar-search-button"
          }
          onClick={actions.openSearch} />
      </div>
      <div className="sidebar-session-section">
        <WorkspacesIndex
          currentBlank={currentBlank}
          expanded={expanded}
          display={display}
          workspaces={workspaces}
          defaultDirectory={defaultDirectory}
          activeWorkspaceId={activeWorkspaceId}
          enabled={enabled}
          workspaceError={workspaceError}
          workspacesLoading={workspacesLoading}
          onExpandedChange={actions.expandWorkspace}
          onRename={actions.renameWorkspace}
          onDeleteWorkspace={actions.deleteWorkspace}
          onRetryWorkspaces={actions.retryWorkspaces}
          onChoose={actions.chooseNewWorkspace}
          index={{
            ...index, ...actions.sessionIndex, embedded: true, visible: sidebarVisible,
            onQueryChange: actions.changeSearch,
            onTransientInteractionChange: sidebar.onTransientInteractionChange,
          }}
        >{children}</WorkspacesIndex>
      </div>
    </aside>
  </>;
}
