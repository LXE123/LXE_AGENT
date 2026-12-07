import { projectWorkspaceData } from "../../api/workspace-membership";
import { projectSessionData, projectSessionTitle } from "../../api/session-titles";
import type { DesktopConversationActivityPayload, DesktopConversationSendPayload, DesktopConversationTurnPayload, DesktopInputAttachmentPayload } from "@lxe/desktop-protocol";
import type { BackgroundTaskChangedPayload } from "@lxe/desktop-protocol";
import type { SessionDetailPayload, ConversationItem } from "../../api/payloads";
import { acknowledgeConversationSend, composeConversationRows, projectConversationHistory, type ConversationHistoryProjection, type ConversationRow, type PendingMessage } from "./presentation";
import { appendConversationWindow, boundConversationWindow, refreshLatestPage, mergeLatestConversationWindow, prependConversationWindow, isSettled, pageGroups } from "./model";
import { mergeToolStream } from "./tool-state";

export type WindowConnection = "attached" | "detached";
export interface ConversationDisplaySnapshot {
  draftDirectory?: string;
  sessionId: string;
  viewKey: string;
  detail?: SessionDetailPayload;
  latest?: SessionDetailPayload;
  activity?: DesktopConversationActivityPayload;
  rows: ConversationRow[];
  pending: PendingMessage[];
  connection: WindowConnection;
  following: boolean;
  historyTarget?: { turnId: string; version: number } | undefined;
  loadState: "loading" | "ready" | "error";
  error: string;
  jump: number;
}
export interface SendTicket { pendingId: string; sessionId: string; selection: number; message: PendingMessage; directory?: string }
export interface HistoryTicket { sessionId: string; selection: number; window: number }
const terminal = (turn: DesktopConversationTurnPayload) => ["completed", "error", "cancelled"].includes(turn.state);
const groups = (page?: SessionDetailPayload) => new Set(page ? pageGroups(page) : []);
const EMPTY_HISTORY: Pick<SessionDetailPayload, "items" | "turns"> = { items: [], turns: [] };
const activityTurnIds = (activity?: DesktopConversationActivityPayload) =>
  new Set([activity?.active?.turn_id, activity?.latest?.turn_id, ...activity?.queued.map(turn => turn.turn_id) ?? []]);

/** Selection owns a bounded reading window; pending sends outlive navigation until acknowledged. */
export class ConversationDisplayController {
  private draftDirectories = new Map<string, string>();
  private listeners = new Set<() => void>();
  private pending = new Map<string, PendingMessage>();
  private turns = new Map<string, DesktopConversationTurnPayload>();
  private historyProjection?: ConversationHistoryProjection;
  private execUpdates = new Map<string, { update: BackgroundTaskChangedPayload; received: number }>();
  private visible: string[] = [];
  private selection = 0;
  private revision = 0;
  private window = 0;
  private state: ConversationDisplaySnapshot = {
    sessionId: "", viewKey: "draft:0", rows: [], pending: [], connection: "attached", following: true,
    loadState: "ready", error: "", jump: 0,
  };
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.state;
  getRevision = () => this.revision;
  beginHistory = (): HistoryTicket => ({ sessionId: this.state.sessionId, selection: this.selection, window: this.window });
  isCurrent = (ticket: HistoryTicket): boolean => ticket.sessionId === this.state.sessionId && ticket.selection === this.selection && ticket.window === this.window;
  completeHistory(ticket: HistoryTicket, page: SessionDetailPayload, direction: "latest" | "older" | "newer"): boolean {
    if (!this.isCurrent(ticket)) return false;
    this.receiveHistory(page, direction); return true;
  }

  updateWorkspaceMembership(): void {
    this.state = { ...this.state,
      ...(this.state.detail ? { detail: projectWorkspaceData(this.state.detail) } : {}),
      ...(this.state.latest ? { latest: projectWorkspaceData(this.state.latest) } : {}) };
    this.notify();
  }

