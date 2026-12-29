import { projectWorkspaceData, workspaceRemoved } from "../../api/workspace-membership";
import { projectSessionData } from "../../api/session-titles";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DashboardRpcResult, DesktopConversationActivityPayload, DesktopInputAttachmentPayload, SkillPayload, TeamUseRequest } from "@lxe/desktop-protocol";
import type { SessionPayload } from "../../api/payloads";
import { workbenchTaskView, type DashboardSection, type Navigate } from "../../shared/navigation";
import { useChangeCompanion } from "../../shared/companions";
import { useUiText } from "../../shared/i18n";
import { dashboardQueryKeys } from "../../api/query-keys";
import { sessionActions } from "../../api/session-actions";
import { flattenSessionPages, queryError, useSessionStatus, useSessionConversationQuery, useConversationActivityQuery, useSessionsInfiniteQuery, useSessionWorkspacesQuery, useUserQuestionsQuery, useApprovalsQuery } from "../../api/queries";
import { ConversationDisplayController, sendConversationMessage } from "./display-controller";
import { useConversationEntry } from "./use-conversation-entry";
import { UNGROUPED_WORKSPACE, recentWorkspace, useWorkspaceExpanded } from "./workspace-state";
import { acknowledgeConversationSend } from "./presentation";
import { writeQuotes } from "./composer-quotes";
import { appendComposerDraftPrompt, formatSkillInsertion, prepareDraftMove, type DraftInsertion } from "./composer-draft";
import { moveConversationAttachments, forgetConversationAttachments } from "./attachment-draft";
import { forgetComposerEditor } from "./ReferenceComposer";
import { forgetPreviewSession } from "../file-preview/reading-state";
import type { SkillConversationAction } from "../skills/user-view";
import { sessionWaitingStates } from "./session-waiting";

// Event handlers keep their latest closure without invalidating the sidebar on stream ticks.
function useLatestCallback<A extends unknown[], R>(callback: (...args: A) => R) {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  return useCallback((...args: A) => latest.current(...args), []);
}

