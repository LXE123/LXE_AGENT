import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, GitFork, Inbox, MoreVertical, Pencil, Pin, PinOff, Plus, Search, Trash2, X } from "lucide-react";
import type { SessionPayload } from "../../api/payloads";
import { formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { Badge } from "../../shared/ui/badge";
import { Button, IconButton } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/dialog";
import { EmptyState, InlineError, LoadingState } from "../../shared/ui/feedback";
import { Menu, MenuItem } from "../../shared/ui/menu";
import { Notice } from "../../shared/ui/notice";
import { Spinner } from "../../shared/ui/spinner";
import { Tooltip } from "../../shared/ui/tooltip";
import { groupSidebarSessions } from "./model";
import { isContextMenuKey, useRowMenuPointer, type RowMenuTarget } from "./row-menu";
import { sessionBranchPath, sessionTree, type SessionBranch } from "./session-tree";
import type { SessionWaitingState } from "./use-session-workspace";
import "./conversation-theme.css";
import "./session-tree.css";

function SessionActionsMenu({
  id,
  anchor,
  focusTarget,
  deletingBlocked,
  error,
  pending,
  session,
  onClose,
  onDelete,
  onPin,
  onRename,
  onFork,
  forkDisabled = false,
}: RowMenuTarget & {
  id: string;
  deletingBlocked: boolean;
  error: string;
  pending: boolean;
  session: SessionPayload;
  onClose: () => void;
  onDelete: () => void;
  onPin: () => void;
  onRename?: () => void;
  onFork?: () => void;
  forkDisabled?: boolean;
}) {
  const t = useUiText();
  return <Menu id={id} open anchor={anchor} focusTarget={focusTarget} placement={anchor === focusTarget ? "bottom-end" : "bottom-start"}
    onOpenChange={onClose} className="session-actions-menu"
    label={t.sessions.actionsFor(session.title || t.common.unnamedSession)}>
    {onRename && !session.blank && <MenuItem icon={Pencil} disabled={pending} onSelect={onRename}>{t.sessions.rename}</MenuItem>}
    {onFork && <MenuItem icon={GitFork} disabled={pending || forkDisabled} onSelect={onFork}>{t.sessions.createBranch}</MenuItem>}
    <MenuItem icon={session.pinned_at > 0 ? PinOff : Pin} disabled={pending} onSelect={onPin}>
      {session.pinned_at > 0 ? t.sessions.unpin : t.sessions.pin}
    </MenuItem>
    <MenuItem icon={Trash2} tone="danger" disabled={pending || deletingBlocked} onSelect={onDelete}>{t.sessions.delete}</MenuItem>
    {error && <InlineError className="session-actions-error">{error}</InlineError>}
  </Menu>;
}

function SessionDeleteDialog({
  error,
  pending,
  session,
  onCancel,
  onConfirm,
}: {
  error: string;
  pending: boolean;
  session: SessionPayload;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useUiText();
  const title = session.title || t.common.unnamedSession;
  return <ConfirmDialog className="session-delete-dialog session-delete-confirm-dialog conversation-chrome-theme"
    title={t.sessions.deleteTitle} description={t.sessions.deletePrompt(title)} tone="danger"
    pending={pending} error={error} onCancel={onCancel} onConfirm={onConfirm}
    cancelLabel={t.sessions.cancelDelete} confirmLabel={pending ? t.sessions.deleting : t.sessions.deleteConfirm}>
    <p className="session-delete-note">{t.sessions.deleteNote}</p>
  </ConfirmDialog>;
}

export const SessionsIndex = React.memo(function SessionsIndex({
  embedded = false,
  sessions,
  query,
  searchOpen,
  searchFocusKey = 0,
  initialLoading,
  loadingMore,
  error,
  hasMore,
  loadMoreError,
  selectedSessionId,
  onQueryChange,
  onSearchClose,
  onLoadMore,
  onNew,
  onOpen,
  onPin,
  onRenameSession,
  onForkSession,
  forking = false,
  onDelete,
  onTransientInteractionChange,
  visible = true,
  deleteBlockedSessionIds = [],
  statuses,
  waitingStates,
  statusUnavailable = false,
  statusError = "",
}: {
  embedded?: boolean;
  sessions: SessionPayload[];
  query: string;
  searchOpen: boolean;
  searchFocusKey?: number;
  initialLoading: boolean;
  loadingMore: boolean;
  error: string;
  hasMore: boolean;
  loadMoreError: string;
  selectedSessionId: string;
  onQueryChange: (value: string) => void;
  onSearchClose: () => void;
  onLoadMore: () => void;
  onNew: () => void;
  onOpen: (session: SessionPayload) => void;
  onRenameSession?: (session: SessionPayload) => void;
  onForkSession?: (session: SessionPayload) => Promise<void>;
  forking?: boolean;
  onPin: (session: SessionPayload, pinned: boolean) => Promise<void>;
  onDelete: (session: SessionPayload) => Promise<void>;
  onTransientInteractionChange?: (active: boolean) => void;
  visible?: boolean;
  deleteBlockedSessionIds?: readonly string[];
  statuses?: ReadonlyMap<string,import("@lxe/protocol/session-status").SessionRunSummary>;
  waitingStates?: ReadonlyMap<string, SessionWaitingState>;
  statusUnavailable?: boolean;
  statusError?: string;
}) {
  const t = useUiText();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sessionListRef = useRef<HTMLDivElement>(null);
  const trimmedQuery = query.trim();
  const emptyLabel = trimmedQuery ? t.sessions.emptySearch : embedded ? t.workspaces.empty : t.sessions.empty;
  const showTable = sessions.length > 0;
  const menuId = React.useId();
  const { openAtPointer, pointerAnchor } = useRowMenuPointer();
  const panelRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<(RowMenuTarget & { session: SessionPayload }) | null>(null);
  const [confirmation, setConfirmation] = useState<SessionPayload | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [pinFailure, setPinFailure] = useState<{ sessionId: string; message: string } | null>(null);
  const blockedIds = useMemo(() => new Set(deleteBlockedSessionIds), [deleteBlockedSessionIds]);
  const searching = Boolean(trimmedQuery);
  const { pinned: pinnedSessions, recent: recentSessions } = useMemo(() => groupSidebarSessions(sessions, searching), [sessions, searching]);
  const trees = useMemo(() => ({ pinned: sessionTree(pinnedSessions, sessions), recent: sessionTree(recentSessions, sessions) }), [pinnedSessions, recentSessions, sessions]);
  const [collapsedBranches, setCollapsedBranches] = useState<ReadonlySet<string>>(() => new Set());
  const selectedPath = JSON.stringify(sessionBranchPath([...trees.pinned, ...trees.recent], selectedSessionId).slice(0, -1));
  useEffect(() => {
    const ancestors = JSON.parse(selectedPath) as string[];
    setCollapsedBranches(previous => {
      if (!ancestors.some(id => previous.has(id))) return previous;
      const next = new Set(previous);
      for (const id of ancestors) next.delete(id);
      return next;
    });
  }, [selectedSessionId, selectedPath]);
  const transientInteractionActive = Boolean(menu);

  useEffect(() => {
    onTransientInteractionChange?.(transientInteractionActive);
    return () => {
      if (transientInteractionActive) onTransientInteractionChange?.(false);
    };
  }, [onTransientInteractionChange, transientInteractionActive]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen, searchFocusKey]);

  function maybeLoadMore() {
    const list = sessionListRef.current;
    if (embedded || !list || initialLoading || loadingMore || !hasMore || loadMoreError) {
      return;
    }
    const distanceToBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
    if (distanceToBottom <= 80) {
      onLoadMore();
    }
  }

  useEffect(() => {
    maybeLoadMore();
  }, [sessions.length, initialLoading, loadingMore, hasMore, loadMoreError]);

  const closeMenu = useCallback(() => {
    setMenu(null);
    setPinFailure(null);
  }, []);

  useEffect(() => {
    if (visible) return;
    closeMenu();
  }, [closeMenu, visible]);

  // A row that starts waiting drops its ⋮. If that ⋮ held the open menu, close it before the
  // anchorless menu paints, and give focus back to the row if it was inside the menu.
  useLayoutEffect(() => {
    if (!menu || menu.focusTarget.isConnected) return;
    const hadFocus = document.getElementById(menuId)?.contains(document.activeElement);
    closeMenu();
    if (hadFocus) panelRef.current?.querySelector<HTMLElement>(
      `[data-session-id="${CSS.escape(menu.session.session_id)}"] .session-index-open`)?.focus({ preventScroll: true });
  });

  async function pinSelected() {
    if (!menu || actionPending) return;
    setActionPending(true);
    try {
      await onPin(menu.session, menu.session.pinned_at <= 0);
    } catch (cause) {
      setPinFailure({ sessionId: menu.session.session_id, message: cause instanceof Error ? cause.message : String(cause) });
      if (document.activeElement === menu.focusTarget) setMenu(menu);
    } finally {
      setActionPending(false);
    }
  }

  async function deleteConfirmed() {
    if (!confirmation || actionPending) return;
    setActionPending(true);
    setActionError("");
    try {
      await onDelete(confirmation);
      setConfirmation(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setActionPending(false);
    }
  }

  const renderSession = (session: SessionPayload, guides: readonly boolean[] = [], branch?: SessionBranch) => {
    const selected = selectedSessionId === session.session_id;
    const sessionTitle = session.title || t.common.unnamedSession;
    const menuOpen = menu?.session.session_id === session.session_id;
    const summary = statuses?.get(session.session_id);
    const failure = statusError || summary?.error;
    const runState = statusUnavailable || failure || (statuses && !summary) ? "unavailable" : summary?.state ?? "idle";
    // A stopping run drops its pending request, so it hides the label; the dot keeps the run state first.
    const waitingState = runState === "stopping" ? undefined : waitingStates?.get(session.session_id);
    const waitingLabel = waitingState && t.skillTask.states[waitingState];
    const dotState = runState === "unavailable" ? runState : waitingState ?? runState;
    const statusLabel = failure ? `${t.sessionStatus.syncError}: ${failure}`
      : dotState === waitingState && waitingLabel ? waitingLabel : t.sessionStatus[runState];
    const hasBranches = Boolean(branch?.children.length);
    const expanded = !collapsedBranches.has(session.session_id);
    const branchLabel = expanded ? t.sessions.collapseBranches(sessionTitle) : t.sessions.expandBranches(sessionTitle);
    const branchesId = `session-branches-${session.session_id}`;
    function openMenu(target: RowMenuTarget) {
      setPinFailure(null);
      setMenu({ session, ...target });
    }
    return (
      <div className={`session-index-item${selected ? " active" : ""}${menuOpen ? " menu-open" : ""}${hasBranches ? " has-branches" : ""}`}
        key={session.session_id} data-session-id={session.session_id} data-waiting={waitingState}
        style={{ "--session-branch-depth": guides.length } as React.CSSProperties}
        onContextMenu={event => {
          event.preventDefault();
          const rowButton = event.currentTarget.querySelector<HTMLButtonElement>(".session-index-open")!;
          openAtPointer(event, rowButton, openMenu);
        }}
        onClick={event => { if (event.target === event.currentTarget) onOpen(session); }}>
        {guides.length > 0 && <span className="session-branch-guides" aria-hidden="true">
          {guides.map((continues, index) => <span key={index}
            className={`session-branch-guide${continues ? " through" : index === guides.length - 1 ? " elbow" : ""}`} />)}
        </span>}
        <button
          aria-current={selected ? "page" : undefined}
          aria-label={`${sessionTitle} · ${statusLabel}`}
          className="session-index-open"
          title={sessionTitle}
          type="button"
          aria-keyshortcuts="Shift+F10"
          onKeyDown={event => {
            if (!isContextMenuKey(event)) return;
            event.preventDefault();
            openMenu({ anchor: event.currentTarget, focusTarget: event.currentTarget });
          }}
          onClick={() => onOpen(session)}
        >
          <Tooltip content={statusLabel}><span className="session-index-icon" data-session-state={dotState} role="img" aria-label={statusLabel} /></Tooltip>
          <span className="primary-cell" onDoubleClick={event => { if (session.blank) return; event.preventDefault(); onRenameSession?.(session); }}>{sessionTitle}{trimmedQuery ? <small className="session-workspace-result" title={session.workspace.directory}>{session.workspace.directory}</small> : null}</span>
        </button>
        {hasBranches && <Tooltip content={branchLabel}>
          <button type="button" className="session-branch-toggle" aria-expanded={expanded}
            aria-controls={branchesId} aria-label={branchLabel}
            onClick={() => setCollapsedBranches(previous => {
              const next = new Set(previous);
              if (expanded) next.add(session.session_id); else next.delete(session.session_id);
              return next;
            })}>
            {expanded ? <ChevronDown size={ICON.xs} aria-hidden="true" /> : <ChevronRight size={ICON.xs} aria-hidden="true" />}
          </button>
        </Tooltip>}
        {/* The row's right end holds one thing: the waiting label, or ⋮. Right-click and Shift+F10 still open the menu. */}
        {waitingLabel ? <Badge className="session-index-waiting" size="sm" tone="accent" aria-hidden="true">{waitingLabel}</Badge> : <IconButton
          size="sm" icon={MoreVertical}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-controls={menuOpen ? menuId : undefined}
          popoverTarget={menuOpen ? menuId : undefined}
          label={t.sessions.actionsFor(sessionTitle)}
          className="session-index-actions"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (menuOpen) closeMenu();
            else openMenu({ anchor: event.currentTarget, focusTarget: event.currentTarget });
          }} />}
      </div>
    );
  };

  const renderBranch = (branch: SessionBranch, guides: readonly boolean[] = []): React.ReactNode => (
    <React.Fragment key={branch.session.session_id}>
      {renderSession(branch.session, guides, branch)}
      {branch.children.length > 0 && <div className="session-branch-children" id={`session-branches-${branch.session.session_id}`}
        hidden={collapsedBranches.has(branch.session.session_id)}>
        {branch.children.map((child, index) => renderBranch(child, [...guides, index < branch.children.length - 1]))}
      </div>}
    </React.Fragment>
  );

  return (
    <div className="session-index-panel" ref={panelRef}>
      {pointerAnchor}
      {!embedded ? <button className="session-new-button" type="button" onClick={onNew} aria-label={t.sessions.newConversationAria}>
        <Plus size={ICON.md} />
        <span>{t.sessions.newConversation}</span>
      </button> : null}
      {searchOpen ? (
        <div className="search-box">
          <Search size={ICON.md} />
          <input
            ref={searchInputRef}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t.sessions.searchPlaceholder}
            aria-label={t.sessions.searchAria}
          />
          <IconButton
            size="sm" icon={X}
            label={t.sessions.closeSearch}
            className="session-search-close"
            onClick={onSearchClose} />
        </div>
      ) : null}
      {error ? <Notice tone="danger">{t.common.errorPrefix(t.sessions.errorLabel, error)}</Notice> : null}
      {pinFailure && pinFailure.sessionId !== menu?.session.session_id &&
        <InlineError className="session-actions-error">{pinFailure.message}</InlineError>}
      {!showTable && initialLoading && !error ? <LoadingState>{t.sessions.loading}</LoadingState> : null}
      {!showTable && !initialLoading && !error ? (
        embedded && !searchOpen ? <EmptyState layout="inline" className="workspace-empty">{emptyLabel}</EmptyState> : <EmptyState icon={Inbox}>{emptyLabel}</EmptyState>
      ) : null}
      {showTable ? (
        <div
          className={embedded && searchOpen ? "session-index-list sidebar-scroll-area" : "session-index-list"}
          onScroll={() => {
            closeMenu();
            maybeLoadMore();
          }}
          ref={sessionListRef}
        >
          {trimmedQuery ? <div className="session-index-heading">{t.sessions.searchResults(formatNumber(sessions.length))}</div> : null}
          {pinnedSessions.length > 0 ? (
            <div className="session-index-heading">{t.sessions.pinned}</div>
          ) : null}
          {trees.pinned.map(branch => renderBranch(branch))}
          {!embedded && !trimmedQuery && recentSessions.length > 0 ? (
            <div className="session-index-heading">{t.sessions.recent}</div>
          ) : null}
          {trimmedQuery ? recentSessions.map(session => renderSession(session)) : trees.recent.map(branch => renderBranch(branch))}
          {loadingMore ? (
            <span aria-label={t.common.loading} className="sessions-load-more-indicator" role="status">
              <Spinner size="sm" />
            </span>
          ) : null}
          {loadMoreError ? (
            <div className="session-load-more-error">{t.common.errorPrefix(t.sessions.errorLabel, loadMoreError)}</div>
          ) : null}
          {embedded && hasMore ? <Button variant="ghost" className="workspace-load-more" disabled={loadingMore} onClick={onLoadMore}>{t.workspaces.loadMore}</Button> : null}
        </div>
      ) : null}
      {menu ? (
        <SessionActionsMenu
          key={menu.pointerTime}
          id={menuId}
          anchor={menu.anchor}
          focusTarget={menu.focusTarget}
          deletingBlocked={blockedIds.has(menu.session.session_id)}
          error={pinFailure?.sessionId === menu.session.session_id ? pinFailure.message : ""}
          pending={actionPending}
          session={menu.session}
          onClose={closeMenu}
          onDelete={() => {
            if (blockedIds.has(menu.session.session_id)) return;
            setActionError("");
            setConfirmation(menu.session);
          }}
          onPin={() => void pinSelected()}
          onRename={onRenameSession ? () => onRenameSession(menu.session) : undefined}
          onFork={onForkSession ? () => void onForkSession(menu.session) : undefined}
          forkDisabled={forking || !!menu.session.blank || blockedIds.has(menu.session.session_id)
            || ["running", "stopping", "queued"].includes(statuses?.get(menu.session.session_id)?.state ?? "")
            || waitingStates?.has(menu.session.session_id)}
        />
      ) : null}
      {confirmation ? (
        <SessionDeleteDialog
          error={actionError}
          pending={actionPending}
          session={confirmation}
          onCancel={() => {
            if (actionPending) return;
            setConfirmation(null);
            setActionError("");
          }}
          onConfirm={() => void deleteConfirmed()}
        />
      ) : null}
    </div>
  );
});
