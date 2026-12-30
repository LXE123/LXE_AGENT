import { clearResetStreams } from "../features/sessions/context-display";
import type { ApprovalDecision, DesktopConversationActivityPayload, PermissionMode, SubmitUserQuestionAnswer, UsageCredentialSource, UserSkillPayload } from "@lxe/desktop-protocol";
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { ConversationDisplayController, type ConversationDisplaySnapshot } from "../features/sessions/display-controller";

import { canReadSessionResult, SessionStatusCache } from "../features/sessions/session-status";
import { connectExecLiveOutput } from "../features/sessions/exec-live-output";

import { callDashboard } from "./client";
import { dashboardQueryKeys } from "./query-keys";
import {
  normalizeSessionList,
} from "../features/sessions/model";
import type {
  ApiList,
  CliCommandPayload,
  ModelPayload,
  SessionDetailPayload,
  SessionListPayload,
  SessionPayload,
  SkillContentPayload,
  SkillPayload,
  SkillReferenceContentPayload,
  ToolsetPayload,
} from "./payloads";

export const SESSION_LIST_PAGE_SIZE = 10;
export const SESSION_MESSAGE_PAGE_LIMIT = 10;
export const ACTIVE_DATA_STALE_TIME_MS = 5_000;
export const STATS_REFRESH_INTERVAL_MS = 30_000;
export const CATALOG_STALE_TIME_MS = 5 * 60_000;
export const GATEWAY_LIFETIME_STALE_TIME_MS = Number.POSITIVE_INFINITY;

// Skills are refreshed at use boundaries, never by focus, timers, or retry loops.
export const SKILL_QUERY_OPTIONS = {
  staleTime: 0,
  refetchOnMount: "always",
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchInterval: false,
  retry: false,
} as const;

export function queryError(error: unknown): string {
  return error instanceof Error ? error.message : error ? String(error) : "";
}

export function useUserQuestionsQuery(enabled: boolean, selectedSessionId: string) {
  const query = useQuery({
    queryKey: dashboardQueryKeys.sessions.questions,
    queryFn: async ({ signal }) => {
      const result = await callDashboard({ operation: "sessions.questions", input: {} });
      signal.throwIfAborted();
      return result;
    },
    enabled, retry: false, staleTime: 0,
    refetchOnMount: "always", refetchOnWindowFocus: "always",
    // Events are hints. Recover missed notifications and changes while unfocused.
    refetchInterval: 5_000, refetchIntervalInBackground: true,
  });
  const refetch = query.refetch;
  useEffect(() => { if (enabled) void refetch(); }, [enabled, selectedSessionId, refetch]);
  return query;
}

export function useApprovalsQuery(enabled: boolean, selectedSessionId: string) {
  const query = useQuery({
    queryKey: dashboardQueryKeys.sessions.approvals,
    queryFn: async ({ signal }) => {
      const result = await callDashboard({ operation: "sessions.approvals", input: {} });
      signal.throwIfAborted();
      return result;
    },
    enabled, retry: false, staleTime: 0,
    refetchOnMount: "always", refetchOnWindowFocus: "always",
    // Events are hints. Recover missed notifications and changes while unfocused.
    refetchInterval: 5_000, refetchIntervalInBackground: true,
  });
  const refetch = query.refetch;
  useEffect(() => { if (enabled) void refetch(); }, [enabled, selectedSessionId, refetch]);
  return query;
}

export function useSessionPermissionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (input: { session_id: string; permission_mode: PermissionMode }) =>
      callDashboard({ operation: "sessions.permission.set", input }),
    onSuccess: async result => {
      const queryKey = dashboardQueryKeys.sessions.detail(result.session_id, "latest");
      const target = { queryKey, exact: true };
      // A read started before the write can still return the old mode. Replace
      // that read without discarding any messages it was meant to refresh.
      const reading = queryClient.isFetching(target) > 0;
      if (reading) await queryClient.cancelQueries(target);
      const updated = queryClient.setQueryData<SessionDetailPayload>(queryKey, page =>
        page && { ...page, session: { ...page.session, permission_mode: result.permission_mode } });
      if (reading || !updated) void queryClient.invalidateQueries(target);
    },
  });
}

