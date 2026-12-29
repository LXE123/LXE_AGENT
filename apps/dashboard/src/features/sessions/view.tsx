import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PendingApproval, PendingUserQuestion } from "@lxe/desktop-protocol";
import type {
  DesktopConversationActivityPayload,
  DesktopConversationTurnPayload,
  DesktopInputAttachmentPayload,
  ModelPayload,
  SessionDetailPayload,
  SessionPayload,
} from "../../api/payloads";
import { projectSessionTitle } from "../../api/session-titles";
import { AppCaption } from "../../shared/app-frame";
import { useUiText } from "../../shared/i18n";
import type { WorkspaceFileLink } from "../../shared/markdown";
import { Greeting } from "../../shared/ui/brand-mark";
import { EmptyState, InlineError, LoadingState } from "../../shared/ui/feedback";
import { OpenMarkdownFileContext } from "../../shared/ui/markdown";
import { Notice } from "../../shared/ui/notice";
import { PreviewHeaderActions, usePreviewSidebar } from "../file-preview/Sidebar";
import { SessionsIndex } from "./SessionsIndex";
import { ConversationComposer } from "./composer/ConversationComposer";
import { composerMode } from "./composer/composer-state";
import { UnifiedConversationRow } from "./ConversationRows";
import { ConversationTitleMenu } from "./ConversationTitleMenu";
import { SelectionQuote } from "./SelectionQuote";
import type { ComposerQuoteAction } from "./composer-quotes";
import type { ConversationDisplaySnapshot } from "./display-controller";
import { conversationRows, type PendingMessage } from "./presentation";
import { useConversationLinkMenu } from "./use-conversation-link-menu";
import { CompanionLanding, useCompanionFlight } from "./companion-flight";
import { ConversationWindow } from "./virtual-window";

export { ConversationComposer, SessionsIndex, UnifiedConversationRow };
export { ComposerModelPicker as ConversationModelPicker } from "./composer/ComposerModelPicker";

/** How close to the bottom still counts as "following the reply". */

export type PendingConversationMessage = PendingMessage;

