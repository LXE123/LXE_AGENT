import type { ComponentProps } from "react";
import { Button } from "../../shared/ui/button";
import { FilePreviewLayout } from "../file-preview/Sidebar";
import { useUiText } from "../../shared/i18n";
import { SessionDetailView } from "./view";
import { WorkspaceControl } from "./workspaces";
import type { SessionWorkspace } from "./use-session-workspace";

type Props = Readonly<{
  selection: SessionWorkspace["selection"];
  conversation: SessionWorkspace["conversation"];
  workspace: Pick<SessionWorkspace["sidebar"], "defaultDirectory" | "workspaces">;
  actions: Pick<SessionWorkspace["actions"],
    "switchConversationWorkspace" | "chooseConversationWorkspace" | "questionAnswered" | "approvalChanged" |
    "loadOlder" | "loadNewer" | "visibleGroupsChanged" | "jumpToLatest" | "followingChanged" |
    "forkConversation" | "sendConversation" | "stopConversation" | "openConversationFile" | "revealConversationFile" | "openConversationAttachment">;
  model: Readonly<Pick<ComponentProps<typeof SessionDetailView>,
    "currentModel" | "models" | "modelLoading" | "modelSaving" | "thinkingSaving" | "onModelChange" | "onThinkingLevelChange">>;
  modelConfigured: boolean;
  onOpenDesktopSettings?: (section: "account" | "base") => void;
}>;

export function ConversationPage({ selection, conversation, workspace, actions, model, modelConfigured, onOpenDesktopSettings }: Props) {
  const t = useUiText();
  const { selectedSessionId, newConversation, selectedSession } = selection;
  const dashboardRuntimeReady = conversation.runtimeReady;
  return (
    <section className="sessions-conversation-shell">
      <FilePreviewLayout sessionId={selectedSessionId ?? ""}>
        <SessionDetailView
          workspaceControl={<WorkspaceControl
            directory={selectedSession?.workspace.directory ?? ""}
            workspaceId={selectedSession?.workspace_id ?? null}
            defaultDirectory={workspace.defaultDirectory}
            workspaces={workspace.workspaces}
            editable={newConversation}
            disabled={!dashboardRuntimeReady || conversation.pendingMessages.some(item => !item.error)}
            onChange={actions.switchConversationWorkspace}
            onChoose={actions.chooseConversationWorkspace}
          />}
          {...conversation}
          onQuestionAnswered={actions.questionAnswered}
          onApprovalChanged={actions.approvalChanged}
          {...model}
          newConversation={newConversation}
          runtimeReady={dashboardRuntimeReady}
          runtimeUnavailableMessage={modelConfigured
            ? t.conversation.unavailable
            : t.conversation.modelUnavailable}
          modelSetupActions={!modelConfigured && onOpenDesktopSettings && (
            <div className="conversation-model-setup">
              <Button size="sm" onClick={() => onOpenDesktopSettings("account")}>{t.desktop.sectionTitles.account}</Button>
              <Button size="sm" onClick={() => onOpenDesktopSettings("base")}>{t.desktop.sectionTitles.base}</Button>
            </div>
          )}
          onLoadOlder={actions.loadOlder}
          onLoadNewer={actions.loadNewer}
          onVisibleGroups={actions.visibleGroupsChanged}
          onJumpToLatest={actions.jumpToLatest}
          onSend={actions.sendConversation}
          onStop={actions.stopConversation}
          onFork={actions.forkConversation}
          onOpenFile={actions.openConversationFile}
          onRevealFile={actions.revealConversationFile}
          onOpenAttachment={actions.openConversationAttachment}
          onFollowingChange={actions.followingChanged}
        />
      </FilePreviewLayout>
    </section>
  );
}
