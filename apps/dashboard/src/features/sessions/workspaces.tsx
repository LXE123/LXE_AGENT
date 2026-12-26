import { Notice } from "../../shared/ui/notice";
import { LoadingState, InlineError } from "../../shared/ui/feedback";
import { Button, IconButton } from "../../shared/ui/button";
import { Badge } from "../../shared/ui/badge";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, FolderOpen, FolderPlus, MoreHorizontal, Plus } from "lucide-react";
import { Menu, MenuItem, MenuItemRadio, MenuSeparator, useMenu } from "../../shared/ui/menu";
import { ICON } from "../../shared/icon-size";
import { flattenSessionPages, queryError, useSessionsInfiniteQuery, useSessionStatus } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { SessionsIndex } from "./view";
import type { ConversationDisplaySnapshot } from "./display-controller";
import "./workspaces.css";
import { WorkspaceOpenButton } from "../workspace-apps/WorkspaceOpenButton";
import { directoryName, UNGROUPED_WORKSPACE, workspaceGroups, workspaceLabel, type SessionWorkspace } from "./workspace-state";
import { WorkspaceActionsMenu, WorkspaceDeleteDialog, WorkspaceRenameDialog } from "./workspace-actions";
import { isContextMenuKey, useRowMenuPointer, type RowMenuTarget } from "./row-menu";

type IndexProps = ComponentProps<typeof SessionsIndex>;
type WorkspaceIndexProps = {
  children?: ReactNode;
  index: Omit<IndexProps, "onNew"> & { onNew: (id?: string) => void };
  currentBlank?: import("@lxe/desktop-protocol").SessionPayload | null;
  expanded: Record<string, boolean>;
  onExpandedChange: (id: string, expanded: boolean) => void;
  onRename: (id: string, name: string) => Promise<void>;
  onDeleteWorkspace: (id: string) => Promise<void>;
  display: ConversationDisplaySnapshot;
  workspaces: SessionWorkspace[];
  defaultDirectory: string;
  activeWorkspaceId: string | null;
  enabled: boolean;
  workspaceError: string;
  workspacesLoading: boolean;
  onRetryWorkspaces: () => void;
};

type WorkspaceMenu = RowMenuTarget & { workspace: SessionWorkspace };

function WorkspaceGroup({ workspace, label, props, menuId, onActions }: {
  workspace: SessionWorkspace | null; label: string; props: WorkspaceIndexProps; menuId?: string;
  onActions: (target: Pick<WorkspaceMenu, "workspace" | "focusTarget"> | null, pointer?: MouseEvent) => void;
}) {
  const t = useUiText();
  const toggle = useRef<HTMLButtonElement>(null);
  const id = workspace?.workspace_id ?? null;
  const key = id ?? UNGROUPED_WORKSPACE;
  const expanded = props.expanded[key] ?? (id === props.activeWorkspaceId || workspace?.directory === props.defaultDirectory);
  // Ungrouped needs its first page even when collapsed to know whether it exists.
  const query = useSessionsInfiniteQuery("", props.enabled && (expanded || !workspace), id);
  const sessions = useMemo(() => flattenSessionPages(query.data?.pages), [query.data?.pages]);
  const blank = props.currentBlank?.workspace_id === id ? props.currentBlank : null;
  const items = useMemo(() => blank
    ? [{ ...blank, title: t.conversation.newTitle }, ...sessions.items.filter(item => item.session_id !== blank.session_id)]
    : sessions.items, [blank, sessions.items, t.conversation.newTitle]);
  const { fetchNextPage } = query;
  const { onNew } = props.index;
  const loadMore = useCallback(() => { void fetchNextPage(); }, [fetchNextPage]);
  const newSession = useCallback(() => onNew(id ?? undefined), [onNew, id]);
  const statuses = useSessionStatus(sessions.items.map(item => item.session_id), props.enabled && expanded, props.display, false);
  if (!workspace && !sessions.items.length && !blank && !query.isError) return null;
  return <section data-workspace-directory={workspace?.directory} data-workspace-id={key} className="workspace-group">
    <div className="workspace-group-header" onContextMenu={event => {
      event.preventDefault();
      if (workspace && props.enabled) onActions({ workspace, focusTarget: toggle.current! }, event);
    }}>
      <button ref={toggle} type="button" className="workspace-group-toggle" aria-expanded={expanded} title={workspace?.directory}
        onKeyDown={event => {
          if (!isContextMenuKey(event)) return;
          event.preventDefault();
          if (workspace && props.enabled) onActions({ workspace, focusTarget: event.currentTarget });
        }} onClick={() => props.onExpandedChange(key, !expanded)}>
        <span>{label}</span>
        {workspace?.directory === props.defaultDirectory ? <Badge className="workspace-default-badge">{t.workspaces.defaultBadge}</Badge> : null}
      </button>
      {workspace ? <>
        <IconButton size="xs" icon={MoreHorizontal} className="workspace-icon-button workspace-actions-trigger" disabled={!props.enabled}
          tooltip={t.workspaces.actions} label={`${t.workspaces.actions}: ${label}`} aria-haspopup="menu"
          aria-expanded={!!menuId} aria-controls={menuId} popoverTarget={menuId}
          onClick={event => { event.preventDefault(); onActions(menuId ? null : { workspace, focusTarget: event.currentTarget }); }} />
        <IconButton size="xs" icon={Plus} className="workspace-icon-button" label={t.workspaces.newIn(label)}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }} onClick={() => props.index.onNew(workspace.workspace_id)} />
      </> : null}
    </div>
    {expanded ? <div className="workspace-group-sessions">
      <SessionsIndex {...props.index} searchOpen={false} query="" sessions={items}
        statuses={statuses.items} statusUnavailable={!statuses.ready} statusError={statuses.error}
        initialLoading={props.enabled && query.isPending} loadingMore={query.isFetchingNextPage}
        error={queryError(query.error)} loadMoreError={query.isFetchNextPageError ? queryError(query.error) : ""}
        hasMore={Boolean(query.hasNextPage)} onLoadMore={loadMore} onNew={newSession} />
      {query.isError && !sessions.items.length ? <Button variant="ghost" className="workspace-load-more" onClick={() => void query.refetch()}>{t.workspaces.retry}</Button> : null}
    </div> : null}
  </section>;
}