export function useApprovalActions() {
  const decide = useMutation({ retry: false, mutationFn: (input: ApprovalDecision) =>
    callDashboard({ operation: "sessions.approval.decide", input }) });
  return { decide: decide.mutateAsync };
}

export function useUserQuestionActions() {
  const answer = useMutation({ retry: false, mutationFn: (input: SubmitUserQuestionAnswer) =>
    callDashboard({ operation: "sessions.answer", input }) });
  const stop = useMutation({ retry: false, mutationFn: (input: { session_id: string; turn_id: string }) =>
    callDashboard({ operation: "sessions.stop", input }) });
  return { answer: answer.mutateAsync, stop: stop.mutateAsync };
}

export function useDraftImagePreviewQuery(id: string, variant: "thumbnail" | "expanded", enabled = true) {
  return useQuery({
    queryKey: ["draft-image-preview", id, variant],
    queryFn: async ({ signal }) => {
      if (!window.lxe) throw new Error("Desktop bridge is unavailable");
      const result = await window.lxe.desktop.previewDraftConversationFile(id, variant);
      signal.throwIfAborted();
      return result;
    },
    enabled, retry: false, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false,
  });
}

export function useImageViewPreviewQuery(
  sessionId: string | undefined, viewId: string, variant: "thumbnail" | "expanded", enabled: boolean,
) {
  return useQuery({
    queryKey: ["sessions", "image-view-preview", sessionId, viewId, variant],
    queryFn: async ({ signal }) => {
      const result = await callDashboard({ operation: "sessions.image_view.preview",
        input: { session_id: sessionId!, view_id: viewId, variant } });
      signal.throwIfAborted();
      return result;
    },
    enabled: enabled && !!sessionId, retry: false, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false,
  });
}