export function SessionDetailView({
  onFork, forking,
  workspaceControl,
  question, onQuestionAnswered, approvals = [], onApprovalChanged,
  fallbackSession,
  permissionMode,
  detail,
  activity,
  currentModel,
  models,
  modelLoading,
  modelSaving,
  thinkingSaving,
  newConversation,
  runtimeReady,
  runtimeUnavailableMessage,
  modelSetup,
  loading,
  error,
  hasOlder,
  loadingOlder,
  loadOlderError,
  onLoadOlder,
  hasNewer = false, onLoadNewer = async () => undefined, onJumpToLatest = () => {}, onVisibleGroups = () => {},
  onModelChange,
  onThinkingLevelChange,
  onSend,
  onStop,
  onOpenFile,
  onRevealFile,
  onOpenAttachment,
  pendingMessages, display, onFollowingChange,
}: {
  onFork?: (turnId?: string) => void;
  forking?: boolean;
  workspaceControl?: React.ReactNode;
  approvals?: PendingApproval[];
  onApprovalChanged?: () => void;
  question?: PendingUserQuestion;
  onQuestionAnswered?: () => void;
  fallbackSession: SessionPayload | null;
  permissionMode?: SessionPayload["permission_mode"];
  detail: SessionDetailPayload | null;
  activity: DesktopConversationActivityPayload | null;
  currentModel: ModelPayload | null;
  models: ModelPayload[];
  modelLoading: boolean;
  modelSaving: boolean;
  thinkingSaving: boolean;
  newConversation: boolean;
  runtimeReady: boolean;
  runtimeUnavailableMessage: string;
  modelSetup?: React.ComponentProps<typeof ConversationComposer>["modelSetup"];
  loading: boolean;
  error: string;
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlderError: string;
  onLoadOlder: () => Promise<SessionDetailPayload | undefined>;
  hasNewer?: boolean;
  onLoadNewer?: () => Promise<SessionDetailPayload | undefined>;
  onJumpToLatest?: () => void;
  onVisibleGroups?: (groups: string[]) => void;
  onModelChange: (provider: string, model: string, credentialSource: "local" | "cloud") => void;
  onThinkingLevelChange: (level: string) => void;
  onSend: (text: string, attachments: DesktopInputAttachmentPayload[]) => Promise<void>;
  onStop: () => Promise<void>;
  onOpenFile: (artifactId: string) => Promise<void>;
  onRevealFile: (artifactId: string) => Promise<void>;
  onOpenAttachment: (attachmentId: string) => Promise<void>;
  pendingMessages: PendingConversationMessage[];
  display?: ConversationDisplaySnapshot;
  onFollowingChange?: (following: boolean) => void;
}) {
  const t = useUiText();
  const rawSession = detail?.session || fallbackSession;
  const session = rawSession ? projectSessionTitle(rawSession) : rawSession;
  const sessionKey = display?.viewKey ?? session?.session_id ?? "new";
  const messageSessionId = display?.sessionId || session?.session_id;
  const panel = usePreviewSidebar();
  const openPreview = panel?.session === messageSessionId ? panel?.open : undefined;
  const directory = session?.session_id === messageSessionId ? session?.workspace.directory : undefined;
  const openMarkdownFile = useMemo(() => {
    if (!messageSessionId || !openPreview) return null;
    return { directory, sessionId: messageSessionId, open({ kind, path, line, endLine }: WorkspaceFileLink) {
      void openPreview({ session_id: messageSessionId, kind, path }, undefined, "dialog", line, endLine);
    } };
  }, [messageSessionId, openPreview, directory]);
  const rows = display?.rows ?? conversationRows(detail ?? { items: [], turns: [] },
    [activity?.latest, activity?.active, ...(activity?.queued ?? [])].filter((turn): turn is DesktopConversationTurnPayload => Boolean(turn)), pendingMessages);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { depart, land } = useCompanionFlight(sessionKey, bodyRef);
  const sendFirst = useCallback((text: string, attachments: DesktopInputAttachmentPayload[]) => {
    depart();
    return onSend(text, attachments);
  }, [depart, onSend]);
  const quoteRef = useRef<ComposerQuoteAction>(null);
  const linkMenu = useConversationLinkMenu({
    quote: quoteRef,
    rows, sessionId: messageSessionId, directory, openFile: openMarkdownFile?.open,
    openBrowser: panel?.session === messageSessionId ? panel?.openBrowser : undefined,
    fork: runtimeReady && !forking ? onFork : undefined, activeTurn: activity?.active?.turn_id,
  });
  const [expandedRows, setExpandedRows] = useState<Map<string, boolean>>(() => new Map());
  useEffect(() => { setExpandedRows(new Map()); }, [sessionKey]);
  const toggleRow = useCallback((id: string) => setExpandedRows((current) => new Map(current).set(id, !current.get(id))), []);
  const showStart = newConversation && rows.length === 0 && !error && !display?.error;
  const title = newConversation ? t.conversation.newTitle : session?.title || t.sessions.title;
  return (
    <div className="session-detail conversation-view">
      <AppCaption kind="title"><header className="conversation-header">
        {/* Keep title and actions in the two grid columns; a third sibling
            would create another row in the native title bar. */}
        <div className="conversation-header-copy">
          <h2 title={title}>{title}</h2>
          {!newConversation && session && <ConversationTitleMenu key={session.session_id}
            title={title} directory={session.workspace.directory}
            forkDisabled={!runtimeReady || !!forking || !detail?.has_forkable_turn
              || !!activity?.active || !!activity?.queued.length || pendingMessages.some(item => !item.error)}
            onFork={onFork} />}
        </div>
        <div className="conversation-header-actions">
          {newConversation && !showStart && workspaceControl}
          <PreviewHeaderActions />
        </div>
      </header></AppCaption>
      <div className="conversation-body" ref={bodyRef} onContextMenu={linkMenu.show}>
        {linkMenu.error && <InlineError className="conversation-compose-error">{linkMenu.error}</InlineError>}
        {!showStart && <CompanionLanding.Provider value={land}><OpenMarkdownFileContext.Provider value={openMarkdownFile}>
          <ConversationWindow key={sessionKey} sessionId={messageSessionId} rows={rows} hasOlder={hasOlder} hasNewer={hasNewer}
            connection={display?.connection} jumpVersion={display?.jump} onFollowingChange={onFollowingChange}
            followingIntent={display?.following} historyTarget={display?.historyTarget}
            loadOlder={onLoadOlder} loadNewer={onLoadNewer} jumpToLatest={onJumpToLatest} onVisibleGroups={onVisibleGroups}
            pageError={loadOlderError || display?.error || error} retryLatest={!loadOlderError}
            empty={loading || display?.loadState === "loading" ? <LoadingState>{t.sessionDetail.loading}</LoadingState>
              : error || display?.error ? <Notice tone="danger" role="none">{t.common.errorPrefix(t.sessionDetail.errorLabel, display?.error || error)}</Notice>
              : <EmptyState role="status">{t.sessionDetail.empty}</EmptyState>}
            renderRow={(row) => <UnifiedConversationRow row={row} expanded={expandedRows.get(row.id) ?? false} onToggle={toggleRow}
              onFork={onFork} forkDisabled={!!forking || !runtimeReady || row.turnId === activity?.active?.turn_id}
              onOpenFile={onOpenFile} onRevealFile={onRevealFile} onOpenAttachment={onOpenAttachment} attachmentSessionId={messageSessionId} />} />
        </OpenMarkdownFileContext.Provider></CompanionLanding.Provider>}
        {messageSessionId && composerMode({ runtimeReady, hasQuestion: !!question, hasApproval: approvals.length > 0 }) === "compose" &&
          <SelectionQuote key={sessionKey} root={bodyRef} quoteRef={quoteRef} />}
        <div className={showStart ? "conversation-composer-dock conversation-start" : "conversation-composer-dock"}>
          {showStart && <div className="conversation-companion"><Greeting /></div>}
          {showStart && <h1>{t.welcome.greetingAnonymous}</h1>}
          {showStart && workspaceControl}
          <ConversationComposer
            quoteRef={quoteRef}
            permissionSessionId={session?.session_id ?? ""}
            permissionMode={permissionMode ?? session?.permission_mode ?? "workspace-write"}
            approvals={approvals} onApprovalChanged={onApprovalChanged}
            question={question}
            onQuestionAnswered={onQuestionAnswered}
            contextDetail={detail}
            activity={activity}
            conversationKey={sessionKey}
            currentModel={currentModel}
            modelSetup={modelSetup}
            modelLoading={modelLoading}
            models={models}
            modelSaving={modelSaving}
            thinkingSaving={thinkingSaving}
            onModelChange={onModelChange}
            onThinkingLevelChange={onThinkingLevelChange}
            runtimeReady={runtimeReady}
            runtimeUnavailableMessage={runtimeUnavailableMessage}
            onSend={showStart ? sendFirst : onSend}
            onStop={onStop}
          />
        </div>
      </div>
    </div>
  );
}
