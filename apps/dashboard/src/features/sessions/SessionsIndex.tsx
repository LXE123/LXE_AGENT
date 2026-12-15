import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Inbox, Plus, Search, X } from "lucide-react";
import type { SessionPayload } from "../../api/payloads";
import { formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { Button, IconButton } from "../../shared/ui/button";
import { EmptyState, InlineError, LoadingState } from "../../shared/ui/feedback";
import { Notice } from "../../shared/ui/notice";
import { Spinner } from "../../shared/ui/spinner";
import { useRowMenuPointer, type RowMenuTarget } from "./row-menu";
import { SessionActionsMenu, SessionDeleteDialog } from "./SessionActions";
import { SessionBranches, useSessionBranches } from "./SessionBranches";
import { SessionRow, type SessionRowProps } from "./SessionRow";
import { sessionActionState, type SessionRowStatuses } from "./session-row-state";
import "./conversation-theme.css";
import "./session-tree.css";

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
}: SessionRowStatuses & {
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
  const { trees, recentSessions, collapsedBranches, toggleBranch } = useSessionBranches(sessions, searching, selectedSessionId);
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

  const menuActions = menu && sessionActionState({
    pending: actionPending,
    deleteBlocked: blockedIds.has(menu.session.session_id),
    blank: menu.session.blank,
    forking,
    state: statuses?.get(menu.session.session_id)?.state,
    waiting: !!waitingStates?.has(menu.session.session_id),
  });

  const rowProps: SessionRowProps = {
    selectedSessionId, menuSessionId: menu?.session.session_id, menuId, searching,
    status: { statuses, waitingStates, statusUnavailable, statusError },
    onOpen, onRenameSession, closeMenu, openAtPointer,
    onMenu(session, target) {
      setPinFailure(null);
      setMenu({ session, ...target });
    },
  };
  const treeProps = { rowProps, collapsed: collapsedBranches, onToggle: toggleBranch };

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
          {trees.pinned.length > 0 ? (
            <div className="session-index-heading">{t.sessions.pinned}</div>
          ) : null}
          <SessionBranches {...treeProps} branches={trees.pinned} />
          {!embedded && !trimmedQuery && recentSessions.length > 0 ? (
            <div className="session-index-heading">{t.sessions.recent}</div>
          ) : null}
          {searching
            ? recentSessions.map(session => <SessionRow key={session.session_id} {...rowProps} session={session} />)
            : <SessionBranches {...treeProps} branches={trees.recent} />}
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
      {menu && menuActions ? (
        <SessionActionsMenu
          key={menu.pointerTime}
          id={menuId}
          anchor={menu.anchor}
          focusTarget={menu.focusTarget}
          actions={menuActions}
          error={pinFailure?.sessionId === menu.session.session_id ? pinFailure.message : ""}
          session={menu.session}
          onClose={closeMenu}
          onDelete={() => {
            if (!menuActions.canDelete) return;
            setActionError("");
            setConfirmation(menu.session);
          }}
          onPin={() => void pinSelected()}
          onRename={onRenameSession ? () => onRenameSession(menu.session) : undefined}
          onFork={onForkSession ? () => void onForkSession(menu.session) : undefined}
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