export function useAttachmentPreviewQuery(
  sessionId: string | undefined, id: string, variant: "thumbnail" | "expanded", enabled: boolean,
) {
  return useQuery({
    queryKey: dashboardQueryKeys.sessions.attachmentPreview(sessionId ?? "", id, variant),
    queryFn: async ({ signal }) => {
      const result = await callDashboard({ operation: "sessions.attachment.preview",
        input: { session_id: sessionId!, attachment_id: id, variant } });
      signal.throwIfAborted();
      return result;
    },
    enabled: enabled && !!sessionId,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useSessionWorkspacesQuery(enabled = true) {
  return useQuery({
    queryKey: dashboardQueryKeys.sessions.workspaces,
    queryFn: () => callDashboard({ operation: "sessions.workspaces", input: {} }),
    enabled, staleTime: ACTIVE_DATA_STALE_TIME_MS,
  });
}

export function useSessionsInfiniteQuery(query: string, enabled = true, workspace_id?: string | null) {
  const normalizedQuery = query.trim();
  return useInfiniteQuery({
    queryKey: dashboardQueryKeys.sessions.list(normalizedQuery, workspace_id),
    queryFn: async ({ pageParam }) => {
      return normalizeSessionList(
        await callDashboard({
          operation: "sessions.list",
          input: { query: normalizedQuery, limit: SESSION_LIST_PAGE_SIZE, offset: pageParam,
            ...(workspace_id === undefined ? {} : { workspace_id }) },
        }),
        SESSION_LIST_PAGE_SIZE,
      );
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => {
      const nextOffset = (lastPage.offset ?? 0) + lastPage.items.length;
      return nextOffset < lastPage.total ? nextOffset : undefined;
    },
    enabled,
    staleTime: ACTIVE_DATA_STALE_TIME_MS,
  });
}

export function flattenSessionPages(
  pages: SessionListPayload[] | undefined,
): { items: SessionPayload[]; total: number; summary: SessionListPayload["summary"] | undefined } {
  const seen = new Set<string>();
  const items: SessionPayload[] = [];
  for (const page of pages ?? []) {
    for (const session of page.items) {
      if (seen.has(session.session_id)) continue;
      seen.add(session.session_id);
      items.push(session);
    }
  }
  return {
    items,
    total: pages?.[0]?.total ?? 0,
    summary: pages?.[0]?.summary,
  };
}

export function useSessionDetailQuery(sessionId: string, before: string | undefined, enabled = true) {
  const pageKey = before ?? "latest";
  return useQuery({
    queryKey: dashboardQueryKeys.sessions.detail(sessionId, pageKey),
    queryFn: () => callDashboard({
      operation: "sessions.detail",
      input: {
        session_id: sessionId,
        message_limit: SESSION_MESSAGE_PAGE_LIMIT,
        ...(before === undefined ? {} : { message_before: before }),
      },
    }),
    enabled: enabled && Boolean(sessionId),
    staleTime: ACTIVE_DATA_STALE_TIME_MS,
  });
}

export function useSessionConversationQuery(sessionId: string, enabled = true, suppliedController?: ConversationDisplayController) {
  const queryClient = useQueryClient();
  const [ownedController] = useState(() => new ConversationDisplayController());
  const controller = suppliedController ?? ownedController;
  const display = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const requests = useRef(new Map<string, Promise<SessionDetailPayload | undefined>>());
  const [fetching, setFetching] = useState<string | null>(null);
  const [pageError, setPageError] = useState<unknown>(null);
  useLayoutEffect(() => {
    controller.select(sessionId);
    requests.current.clear(); setFetching(null); setPageError(null);
    const cached = queryClient.getQueryData<SessionDetailPayload>(dashboardQueryKeys.sessions.detail(sessionId, "latest"));
    if (cached) controller.receiveHistory(cached, "latest");
    const activityKey = dashboardQueryKeys.sessions.activity(sessionId);
    const receiveActivity = () => {
      const activity = queryClient.getQueryData<DesktopConversationActivityPayload>(activityKey);
      if (activity) controller.receiveActivity(activity);
    };
    receiveActivity();
    // Apply pushed activity before a concurrently resolving history request can confirm it.
    const unsubscribe = queryClient.getQueryCache().subscribe(event => {
      if (event.type === "updated" && event.action.type === "success" && JSON.stringify(event.query.queryKey) === JSON.stringify(activityKey)) receiveActivity();
    });
    return () => {
      unsubscribe();
      void queryClient.cancelQueries({ queryKey: dashboardQueryKeys.sessions.detailSession(sessionId) });
      queryClient.removeQueries({ queryKey: dashboardQueryKeys.sessions.detailSession(sessionId), type: "inactive" });
    };
  }, [controller, sessionId, queryClient]);
  useLayoutEffect(() => {
    const desktop = window.lxe?.desktop;
    if (!enabled || !sessionId || !desktop?.onExecUpdate) return;
    const connection = connectExecLiveOutput(controller, receive => desktop.onExecUpdate(receive),
      () => callDashboard({ operation: "sessions.execTasks", input: { session_id: sessionId } }),
      error => controller.failHistory(error));
    void connection.refresh();
    const refresh = () => { void connection.refresh(); };
    const unsubscribe = desktop.onDashboardInvalidated(event => {
      if (event.domains.includes("sessions") && event.session_ids.length === 0) refresh();
    });
    window.addEventListener("focus", refresh);
    return () => { connection.dispose(); unsubscribe(); window.removeEventListener("focus", refresh); };
  }, [controller, sessionId, enabled]);
  const latestQuery = useQuery({
    queryKey: dashboardQueryKeys.sessions.detail(sessionId, "latest"),
    queryFn: async ({ signal }) => {
      const ticket = controller.beginHistory();
      try {
        const page = await callDashboard({ operation: "sessions.detail", input: { session_id: sessionId, message_limit: SESSION_MESSAGE_PAGE_LIMIT } });
        const accepted = !signal.aborted && controller.completeHistory(ticket, page, "latest");
        if (accepted && page.context_reset_at) {
          queryClient.setQueryData<DesktopConversationActivityPayload>(dashboardQueryKeys.sessions.activity(sessionId),
            current => clearResetStreams(current, page.context_reset_at!));
        }
        // The Query cache shares the bounded tail instead of retaining evicted payloads.
        return accepted ? controller.getSnapshot().latest! : page;
      } catch (error) { if (!signal.aborted && controller.isCurrent(ticket)) controller.failHistory(error); throw error; }
    },
    enabled: enabled && Boolean(sessionId), staleTime: ACTIVE_DATA_STALE_TIME_MS, gcTime: 0,
  });
  const fetchPage = useCallback((direction: "older" | "newer"): Promise<SessionDetailPayload | undefined> => {
    const existing = requests.current.get(direction);
    if (existing) return existing;
    const page = controller.getSnapshot().detail;
    const cursor = direction === "older" ? page?.messages_page.previous_cursor : page?.messages_page.next_cursor;
    if (!enabled || !cursor || page?.session.session_id !== sessionId) return Promise.resolve(undefined);
    const ticket = controller.beginHistory();
    setFetching(direction); setPageError(null);
    const request = callDashboard({ operation: "sessions.detail", input: {
      session_id: sessionId, message_limit: SESSION_MESSAGE_PAGE_LIMIT,
      ...(direction === "older" ? { message_before: cursor } : { message_after: cursor }),
    } }).then(incoming => controller.completeHistory(ticket, incoming, direction) ? controller.getSnapshot().detail : undefined)
      .catch((error: unknown) => { if (controller.isCurrent(ticket)) setPageError(error); throw error; })
      .finally(() => {
        if (requests.current.get(direction) !== request) return;
        requests.current.delete(direction); setFetching(null);
      });
    requests.current.set(direction, request);
    return request;
  }, [enabled, sessionId, controller]);
  // Sending and the jump button change the same controller epoch. Discard in-flight pages,
  // cancel obsolete latest reads and request the new tail; local messages remain visible.
  useEffect(() => {
    if (!display.jump || display.sessionId !== sessionId) return;
    requests.current.clear(); setFetching(null); setPageError(null);
    if (enabled && sessionId) {
      void queryClient.cancelQueries({ queryKey: dashboardQueryKeys.sessions.detailSession(sessionId) })
        .then(() => queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.detail(sessionId, "latest") }));
    }
  }, [display.jump, display.sessionId, sessionId, enabled, queryClient]);
  const data = display.sessionId === sessionId ? display.detail : undefined;
  return {
    controller, display, data,
    // The reading window may be on an older page. Session changes and local
    // permission saves both update the latest page, independent of scrolling.
    permissionMode: latestQuery.data?.session.permission_mode,
    error: pageError ?? latestQuery.error,
    isPending: display.loadState === "loading" && !data,
    isFetching: latestQuery.isFetching || fetching !== null,
    isRefetchError: latestQuery.isRefetchError,
    hasPreviousPage: Boolean(data?.messages_page.has_previous && data.messages_page.previous_cursor),
    hasNextPage: Boolean(data?.messages_page.has_next && data.messages_page.next_cursor),
    isFetchingPreviousPage: fetching === "older", isFetchingNextPage: fetching === "newer",
    isFetchPreviousPageError: pageError !== null,
    fetchPreviousPage: useCallback(() => fetchPage("older"), [fetchPage]),
    fetchNextPage: useCallback(() => fetchPage("newer"), [fetchPage]),
    setVisibleGroups: controller.setVisibleGroups,
    setFollowing: controller.setFollowing,
    jumpToLatest: controller.jumpToLatest,
  };
}

export function useConversationActivityQuery(sessionId: string, enabled = true) {
  const queryClient = useQueryClient();
  const key = dashboardQueryKeys.sessions.activity(sessionId);
  return useQuery({
    queryKey: key,
    queryFn: async () => {
      const before = queryClient.getQueryData<DesktopConversationActivityPayload>(key);
      const response = await callDashboard({ operation: "sessions.activity", input: { session_id: sessionId } });
      const current = queryClient.getQueryData<DesktopConversationActivityPayload>(key);
      // A pushed update during this read is newer than its captured server snapshot.
      return current && current !== before ? current : response;
    },
    enabled: enabled && Boolean(sessionId),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export type ActivityTab = "models" | "skills" | "images";
export type UsageSource = "all" | UsageCredentialSource;

export function useActivityQuery(tab: ActivityTab, days: number, source: UsageSource, enabled: boolean) {
  const refresh = {
    enabled,
    refetchInterval: enabled ? STATS_REFRESH_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
  } as const;
  const summary = useQuery({
    ...refresh,
    queryKey: dashboardQueryKeys.stats.byType("summary", days),
    queryFn: () => callDashboard({ operation: "stats.summary", input: { days } }),
  });
  const key = dashboardQueryKeys.stats.byType(tab, days);
  const input = source === "all" ? { days } : { days, credential_source: source };
  const detail = useQuery({
    ...refresh,
    queryKey: tab === "skills" ? key : [...key, source],
    queryFn: async () => {
      switch (tab) {
        case "models": return { tab, ...await callDashboard({ operation: "stats.models", input }) };
        case "images": return { tab, ...await callDashboard({ operation: "stats.images", input }) };
        case "skills": return { tab, ...await callDashboard({ operation: "stats.skills.list", input: { days } }) };
      }
    },
  });
  return { summary, detail };
}

const FEISHU_PAIRING_POLL_MS = 2_000;

/** Refresh while the panel is open so a disconnect or completed pairing reaches Settings. */
export function useFeishuOwnerQuery(appId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: dashboardQueryKeys.channelHealth.feishuOwner(appId),
    queryFn: () => callDashboard({ operation: "channels.feishu.owner", input: { app_id: appId } }),
    refetchInterval: (query) => !query.state.data?.available || query.state.data.pairing ? FEISHU_PAIRING_POLL_MS : 10_000,
    refetchIntervalInBackground: false,
  });
}

export function useFeishuGroups(appId: string) {
  const queryClient = useQueryClient();
  const queryKey = dashboardQueryKeys.channelHealth.feishuGroups(appId);
  const list = useQuery({
    queryKey, retry: false, refetchOnWindowFocus: false, refetchOnMount: "always",
    queryFn: () => callDashboard({ operation: "channels.feishu.groups", input: { app_id: appId } }),
  });
  const update = useMutation({
    mutationFn: (change: { chat_id: string; enabled: boolean }) =>
      callDashboard({ operation: "channels.feishu.groups.update", input: { app_id: appId, ...change } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
  return { list, update };
}

export function useFeishuOwnerAction(appId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (operation: "channels.feishu.owner.pair" | "channels.feishu.reconnect") =>
      callDashboard({ operation, input: { app_id: appId } }),
    onSuccess: (next) => queryClient.setQueryData(dashboardQueryKeys.channelHealth.feishuOwner(appId), next),
  });
}

export function useModelsQuery(enabled = true) {
  return useQuery({
    queryKey: dashboardQueryKeys.models.list,
    queryFn: () => callDashboard({ operation: "models.list", input: {} }),
    enabled,
    staleTime: CATALOG_STALE_TIME_MS,
  });
}

export function useCurrentModelQuery(enabled = true, sessionId?: string) {
  return useQuery({
    queryKey: sessionId ? dashboardQueryKeys.models.session(sessionId) : dashboardQueryKeys.models.current,
    queryFn: () => callDashboard({ operation: "models.current", input: sessionId ? { session_id: sessionId } : {} }),
    structuralSharing: (previous, next) => {
      const before = previous as ModelPayload | undefined, after = next as ModelPayload;
      return before?.session_id && before.session_id === after.session_id
        && (before.selection_version ?? 0) > (after.selection_version ?? 0) ? before : after;
    },
    enabled,
    staleTime: CATALOG_STALE_TIME_MS,
  });
}

export function useSkillsQuery(enabled = true) {
  return useQuery({
    ...SKILL_QUERY_OPTIONS,
    queryKey: dashboardQueryKeys.skills.list,
    queryFn: () => callDashboard({ operation: "skills.list", input: {} }),
    enabled,
  });
}

export function useCommandsQuery(enabled = true) {
  return useQuery({
    queryKey: dashboardQueryKeys.commands.all,
    queryFn: () => callDashboard({ operation: "commands.list", input: {} }),
    enabled,
    staleTime: GATEWAY_LIFETIME_STALE_TIME_MS,
  });
}

export function useToolsetsQuery(enabled = true) {
  return useQuery({
    queryKey: dashboardQueryKeys.tools.all,
    queryFn: () => callDashboard({ operation: "toolsets.list", input: {} }),
    enabled,
    staleTime: CATALOG_STALE_TIME_MS,
  });
}

export function useMcpServersQuery(enabled = true) {
  return useQuery({
    queryKey: dashboardQueryKeys.mcpServers.all,
    queryFn: async ({ signal }) => {
      const result = await callDashboard({ operation: "mcp.servers.list", input: {} });
      signal.throwIfAborted();
      return result;
    },
    enabled,
    staleTime: ACTIVE_DATA_STALE_TIME_MS,
  });
}

export function useSkillContentQuery(name: string, enabled = true) {
  return useQuery({
    ...SKILL_QUERY_OPTIONS,
    queryKey: dashboardQueryKeys.skills.content(name),
    queryFn: () => callDashboard({ operation: "skills.content", input: { name } }),
    enabled: enabled && Boolean(name),
  });
}

export function useSkillReferenceQuery(name: string, path: string, enabled = true) {
  return useQuery({
    ...SKILL_QUERY_OPTIONS,
    queryKey: dashboardQueryKeys.skills.reference(name, path),
    queryFn: () => callDashboard({ operation: "skills.reference", input: { name, path } }),
    enabled: enabled && Boolean(name) && Boolean(path),
  });
}

export function useSessionStatus(sessionIds:string[],ready:boolean,display:ConversationDisplaySnapshot,visible:boolean){
  const [cache]=useState(()=>new SessionStatusCache());
  const items=useSyncExternalStore(cache.subscribe,cache.getSnapshot,cache.getSnapshot);
  const [error,setError]=useState("");
  const [focused,setFocused]=useState(()=>document.hasFocus()&&document.visibilityState==="visible");
  const [refresh,setRefresh]=useState(0);
  const attempted=useRef(new Set<string>());
  const queryClient=useQueryClient();
  const key=JSON.stringify([...new Set([...sessionIds,display.sessionId].filter(Boolean))]);
  useEffect(()=>{
    const focus=()=>{const active=document.hasFocus()&&document.visibilityState==="visible";setFocused(active);if(active){attempted.current.clear();setRefresh(v=>v+1);}};
    window.addEventListener("focus",focus);window.addEventListener("blur",focus);document.addEventListener("visibilitychange",focus);
    return ()=>{window.removeEventListener("focus",focus);window.removeEventListener("blur",focus);document.removeEventListener("visibilitychange",focus);};
  },[]);
  // Register the stream before the first batch query; no per-token subscriptions.
  useEffect(()=>window.lxe?.desktop.onSessionStatus?.(snapshot=>{
    cache.receive(snapshot);
    for(const item of snapshot.items)if(item.result)void queryClient.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(item.session_id)});
  }),[cache,queryClient]);
  useEffect(()=>{
    if(!ready||!error)return;
    const timer=setTimeout(()=>{attempted.current.clear();setRefresh(v=>v+1);},1000);
    return ()=>clearTimeout(timer);
  },[ready,error,refresh]);
  useEffect(()=>{
    if(!ready)return;
    let cancelled=false;
    const ids=JSON.parse(key) as string[];
    void (async()=>{
      try{
        for(let i=0;i<ids.length;i+=200){
          const snapshot=await callDashboard({operation:"sessions.status.list",input:{session_ids:ids.slice(i,i+200)}});
          if(cancelled)return;cache.receive(snapshot);
          // A snapshot can be the first evidence of a result missed while this
          // window was disconnected; refresh an already-cached transcript too.
          for(const item of snapshot.items)if(item.result)void queryClient.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(item.session_id)});
        }
        setError("");
      }catch(cause){if(!cancelled)setError(cause instanceof Error?cause.message:String(cause));}
    })();
    return ()=>{cancelled=true;};
  },[key,ready,refresh,cache,queryClient]);
  const selected=items.get(display.sessionId);
  useEffect(()=>{
    if(!ready||error||!canReadSessionResult(selected,display,visible,focused))return;
    const result=selected!.result!;
    const ticket=JSON.stringify([selected!.session_id,result.turn_id,result.version]);
    if(attempted.current.has(ticket))return;
    attempted.current.add(ticket);
    void callDashboard({operation:"sessions.status.ack",input:{session_id:selected!.session_id,turn_id:result.turn_id,version:result.version}})
      .then(cache.receive).catch(cause=>setError(cause instanceof Error?cause.message:String(cause)));
  },[selected,display,visible,focused,ready,error,refresh,cache]);
  return {items,error,ready};
}


export function useUserSkillsQuery() {
  return useQuery({ ...SKILL_QUERY_OPTIONS, queryKey: dashboardQueryKeys.skills.userList,
    queryFn: () => callDashboard({ operation: "skills.user.list", input: {} }) });
}

export function useUserSkillContentQuery(id: string, path: string) {
  return useQuery({ ...SKILL_QUERY_OPTIONS, queryKey: dashboardQueryKeys.skills.userContent(id, path),
    queryFn: () => callDashboard({ operation: "skills.user.content", input: { id, path } }) });
}

export function useUserSkillMutation(onDeleted: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (skill: UserSkillPayload) => callDashboard({ operation: "skills.user.delete", input: { id: skill.id, version: skill.version, permanent: true } }),
    onSuccess: onDeleted,
    // Explicit mutation completion refreshes the visible list, including newly unshadowed skills.
    onSettled: () => client.invalidateQueries({ queryKey: dashboardQueryKeys.skills.all }),
  });
}

function sessionSkillOptions(session_id: string) {
  return queryOptions({
    queryKey: ["composer", "skills", session_id],
    queryFn: async ({ signal }) => {
      const result = await callDashboard({ operation: "skills.list", input: { session_id } });
      signal.throwIfAborted(); return result;
    },
    ...SKILL_QUERY_OPTIONS, gcTime: 0,
  });
}

export function useSessionSkillsQuery(sessionId: string) {
  return useQuery(sessionSkillOptions(sessionId));
}


/** Imperative completion reads share Query's cache/single-flight transport; the
 * editor owns the short-lived caret request generation, not the server state. */
export function useComposerDiscovery() {
  const client = useQueryClient();
  const skills = useCallback((sessionId: string) => client.fetchQuery(sessionSkillOptions(sessionId)), [client]);
  const files = useCallback((session_id: string, query: string) => client.fetchQuery({
    queryKey: ["composer", "files", session_id, query],
    queryFn: async ({ signal }) => {
      const result = await callDashboard({ operation: "sessions.files.candidates", input: { session_id, query } });
      signal.throwIfAborted(); return result;
    },
    staleTime: 0, gcTime: 0, retry: false,
  }), [client]);
  return { skills, files };
}