export function useSessionWorkspace({ activeSection, runtimeReady: dashboardRuntimeReady, defaultDirectory, navigate, onOpenSearch, onError }: {
  activeSection: DashboardSection;
  runtimeReady: boolean;
  defaultDirectory: string;
  navigate: Navigate;
  onOpenSearch: () => void;
  onError: (message: string) => void;
}) {
  const t = useUiText();
  const changeCompanion = useChangeCompanion();
  const queryClient = useQueryClient();
  const [renamingSession, setRenamingSession] = useState<SessionPayload | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedSessionId, updateSelectedSessionId] = useState("");
  const [conversationDisplay] = useState(() => new ConversationDisplayController());
  const setSelectedSessionId = (id: string) => { workspaceSelectionRevision.current++; conversationDisplay.select(id); updateSelectedSessionId(id); };
  const [newConversation, setNewConversation] = useState(true);
  const [blankSession, setBlankSession] = useState<SessionPayload | null>(null);
  useConversationEntry(conversationDisplay, selectedSessionId, activeSection === "sessions");
  const [sessionSearchOpen, setSessionSearchOpen] = useState(false);
  const [sessionSearchFocusKey, setSessionSearchFocusKey] = useState(0);
  const sessionsQuery = useSessionsInfiniteQuery(debouncedQuery, dashboardRuntimeReady);
  const workspacesQuery = useSessionWorkspacesQuery(dashboardRuntimeReady);
  const [expandedWorkspaces, setWorkspaceExpanded] = useWorkspaceExpanded(workspacesQuery.data?.items ?? [], workspacesQuery.isSuccess);
  const workspaceSelectionRevision = useRef(0);
  const deferredNewWorkspace = useRef<string | undefined>(undefined);
  useLayoutEffect(() => { workspaceSelectionRevision.current++; }, [activeSection]);
  const sessionDetailQuery = useSessionConversationQuery(
    selectedSessionId,
    dashboardRuntimeReady && activeSection === "sessions",
    conversationDisplay,
  );
  const conversationActivityQuery = useConversationActivityQuery(
    selectedSessionId,
    dashboardRuntimeReady && activeSection === "sessions",
  );
  const sessions = useMemo(() => flattenSessionPages(sessionsQuery.data?.pages), [sessionsQuery.data?.pages]);
  const questionsQuery = useUserQuestionsQuery(dashboardRuntimeReady, selectedSessionId);
  const pendingQuestions = dashboardRuntimeReady ? questionsQuery.data?.items : undefined;
  const approvalsQuery = useApprovalsQuery(dashboardRuntimeReady, selectedSessionId);
  const pendingApprovals = dashboardRuntimeReady ? approvalsQuery.data?.items : undefined;
  const waitingStates = useMemo(() => sessionWaitingStates(pendingQuestions, pendingApprovals), [pendingQuestions, pendingApprovals]);
  const sessionStatuses=useSessionStatus(sessions.items.map(session=>session.session_id),dashboardRuntimeReady,sessionDetailQuery.display,activeSection==="sessions"&&!newConversation);

  useEffect(() => {
    const debounce = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(debounce);
  }, [query]);

  function loadMoreSessions() {
    if (dashboardRuntimeReady && !sessionsQuery.isFetchingNextPage && sessionsQuery.hasNextPage) {
      void sessionsQuery.fetchNextPage();
    }
  }

  function handleSessionSearchToggle() {
    onOpenSearch();
    setSessionSearchOpen(true);
    setSessionSearchFocusKey((current) => current + 1);
  }

  function openSession(session: SessionPayload) {
    changeCompanion({ type: "enter", id: session.session_id, origin: "resume" });
    setWorkspaceExpanded(session.workspace_id ?? UNGROUPED_WORKSPACE, true);
    navigate("sessions");
    setSelectedSessionId(session.session_id);
    setNewConversation(session.blank === true);
  }

  async function openSessionRun(session: SessionPayload, turnId: string): Promise<void> {
    openSession(session);
    const ticket = conversationDisplay.beginTargetHistory();
    const page = await sessionActions.detail({ session_id: session.session_id, message_turn_id: turnId, message_limit: 10 });
    conversationDisplay.openHistory(page, turnId, ticket);
  }

  function newWorkspaceId(explicit?: string): string | undefined {
    const items = (workspacesQuery.data?.items ?? []).filter(item => !workspaceRemoved(item.workspace_id));
    if (explicit !== undefined) {
      if (workspaceRemoved(explicit)) throw new Error(t.workspaces.notFound);
      return explicit;
    }
    const current = selectedSession?.workspace_id;
    return items.find(item => item.workspace_id === current)?.workspace_id ?? recentWorkspace(items)?.workspace_id;
  }

  async function enterNewConversation(workspaceId?: string, carry = false): Promise<SessionPayload | undefined> {
    const target = workspaceId ?? newWorkspaceId();
    if (!target) throw new Error(t.workspaces.required);
    const revision = ++workspaceSelectionRevision.current;
    const before = conversationDisplay.getSnapshot().viewKey;
    const session = await sessionActions.create(target);
    if (workspaceRemoved(target) || revision !== workspaceSelectionRevision.current || before !== conversationDisplay.getSnapshot().viewKey) return;
    if (carry) {
      const move = prepareDraftMove(before, session.session_id);
      moveConversationAttachments(before, session.session_id);
      move();
    }
    changeCompanion({ type: "enter", id: session.session_id, origin: carry ? "carry" : "create" });
    setBlankSession(session);
    setWorkspaceExpanded(session.workspace_id ?? UNGROUPED_WORKSPACE, true);
    navigate("sessions");
    setSelectedSessionId(session.session_id); setNewConversation(true);
    return session;
  }
  function startNewConversation(workspaceId?: string): void {
    if (!dashboardRuntimeReady || !workspacesQuery.isSuccess) {
      deferredNewWorkspace.current = workspaceId ?? "";
      navigate("sessions");
      setSelectedSessionId(""); setNewConversation(true);
      return;
    }
    let target: string | undefined;
    try { target = newWorkspaceId(workspaceId); } catch (cause) { onError(queryError(cause)); return; }
    if (!target) {
      navigate("sessions"); setSelectedSessionId(""); setNewConversation(true); setBlankSession(null);
      return;
    }
    void enterNewConversation(target).catch(cause => onError(queryError(cause)));
  }
  // The start page and an explicitly deferred draft both need a workspace-backed blank.
  useEffect(() => {
    if (!dashboardRuntimeReady || activeSection !== "sessions" || !newConversation || selectedSessionId || !workspacesQuery.isSuccess) return;
    const workspaceId = deferredNewWorkspace.current;
    deferredNewWorkspace.current = undefined;
    try {
      const target = newWorkspaceId(workspaceId || undefined);
      if (target) void enterNewConversation(target, true).catch(cause => onError(queryError(cause)));
    } catch (cause) { onError(queryError(cause)); }
  }, [dashboardRuntimeReady, activeSection, newConversation, selectedSessionId, workspacesQuery.isSuccess]);

  async function chooseConversationWorkspace(): Promise<void> {
    const revision = ++workspaceSelectionRevision.current;
    const before = conversationDisplay.getSnapshot().viewKey;
    const stillCurrent = () => revision === workspaceSelectionRevision.current && conversationDisplay.getSnapshot().viewKey === before;
    const directory = await window.lxe!.desktop.selectWorkspace();
    if (!directory || !stillCurrent()) return;
    await queryClient.cancelQueries({ queryKey: dashboardQueryKeys.sessions.workspaces });
    const workspace = await sessionActions.registerWorkspace(directory);
    if (workspaceRemoved(workspace.workspace_id)) return;
    queryClient.setQueryData<DashboardRpcResult<"sessions.workspaces">>(
      dashboardQueryKeys.sessions.workspaces,
      current => ({ items: [...(current?.items ?? []).filter(item => item.workspace_id !== workspace.workspace_id), workspace] }),
    );
    if (!stillCurrent()) return;
    await enterNewConversation(workspace.workspace_id, true);
  }

  async function renameWorkspace(workspaceId: string, display_name: string): Promise<void> {
    await queryClient.cancelQueries({ queryKey: dashboardQueryKeys.sessions.workspaces });
    const workspace = await sessionActions.renameWorkspace(workspaceId, display_name);
    if (workspaceRemoved(workspaceId)) return;
    queryClient.setQueryData<DashboardRpcResult<"sessions.workspaces">>(
      dashboardQueryKeys.sessions.workspaces,
      current => ({ items: [...(current?.items ?? []).filter(item => item.workspace_id !== workspaceId), workspace] }),
    );
  }

  async function deleteWorkspace(workspaceId: string): Promise<void> {
    await sessionActions.deleteWorkspace(workspaceId);
    await queryClient.cancelQueries({ queryKey: dashboardQueryKeys.sessions.lists });
    queryClient.setQueriesData({ queryKey: dashboardQueryKeys.sessions.lists }, projectWorkspaceData);
    queryClient.setQueriesData({ queryKey: dashboardQueryKeys.sessions.details }, projectWorkspaceData);
    setBlankSession(current => current ? projectWorkspaceData(current) : current);
    conversationDisplay.updateWorkspaceMembership();
    if (selectedSession?.workspace_id === workspaceId) setWorkspaceExpanded(UNGROUPED_WORKSPACE, true);
    void queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.lists });
  }

  /** Append to the workspace's blank draft without sending. Team installs need a result even if interrupted. */
  async function writeDraft(draft: DraftInsertion, required = false) {
    const prompt = "skill" in draft ? formatSkillInsertion(draft.skill) : draft.text;
    if (prompt === undefined) throw new Error(t.userSkills.renameHint);
    if (!prompt) return;
    const session = await enterNewConversation();
    if (session) appendComposerDraftPrompt(window.sessionStorage, session.session_id, prompt, "skill" in draft);
    else if (required) throw new Error(t.userSkills.useInterrupted);
  }

  async function startDraftConversation(draft: DraftInsertion) {
    try { await writeDraft(draft); } catch (cause) { onError(queryError(cause)); }
  }
  async function startSkillConversation(action: SkillConversationAction, skill?: Pick<SkillPayload, "name">) {
    if (action === "create") return startDraftConversation({ text: t.userSkills.createPrompt });
    if (skill) return startDraftConversation({ skill: skill.name });
  }
  const launchTeamSkill = useLatestCallback(async ({ name, taskId }: TeamUseRequest) => {
    if (taskId === undefined) {
      await writeDraft({ skill: name }, true);
      return;
    }
    // Don't initialize a form from a cached definition that predates the local install.
    queryClient.removeQueries({ queryKey: dashboardQueryKeys.skills.list, exact: true, type: "inactive" });
    navigate("workbench", workbenchTaskView(name, taskId));
  });
  useEffect(() => {
    const desktop = window.lxe?.desktop;
    return desktop?.onTeamSkillUse?.(request => {
      const { requestId } = request;
      void launchTeamSkill(request)
        .then(() => desktop.teamSkillUseResult(requestId), cause => desktop.teamSkillUseResult(requestId, queryError(cause)))
        .catch(cause => console.error("Failed to report a team skill use result", cause));
    });
  }, [launchTeamSkill]);

  async function sendConversation(text: string, attachments: DesktopInputAttachmentPayload[]): Promise<void> {
    if (!selectedSessionId) throw new Error(t.workspaces.required);
    const { result, ticket, selected } = await sendConversationMessage(conversationDisplay, text, attachments,
      input => sessionActions.send(input, t.models));
    queryClient.setQueryData<DesktopConversationActivityPayload>(
      dashboardQueryKeys.sessions.activity(result.session_id),
      current => acknowledgeConversationSend(current, result, ticket.message),
    );
    setBlankSession(current => current?.session_id === result.session_id ? null : current);
    if (selected) { setSelectedSessionId(result.session_id); setNewConversation(false); }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.lists }),
      queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.detailSession(result.session_id) }),
    ]);
  }

  const forkPending = useRef(false);
  const [forking, setForking] = useState(false);
  const forkSession = useLatestCallback(async (sessionId: string, turnId?: string) => {
    if (!sessionId || forkPending.current) return;
    const revision = workspaceSelectionRevision.current;
    forkPending.current = true;
    setForking(true);
    try {
      const child = await sessionActions.fork(sessionId, turnId);
      if (workspaceSelectionRevision.current === revision) openSession(child);
      await queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.lists });
    } catch (cause) { onError(queryError(cause)); }
    finally { forkPending.current = false; setForking(false); }
  });
  const forkConversation = useLatestCallback((turnId?: string) => forkSession(selectedSessionId, turnId));

  async function stopConversation(): Promise<void> {
    if (!selectedSessionId) return;
    await sessionActions.stop(selectedSessionId);
  }

  async function setSessionPinned(session: SessionPayload, pinned: boolean): Promise<void> {
    await sessionActions.pin(session.session_id, pinned);
    await queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.lists });
  }

  async function renameSession(session: SessionPayload, title: string): Promise<void> {
    const accepted = await sessionActions.rename(session.session_id, title);
    conversationDisplay.updateTitle(accepted);
    queryClient.setQueriesData({ queryKey: dashboardQueryKeys.sessions.lists }, projectSessionData);
    queryClient.setQueriesData({ queryKey: dashboardQueryKeys.sessions.detailSession(session.session_id) }, projectSessionData);
    void queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.lists });
  }

  async function deleteSession(session: SessionPayload): Promise<void> {
    await sessionActions.delete(session.session_id);
    changeCompanion({ type: "forget", id: session.session_id });
    forgetPreviewSession(session.session_id); forgetComposerEditor(session.session_id);
    forgetConversationAttachments(session.session_id);
    writeQuotes(session.session_id, []);
    queryClient.removeQueries({ queryKey: dashboardQueryKeys.sessions.detailSession(session.session_id) });
    queryClient.removeQueries({ queryKey: dashboardQueryKeys.sessions.activity(session.session_id) });
    queryClient.removeQueries({ queryKey: dashboardQueryKeys.models.session(session.session_id) });
    if (selectedSessionId === session.session_id) startNewConversation();
    await queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.lists });
  }

  const openConversationFile = useCallback(async (artifactId: string): Promise<void> => {
    if (!selectedSessionId) return;
    const result = await sessionActions.openFile(selectedSessionId, artifactId);
    // The operating system's own message is the only useful thing to show here.
    if (!result.opened) throw new Error(result.error);
  }, [selectedSessionId]);

  const revealConversationFile = useCallback(async (artifactId: string): Promise<void> => {
    if (!selectedSessionId) return;
    const result = await sessionActions.revealFile(selectedSessionId, artifactId);
    // Only the filesystem's own text reaches here; a reveal past that point
    // has nothing to report either way.
    if (!result.revealed) throw new Error(result.error);
  }, [selectedSessionId]);

  const openConversationAttachment = useCallback(async (attachmentId: string): Promise<void> => {
    if (!selectedSessionId) return;
    const result = await sessionActions.openAttachment(selectedSessionId, attachmentId);
    if (!result.opened) throw new Error(result.error);
  }, [selectedSessionId]);

  const sessionDetail = sessionDetailQuery.data ?? null;

  const selectedSession = sessions.items.find((session) => session.session_id === selectedSessionId)
    || (sessionDetail?.session.session_id === selectedSessionId ? sessionDetail.session : null)
    || (blankSession?.session_id === selectedSessionId ? blankSession : null);
  const conversationActivity = selectedSessionId
    ? sessionDetailQuery.display.activity ?? conversationActivityQuery.data ?? null
    : null;

  useEffect(() => {
    if (activeSection !== "sessions" || !dashboardRuntimeReady || newConversation || !selectedSession || selectedSession.blank) return;
    const renameKey = (event: KeyboardEvent) => {
      const primary = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (event.code !== "KeyG" || !primary || !event.altKey || event.shiftKey || event.repeat || event.isComposing
        || document.querySelector("dialog:modal")) return;
      event.preventDefault(); setRenamingSession(selectedSession);
    };
    window.addEventListener("keydown", renameKey);
    return () => window.removeEventListener("keydown", renameKey);
  }, [activeSection, dashboardRuntimeReady, newConversation, selectedSession]);

  const sessionIndexActions = {
    onSearchClose: useLatestCallback(() => { setSessionSearchOpen(false); setQuery(""); }),
    onLoadMore: useLatestCallback(loadMoreSessions),
    onNew: useLatestCallback(startNewConversation),
    onOpen: useLatestCallback(openSession),
    onPin: useLatestCallback(setSessionPinned),
    onForkSession: useLatestCallback((session: SessionPayload) => forkSession(session.session_id)),
    onRenameSession: useLatestCallback((session: SessionPayload) => { if (!session.blank) setRenamingSession(session); }),
    onDelete: useLatestCallback(deleteSession),
  };
  const selectedBusy = Boolean(conversationActivity?.active || conversationActivity?.queued.length);
  const deleteBlockedSessionIds = useMemo(() => selectedBusy ? [selectedSessionId] : [], [selectedBusy, selectedSessionId]);

  return {
    selection: { selectedSessionId, newConversation, selectedSession } as const,
    sidebar: {
      forking,
      renamingSession,
      expanded: expandedWorkspaces,
      display: sessionDetailQuery.display,
      currentBlank: newConversation ? blankSession : null,
      workspaces: workspacesQuery.data?.items ?? [],
      defaultDirectory,
      activeWorkspaceId: selectedSession?.workspace_id ?? null,
      enabled: dashboardRuntimeReady,
      workspaceError: dashboardRuntimeReady ? queryError(workspacesQuery.error) : "",
      workspacesLoading: dashboardRuntimeReady && workspacesQuery.isPending,
      sessions: sessions.items,
      statuses: sessionStatuses.items,
      waitingStates,
      statusUnavailable: !sessionStatuses.ready,
      statusError: sessionStatuses.error,
      query,
      searchOpen: sessionSearchOpen,
      searchFocusKey: sessionSearchFocusKey,
      initialLoading: dashboardRuntimeReady && sessionsQuery.isPending && !sessions.items.length,
      loadingMore: dashboardRuntimeReady && sessionsQuery.isFetchingNextPage,
      error: dashboardRuntimeReady && !sessions.items.length ? queryError(sessionsQuery.error) : "",
      hasMore: dashboardRuntimeReady && Boolean(sessionsQuery.hasNextPage),
      loadMoreError: dashboardRuntimeReady && sessions.items.length && sessionsQuery.isFetchNextPageError ? queryError(sessionsQuery.error) : "",
      selectedSessionId: activeSection === "sessions" ? selectedSessionId : "",
      deleteBlockedSessionIds,
    } as const,
    conversation: {
      forking,
      question: newConversation ? undefined : pendingQuestions?.find(q => q.session_id === selectedSessionId),
      approvals: pendingApprovals?.filter(request => request.session_id === selectedSessionId) ?? [],
      fallbackSession: selectedSession,
      permissionMode: sessionDetailQuery.permissionMode,
      detail: sessionDetail,
      activity: conversationActivity,
      newConversation,
      runtimeReady: dashboardRuntimeReady,
      loading: dashboardRuntimeReady && !newConversation && sessionDetailQuery.isPending && !conversationActivity,
      error: dashboardRuntimeReady && !newConversation && !sessionDetail && !conversationActivity ? queryError(sessionDetailQuery.error) : "",
      hasOlder: Boolean(sessionDetailQuery.hasPreviousPage),
      loadingOlder: sessionDetailQuery.isFetchingPreviousPage,
      loadOlderError: sessionDetail && sessionDetailQuery.isFetchPreviousPageError ? queryError(sessionDetailQuery.error) : "",
      hasNewer: sessionDetailQuery.hasNextPage,
      pendingMessages: sessionDetailQuery.display.pending,
      display: sessionDetailQuery.display,
    } as const,
    queryStatus: [sessionDetailQuery, conversationActivityQuery].map(current => ({
      isFetching: current.isFetching, isPending: current.isPending,
      isRefetchError: current.isRefetchError, error: current.error,
    } as const)),
    actions: {
      openSession, openSessionRun, startNewConversation, renameWorkspace, deleteWorkspace, startSkillConversation, startDraftConversation,
      sendConversation, stopConversation, forkConversation, setSessionPinned, deleteSession, renameSession,
      cancelSessionRename: () => setRenamingSession(null),
      openConversationFile, revealConversationFile, openConversationAttachment,
      openSearch: handleSessionSearchToggle,
      changeSearch: setQuery,
      expandWorkspace: (id: string, expanded: boolean) => setWorkspaceExpanded(id, expanded),
      retryWorkspaces: () => { void workspacesQuery.refetch(); },
      chooseConversationWorkspace,
      switchConversationWorkspace: (id: string) => { void enterNewConversation(id, true).catch(cause => onError(queryError(cause))); },
      questionAnswered: () => { void questionsQuery.refetch(); },
      approvalChanged: () => { void approvalsQuery.refetch(); },
      loadOlder: sessionDetailQuery.fetchPreviousPage,
      loadNewer: sessionDetailQuery.fetchNextPage,
      visibleGroupsChanged: sessionDetailQuery.setVisibleGroups,
      jumpToLatest: sessionDetailQuery.jumpToLatest,
      followingChanged: sessionDetailQuery.setFollowing,
      sessionIndex: sessionIndexActions,
    } as const,
  } as const;
}

export type SessionWorkspace = ReturnType<typeof useSessionWorkspace>;