  updateTitle(session: import("@lxe/desktop-protocol").SessionPayload): void {
    projectSessionTitle(session);
    if (session.session_id !== this.state.sessionId) return;
    this.state = { ...this.state,
      ...(this.state.detail ? { detail: projectSessionData(this.state.detail) } : {}),
      ...(this.state.latest ? { latest: projectSessionData(this.state.latest) } : {}) };
    this.publish();
  }

  select(sessionId: string, newDraft = false, draftKey?: string, directory?: string): void {
    if (sessionId === this.state.sessionId && !newDraft) return;
    this.selection += 1;
    this.turns.clear(); this.visible = [];
    this.execUpdates.clear();
    this.historyProjection = undefined;
    this.state = { sessionId, viewKey: sessionId || draftKey || `draft:${this.selection}`, rows: [], pending: [], connection: "attached",
      following: true, loadState: sessionId ? "loading" : "ready", error: "", jump: 0 };
    if (!sessionId) {
      const selectedDirectory = directory ?? this.draftDirectories.get(this.state.viewKey);
      if (selectedDirectory !== undefined) {
        this.draftDirectories.set(this.state.viewKey, selectedDirectory);
        this.state.draftDirectory = selectedDirectory;
      }
    }
    this.publish();
  }
  beginTargetHistory(): HistoryTicket {
    this.window++;
    this.state = { ...this.state, following: false };
    this.notify();
    return this.beginHistory();
  }
  openHistory(page: SessionDetailPayload, turnId: string, ticket: HistoryTicket): boolean {
    if (!this.isCurrent(ticket) || page.session.session_id !== this.state.sessionId) return false;
    this.window++; this.historyProjection = undefined; this.visible = [];
    this.state = { ...this.state, detail: undefined, following: false, historyTarget: { turnId, version: this.window } };
    this.receiveHistory(page, "older");
    return true;
  }
  setDraftDirectory(directory: string): void {
    if (this.state.sessionId || this.state.pending.some(item => !item.error)) return;
    this.draftDirectories.set(this.state.viewKey, directory);
    this.state = { ...this.state, draftDirectory: directory };
    this.notify();
  }
  setVisibleGroups = (ids: string[]) => { this.visible = ids; };
  receiveExecUpdate(update: BackgroundTaskChangedPayload): void {
    if (this.mergeExecUpdate(update)) this.publish();
  }
  receiveExecSnapshot(items: BackgroundTaskChangedPayload[], requestRevision: number): void {
    const present = new Set(items.map(item => this.execKey(item)));
    for (const [key, cached] of this.execUpdates) {
      if (!present.has(key) && cached.received <= requestRevision) this.execUpdates.delete(key);
    }
    for (const item of items) this.mergeExecUpdate(item);
    this.publish();
  }
  private execKey(update: BackgroundTaskChangedPayload): string {
    const task = update.task;
    return JSON.stringify([task.session_id, task.origin_turn_id, update.tool_call_id, task.exec_id]);
  }
  private mergeExecUpdate(update: BackgroundTaskChangedPayload): boolean {
    if (update.task.session_id !== this.state.sessionId) return false;
    const key = this.execKey(update);
    const previous = this.execUpdates.get(key)?.update;
    if (previous && (previous.task.revision >= update.task.revision
      || previous.task.status !== "running" && update.task.status === "running")) return false;
    this.execUpdates.set(key, { update, received: ++this.revision });
    // The runtime retains at most 64 records per session. Keep the renderer bounded too.
    while (this.execUpdates.size > 64) this.execUpdates.delete(this.execUpdates.keys().next().value!);
    return true;
  }
  setFollowing = (following: boolean) => {
    if (this.state.following === following) return;
    this.state = { ...this.state, following }; this.notify();
  };
  loading(): void {
    if (this.state.detail || this.state.loadState === "loading") return;
    this.state = { ...this.state, loadState: "loading", error: "" }; this.notify();
  }
  failHistory(error: unknown): void {
    this.state = { ...this.state, loadState: this.state.detail ? "ready" : "error", error: error instanceof Error ? error.message : String(error) };
    this.notify();
  }
  receiveHistory(page: SessionDetailPayload, direction: "latest" | "older" | "newer"): void {
    page = projectWorkspaceData(projectSessionData(page));
    if (page.session.session_id !== this.state.sessionId) return;
    // Keep the bounded newest page separately only when reading an older, disconnected window.
    const latest = direction === "latest" ? refreshLatestPage(this.state.latest, page) : this.state.latest;
    const previous = this.state.detail;
    if (direction === "latest" && this.state.following && previous && groups(previous).size && groups(page).size
      && ![...groups(page)].some(id => groups(previous).has(id))) {
      // This replaces the continuous window. Older page reads belong to its predecessor.
      this.window += 1;
    }
    let detail = !previous ? page : direction === "latest"
      ? mergeLatestConversationWindow(previous, page, this.state.following)
      : direction === "older" ? prependConversationWindow(previous, page) : appendConversationWindow(previous, page);
    detail = boundConversationWindow(detail, this.visible, direction === "older" ? "older" : "newer", undefined, latest);
    const tail = latest?.messages_page.newest_cursor;
    const attached = tail ? groups(detail).has(tail) : !detail.messages_page.has_next;
    const connection = attached ? "attached" : "detached";
    this.state = { ...this.state, detail, latest, connection, loadState: "ready", error: "" };
    this.confirmPending(page.items);
    for (const meta of [...latest?.turns ?? [], ...detail.turns]) {
      const turn = this.turns.get(meta.turn_id);
      if (turn && isSettled(meta.status)) this.turns.set(meta.turn_id, { ...turn, state: meta.status! });
    }
    if (this.state.activity) {
      const activity = this.state.activity;
      const active = activity.active ? this.turns.get(activity.active.turn_id) ?? activity.active : null;
      this.state = { ...this.state, activity: { ...activity, active: active && !terminal(active) ? active : null,
        latest: active && terminal(active) ? active : activity.latest,
        queued: activity.queued.filter(turn => !terminal(this.turns.get(turn.turn_id) ?? turn)) } };
    }
    this.pruneUnreferencedTurns();
    this.confirmPersistedTurns();
    this.publish();
  }
  receiveActivity(activity: DesktopConversationActivityPayload): void {
    if (activity.session_id !== this.state.sessionId) return;
    const previousIds = activityTurnIds(this.state.activity);
    let lifecycleChanged = false;
    const history = this.getHistoryProjection();
    for (const value of [activity.active, activity.latest, ...activity.queued]) {
      if (!value) continue;
      const previous = this.turns.get(value.turn_id);
      if (value.state === "cancelled") {
        for (const [id, item] of this.pending) {
          if (item.steering && item.turnId === value.turn_id) this.pending.delete(id);
        }
      }
      const latestStatus = this.state.latest?.turns.find(meta => meta.turn_id === value.turn_id)?.status;
      const savedStatus = isSettled(latestStatus) ? latestStatus : history.turns.get(value.turn_id)?.status;
      // Confirmed payloads may already have been released. A delayed running push
      // must not revive that turn or replace the persisted final text with a draft.
      const stale = !terminal(value) && (isSettled(savedStatus) || (previous && terminal(previous)));
      const state = isSettled(savedStatus) ? savedStatus! : stale ? previous!.state : value.state;
      const stream = stale ? previous?.stream : mergeToolStream(previous?.stream, value.stream);
      const turn = { ...value, state, stream };
      if (!previous || previous.state !== turn.state) lifecycleChanged = true;
      this.turns.set(turn.turn_id, turn);
    }
    const resolve = (turn: DesktopConversationTurnPayload | null) => turn ? this.turns.get(turn.turn_id)! : null;
    const active = resolve(activity.active);
    const latest = resolve(activity.latest) ?? (active && terminal(active) ? active : null);
    this.state = { ...this.state, activity: { ...activity, active: active && !terminal(active) ? active : null, latest,
      queued: activity.queued.map(turn => resolve(turn)!).filter(turn => !terminal(turn)) } };
    const currentIds = activityTurnIds(this.state.activity);
    if (lifecycleChanged || previousIds.size !== currentIds.size || [...currentIds].some(id => !previousIds.has(id))) this.pruneUnreferencedTurns();
    this.confirmPersistedTurns();
    this.publish();
  }
  jumpToLatest = (): void => {
    this.visible = [];
    this.window += 1;
    this.state = { ...this.state, detail: this.state.latest, connection: "attached", following: true, historyTarget: undefined,
      loadState: this.state.latest || !this.state.sessionId ? "ready" : "loading", error: "", jump: this.state.jump + 1 };
    this.pruneUnreferencedTurns();
    this.publish();
  };
  beginSend(message: string, attachments: DesktopInputAttachmentPayload[]): SendTicket {
    this.jumpToLatest();
    const pendingId = crypto.randomUUID();
    this.pending.set(pendingId, { pendingId, sessionId: this.state.sessionId, text: message, attachments, createdAt: Date.now(), draftKey: this.state.viewKey });
    this.publish();
    return { pendingId, sessionId: this.state.sessionId, selection: this.selection, message: this.pending.get(pendingId)!,
      ...(!this.state.sessionId && this.state.draftDirectory !== undefined ? { directory: this.state.draftDirectory } : {}) };
  }
  acceptSend(ticket: SendTicket, result: DesktopConversationSendPayload): boolean {
    const item = this.pending.get(ticket.pendingId) ?? ticket.message;
    const accepted = { ...item, sessionId: result.session_id, turnId: result.turn_id, messageId: result.message_id, steering: result.state === "steered" };
    if (accepted.steering && this.turns.get(result.turn_id)?.state === "cancelled") this.pending.delete(ticket.pendingId);
    else this.pending.set(ticket.pendingId, accepted);
    const selected = ticket.selection === this.selection && ticket.sessionId === this.state.sessionId;
    if (selected && !ticket.sessionId) this.state = { ...this.state, sessionId: result.session_id, loadState: "loading" };
    if (result.session_id === this.state.sessionId) {
      const completedInHistory = this.state.detail?.turns.some(turn => turn.turn_id === result.turn_id && isSettled(turn.status));
      if (!completedInHistory) this.receiveActivity(acknowledgeConversationSend(this.state.activity, result, accepted));
      if (this.state.detail) this.confirmPending(this.state.detail.items);
    }
    this.pruneUnreferencedTurns();
    this.publish();
    return selected;
  }
  failSend(ticket: SendTicket, error: unknown): void {
    const item = this.pending.get(ticket.pendingId);
    if (item) this.pending.set(ticket.pendingId, { ...item, error: error instanceof Error ? error.message : String(error) });
    this.publish();
  }
  private confirmPending(items: ConversationItem[]): void {
    for (const [id, item] of this.pending) {
      if (item.sessionId !== this.state.sessionId) continue;
      const persisted = items.find(item => item.kind === "user" && item.client_message_id === id);
      if (persisted?.kind !== "user") continue;
      const attachments = new Set(persisted.attachments?.map(attachment => attachment.attachment_id) ?? []);
      if (item.attachments.every(attachment => attachments.has(attachment.attachment_id))) this.pending.delete(id);
    }
  }
  private getHistoryProjection(): ConversationHistoryProjection {
    const detail = this.state.detail ?? EMPTY_HISTORY;
    if (!this.historyProjection || this.historyProjection.source.items !== detail.items || this.historyProjection.source.turns !== detail.turns) {
      this.historyProjection = projectConversationHistory(detail);
    }
    return this.historyProjection;
  }
  private pruneUnreferencedTurns(): void {
    const shownTurns = this.getHistoryProjection().turns;
    const current = activityTurnIds(this.state.activity);
    const pendingTurns = new Set([...this.pending.values()].map(item => item.turnId));
    for (const [id, turn] of this.turns) {
      if (terminal(turn) && !shownTurns.has(id) && !current.has(id) && !pendingTurns.has(id)) this.turns.delete(id);
    }
  }
  private confirmPersistedTurns(): void {
    const history = this.getHistoryProjection();
    for (const [id, turn] of this.turns) {
      const meta = history.turns.get(id);
      if (!meta || !isSettled(meta.status)) continue;
      const stream = turn.stream;
      const userId = turn.client_message_id || turn.message_id;
      const savedUser = (history.users.get(userId) ?? history.byId.get(`user:${userId}`))?.item;
      if (turn.attachments?.some(file => savedUser?.kind !== "user" ||
        !savedUser.attachments?.some(saved => saved.attachment_id === file.attachment_id))) continue;
      const caughtUp = (meta.persisted_revision ?? meta.revision) >= (stream?.revision ?? 0);
      const confirmed = stream?.items.every(item => {
        const saved = history.byId.get(item.id)?.item;
        if (saved?.kind !== item.kind || saved.revision < item.revision) return false;
        if (saved.kind === "tool" && item.kind === "tool") return saved.tool.status !== "running" && saved.tool.status === item.tool.status;
        return !("status" in saved) || saved.status !== "streaming";
      });
      if (!caughtUp && !confirmed) continue;
      // Failed attempts can leave live-only reasoning. Background completions have an independent clock.
      if (stream?.items.some(item => {
        const saved = history.byId.get(item.id)?.item;
        if (saved && saved.revision < item.revision) return true;
        if (!saved && (item.kind === "thinking" || item.kind === "text" && item.status === "error")) return true;
        return item.kind === "tool" && item.tool.status !== "running" &&
          (saved?.kind !== "tool" || saved.tool.status === "running" ||
            !!item.tool.input_block && !saved.tool.input_block || !!item.tool.result_block && !saved.tool.result_block ||
            !!item.tool.error_block && !saved.tool.error_block || !!item.tool.image_view && !saved.tool.image_view);
      })) continue;
      this.turns.delete(id);
      const activity = this.state.activity;
      if (activity?.latest?.turn_id === id && activity.latest.stream) {
        this.state = { ...this.state, activity: { ...activity, latest: { ...activity.latest, stream: undefined } } };
      }
    }
  }
  private publish(): void {
    const pending = [...this.pending.values()].filter(item => item.sessionId === this.state.sessionId && (item.sessionId || item.draftKey === this.state.viewKey));
    const turns = this.state.connection === "attached" ? [...this.turns.values()] : [];
    let rows = composeConversationRows(this.getHistoryProjection(), turns, this.state.connection === "attached" ? pending : []);
    if (this.execUpdates.size) {
      const byCall = new Map([...this.execUpdates.values()].map(({ update }) =>
        [JSON.stringify([update.task.origin_turn_id, update.tool_call_id]), update.step]));
      rows = rows.map(row => {
        const item = row.item;
        if (item?.kind !== "tool" || item.tool.name !== "exec") return row;
        const step = byCall.get(JSON.stringify([row.turnId, item.call_id]));
        if (!step || step.status === "running" && item.tool.status !== "running") return row;
        return { ...row, item: { ...item, tool: { ...step, input_block: item.tool.input_block ?? step.input_block } } };
      });
    }
    this.state = { ...this.state, pending, rows };
    this.notify();
  }
  private notify(): void { this.listeners.forEach(listener => listener()); }
}

/** Shared by the production send handler and browser fixtures. */
export async function sendConversationMessage(controller: ConversationDisplayController, text: string, attachments: DesktopInputAttachmentPayload[],
  send: (input: { session_id?: string; directory?: string; text: string; client_message_id: string; attachment_ids?: string[]; steer_turn_id?: string }) => Promise<DesktopConversationSendPayload>) {
  const active = controller.getSnapshot().activity?.active;
  const ticket = controller.beginSend(text, attachments);
  try {
    const result = await send({ ...(ticket.sessionId ? { session_id: ticket.sessionId } : {}),
      ...(ticket.sessionId && active?.state === "running" ? { steer_turn_id: active.turn_id } : {}),
      ...(ticket.directory === undefined ? {} : { directory: ticket.directory }), text, client_message_id: ticket.pendingId,
      ...(attachments.length ? { attachment_ids: attachments.map(attachment => attachment.attachment_id) } : {}) });
    return { result, ticket, selected: controller.acceptSend(ticket, result) };
  } catch (error) { controller.failSend(ticket, error); throw error; }
}