export function WorkspacesIndex(props: WorkspaceIndexProps) {
  const t = useUiText();
  const { searchOpen, visible, onTransientInteractionChange } = props.index;
  const groups = workspaceGroups(props.workspaces, props.defaultDirectory);
  const newButton = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const { openAtPointer, pointerAnchor } = useRowMenuPointer();
  const [menu, setMenu] = useState<WorkspaceMenu | null>(null);
  const [renaming, setRenaming] = useState<SessionWorkspace | null>(null);
  const [deleting, setDeleting] = useState<{ workspace: SessionWorkspace; label: string } | null>(null);
  const focusAfterDelete = useRef(false);
  const closeDelete = useCallback((deleted = false) => {
    focusAfterDelete.current = deleted;
    setDeleting(null);
  }, []);
  // A frame can run before React removes the modal. Focus its replacement
  // only after the dialog has closed and the sidebar is no longer inert.
  useLayoutEffect(() => {
    if (deleting || !focusAfterDelete.current) return;
    focusAfterDelete.current = false;
    newButton.current?.focus();
  }, [deleting]);
  useEffect(() => { if (!visible || searchOpen) setMenu(null); }, [visible, searchOpen]);
  useEffect(() => {
    if (!menu && !renaming && !deleting) return;
    onTransientInteractionChange?.(true);
    return () => onTransientInteractionChange?.(false);
  }, [Boolean(menu || renaming || deleting), onTransientInteractionChange]);
  return <div className="workspace-index">
    {pointerAnchor}
    <div className="sidebar-shortcuts">
      <button ref={newButton} className="sidebar-shortcut session-new-button" type="button" onClick={() => props.index.onNew()} aria-label={t.sessions.newConversationAria}>
        <Plus size={ICON.md} />{t.sessions.newConversation}
      </button>
      {props.children}
    </div>
    {searchOpen ? <SessionsIndex {...props.index} /> : <div className="workspace-index-scroll sidebar-scroll-area" onScroll={() => setMenu(null)}>
      {props.workspaceError ? <Notice tone="danger" action={<Button size="sm" onClick={props.onRetryWorkspaces}>{t.workspaces.retry}</Button>}>{props.workspaceError}</Notice> : null}
      {props.workspacesLoading ? <LoadingState layout="inline">{t.sessions.loading}</LoadingState> : null}
      {groups.map(group => <WorkspaceGroup key={group.workspace_id} workspace={group}
        label={workspaceLabel(group.directory, groups, props.defaultDirectory, t.workspaces.defaultName)} props={props}
        menuId={menu?.workspace.workspace_id === group.workspace_id ? menuId : undefined}
        onActions={(target, pointer) => {
          if (target && pointer) openAtPointer(pointer, target.focusTarget, position => setMenu({ workspace: target.workspace, ...position }));
          else setMenu(target && { ...target, anchor: target.focusTarget });
        }} />)}
      <WorkspaceGroup workspace={null} label={t.workspaces.ungrouped} props={props} onActions={() => {}} />
    </div>}
    {menu ? <WorkspaceActionsMenu key={menu.pointerTime} id={menuId} anchor={menu.anchor} focusTarget={menu.focusTarget}
      onClose={() => setMenu(null)} onRename={() => {
      setRenaming(menu.workspace);
    }} onDelete={() => {
      setDeleting({ workspace: menu.workspace,
        label: workspaceLabel(menu.workspace.directory, groups, props.defaultDirectory, t.workspaces.defaultName) });
    }} /> : null}
    {renaming ? <WorkspaceRenameDialog workspace={renaming} onClose={() => setRenaming(null)} onRename={props.onRename} /> : null}
    {deleting ? <WorkspaceDeleteDialog workspace={deleting.workspace} label={deleting.label}
      committed={!props.workspaces.some(item => item.workspace_id === deleting.workspace.workspace_id)}
      onClose={closeDelete} onDelete={props.onDeleteWorkspace} /> : null}
  </div>;
}

