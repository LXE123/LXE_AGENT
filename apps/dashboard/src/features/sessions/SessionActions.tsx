import { GitFork, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import type { SessionPayload } from "../../api/payloads";
import { useUiText } from "../../shared/i18n";
import { ConfirmDialog } from "../../shared/ui/dialog";
import { InlineError } from "../../shared/ui/feedback";
import { Menu, MenuItem } from "../../shared/ui/menu";
import type { RowMenuTarget } from "./row-menu";
import type { sessionActionState } from "./session-row-state";

export function SessionActionsMenu({
  id,
  anchor,
  focusTarget,
  actions,
  error,
  session,
  onClose,
  onDelete,
  onPin,
  onRename,
  onFork,
}: RowMenuTarget & {
  id: string;
  actions: ReturnType<typeof sessionActionState>;
  error: string;
  session: SessionPayload;
  onClose: () => void;
  onDelete: () => void;
  onPin: () => void;
  onRename?: () => void;
  onFork?: () => void;
}) {
  const t = useUiText();
  return <Menu id={id} open anchor={anchor} focusTarget={focusTarget} placement={anchor === focusTarget ? "bottom-end" : "bottom-start"}
    onOpenChange={onClose} className="session-actions-menu"
    label={t.sessions.actionsFor(session.title || t.common.unnamedSession)}>
    {onRename && !session.blank && <MenuItem icon={Pencil} disabled={!actions.canRename} onSelect={onRename}>{t.sessions.rename}</MenuItem>}
    {onFork && <MenuItem icon={GitFork} disabled={!actions.canFork} onSelect={onFork}>{t.sessions.createBranch}</MenuItem>}
    <MenuItem icon={session.pinned_at > 0 ? PinOff : Pin} disabled={!actions.canPin} onSelect={onPin}>
      {session.pinned_at > 0 ? t.sessions.unpin : t.sessions.pin}
    </MenuItem>
    <MenuItem icon={Trash2} tone="danger" disabled={!actions.canDelete} onSelect={onDelete}>{t.sessions.delete}</MenuItem>
    {error && <InlineError className="session-actions-error">{error}</InlineError>}
  </Menu>;
}

export function SessionDeleteDialog({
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
