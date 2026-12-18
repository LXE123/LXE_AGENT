import { ArrowUp, Paperclip, Square } from "lucide-react";
import type { PermissionMode } from "@lxe/desktop-protocol";
import type { DesktopConversationActivityPayload, ModelPayload, SessionDetailPayload } from "../../../api/payloads";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { Spinner } from "../../../shared/ui/spinner";
import { Tooltip } from "../../../shared/ui/tooltip";
import { usePermissionPicker } from "../permissions";
import { ComposerContextMeter } from "./ComposerContextMeter";
import { ComposerModelPicker, type ModelSetup } from "./ComposerModelPicker";
import { ComposerThinkingPicker } from "./ComposerThinkingPicker";
import type { ComposerState } from "./composer-state";

export type ComposerToolbarOptions = {
  permissionMode?: PermissionMode;
  permissionSessionId?: string;
  contextDetail: SessionDetailPayload | null;
  activity: DesktopConversationActivityPayload | null;
  conversationKey: string;
  currentModel: ModelPayload | null;
  modelSetup?: ModelSetup;
  modelLoading: boolean;
  models: ModelPayload[];
  modelSaving: boolean;
  thinkingSaving: boolean;
  onModelChange: (provider: string, model: string, credentialSource: "local" | "cloud") => void;
  onThinkingLevelChange: (level: string) => void;
};

export function ComposerToolbar({
  conversationKey, permissionMode = "workspace-write", permissionSessionId,
  activity, contextDetail, currentModel, models, modelSetup, modelLoading, modelSaving, thinkingSaving,
  onModelChange, onThinkingLevelChange, state, onSelectFiles, onSubmit, onStop,
}: ComposerToolbarOptions & {
  state: ComposerState;
  onSelectFiles: () => void;
  onSubmit: () => void;
  onStop: () => void;
}) {
  const t = useUiText();
  const { action, actionBusy, canAttach, canEdit, modelReady } = state;
  const permission = usePermissionPicker(permissionSessionId ?? conversationKey, permissionMode, canEdit);
  const actionLabel = action === "stop"
    ? actionBusy ? t.conversation.stopping : t.conversation.stop
    : actionBusy ? t.conversation.sending : t.conversation.send;
  return <>
    {permission.notice}
    <div className="conversation-compose-actions">
      <div className="conversation-compose-leading">
        <Tooltip content={t.conversation.addFiles}>
          <button
            aria-label={t.conversation.addFiles}
            className="composer-toolbar-control conversation-attach-button"
            disabled={!canAttach}
            onClick={onSelectFiles}
            type="button"
          >
            <Paperclip size={ICON.md} strokeWidth={1.75} />
          </button>
        </Tooltip>
        {permission.picker}
      </div>
      <div className="conversation-compose-trailing">
        <ComposerContextMeter activity={activity} currentModel={modelReady ? currentModel : null} detail={contextDetail} />
        <ComposerModelPicker
          current={currentModel}
          lastModel={contextDetail?.session.message_count ? contextDetail.session.model : undefined}
          setup={modelSetup}
          disabled={!state.canChangeModel}
          loading={modelLoading}
          models={models}
          onChange={onModelChange}
          saving={modelSaving}
        />
        {modelReady && currentModel && <ComposerThinkingPicker
          current={currentModel}
          disabled={!state.canChangeModel}
          onChange={onThinkingLevelChange}
          saving={thinkingSaving}
        />}
        <Tooltip content={actionLabel}>
          <button
            aria-label={actionLabel}
            className="conversation-send-button"
            data-mode={action}
            disabled={action === "stop" ? !state.canStop : !state.canSend}
            onClick={action === "stop" ? onStop : onSubmit}
            type="button"
          >
            <ArrowUp aria-hidden className="composer-send-icon" size={ICON.md} strokeWidth={2} />
            <Square aria-hidden className="composer-stop-icon" fill="currentColor" size={ICON.sm} strokeWidth={0} />
            {actionBusy && <Spinner size="md" />}
          </button>
        </Tooltip>
      </div>
    </div>
  </>;
}