export function WorkspaceControl({ directory, workspaceId, workspaces, defaultDirectory, editable, disabled, onChange, onChoose }: {
  directory: string; workspaceId: string | null; workspaces: SessionWorkspace[]; defaultDirectory: string; editable: boolean; disabled: boolean;
  onChange: (id: string) => void; onChoose: () => Promise<void>;
}) {
  const t = useUiText();
  const [error, setError] = useState("");
  useEffect(() => setError(""), [directory]);
  const menu = useMenu({ placement: "bottom-start" });
  const groups = workspaceGroups(workspaces, defaultDirectory);
  const current = groups.find(item => item.workspace_id === workspaceId);
  const invoke = async (action: () => Promise<void>) => {
    setError("");
    try { await action(); } catch (cause) { setError(queryError(cause)); }
  };
  if (!editable) {
    return <div className="conversation-workspace is-readonly">
      <WorkspaceOpenButton directory={directory} />
    </div>;
  }
  const label = current ? workspaceLabel(current.directory, groups, defaultDirectory, t.workspaces.defaultName)
    : directory ? `${directoryName(directory)} · ${t.workspaces.ungrouped}` : t.workspaces.choose;
  return <div className="conversation-workspace">
    <Button {...menu.triggerProps} variant="ghost" size="sm" icon={FolderOpen} trailingIcon={ChevronDown} className="conversation-workspace-trigger"
      value={current?.workspace_id ?? ""} aria-label={`${t.workspaces.choose}: ${label}`} title={directory || undefined} disabled={disabled}>
      <span className="conversation-workspace-name">{label}</span>
    </Button>
    <Menu {...menu.menuProps} label={t.workspaces.choose} className="conversation-workspace-menu">
      {!current && directory ? <MenuItemRadio checked description={directory} onSelect={() => {}}>{label}</MenuItemRadio> : null}
      {groups.map(item => <MenuItemRadio key={item.workspace_id} checked={item.workspace_id === current?.workspace_id}
        description={item.directory} detail={item.directory === defaultDirectory ? t.workspaces.defaultBadge : undefined}
        onSelect={() => { if (item.workspace_id !== current?.workspace_id) onChange(item.workspace_id); }}>
        {workspaceLabel(item.directory, groups, defaultDirectory, t.workspaces.defaultName)}
      </MenuItemRadio>)}
      {groups.length ? <MenuSeparator /> : null}
      <MenuItem icon={FolderPlus} className="conversation-workspace-add" onSelect={() => void invoke(onChoose)}>{t.workspaces.addFolder}</MenuItem>
    </Menu>
    {error ? <InlineError>{error}</InlineError> : null}
  </div>;
}
