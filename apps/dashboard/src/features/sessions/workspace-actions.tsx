import { InlineError } from "../../shared/ui/feedback";
import { Field, Input } from "../../shared/ui/field";
import { Button } from "../../shared/ui/button";
import { useEffect, useRef, useState } from "react";
import { Menu, MenuItem } from "../../shared/ui/menu";
import { Pencil, Trash2 } from "lucide-react";
import { queryError } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { ConfirmDialog, Dialog } from "../../shared/ui/dialog";
import type { SessionWorkspace } from "./workspace-state";
import type { RowMenuTarget } from "./row-menu";
import "./conversation-theme.css";

export function WorkspaceActionsMenu({ id, anchor, focusTarget, onClose, onRename, onDelete }: RowMenuTarget & {
  id: string; onClose: () => void; onRename: () => void; onDelete: () => void;
}) {
  const t = useUiText();
  return <Menu id={id} open anchor={anchor} focusTarget={focusTarget} placement={anchor === focusTarget ? "bottom-end" : "bottom-start"} className="workspace-actions-menu"
    label={t.workspaces.actions} onOpenChange={onClose}>
    <MenuItem icon={Pencil} onSelect={onRename}>{t.workspaces.rename}</MenuItem>
    <MenuItem icon={Trash2} tone="danger" onSelect={onDelete}>{t.workspaces.delete}</MenuItem>
  </Menu>;
}

export function WorkspaceRenameDialog({ workspace, onClose, onRename }: {
  workspace: SessionWorkspace; onClose: () => void; onRename: (id: string, name: string) => Promise<void>;
}) {
  const t = useUiText();
  const [name, setName] = useState(workspace.display_name ?? "");
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const close = () => { if (!saving.current) onClose(); };
  return <Dialog size="sm" className="session-delete-dialog workspace-rename-dialog" busy={pending}
    title={t.workspaces.rename} onClose={close} form={{ onSubmit: event => {
      event.preventDefault();
      if (saving.current) return;
      saving.current = true; setPending(true); setError("");
      void onRename(workspace.workspace_id, name).then(onClose).catch(cause => setError(queryError(cause)))
        .finally(() => { saving.current = false; setPending(false); });
    } }}
    footer={<>
      <Button size="lg" disabled={pending} onClick={close}>{t.workspaces.cancel}</Button>
      <Button variant="primary" size="lg" type="submit" disabled={pending}>{pending ? t.workspaces.saving : t.workspaces.save}</Button>
    </>}>
    <p className="workspace-rename-path">{workspace.directory}</p>
    <Field id="workspace-display-name" label={t.workspaces.name} hint={t.workspaces.nameHelp}>
      <Input value={name} disabled={pending} autoComplete="off" onChange={event => setName(event.target.value)} />
    </Field>
    {error ? <InlineError className="session-delete-error">{error}</InlineError> : null}
  </Dialog>;
}

export function WorkspaceDeleteDialog({ workspace, label, committed, onClose, onDelete }: {
  workspace: SessionWorkspace; label: string; committed: boolean;
  onClose: (deleted?: boolean) => void; onDelete: (id: string) => Promise<void>;
}) {
  const t = useUiText();
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const close = () => { if (!saving.current) onClose(); };
  useEffect(() => { if (accepted && committed) onClose(true); }, [accepted, committed, onClose]);
  return <ConfirmDialog className="workspace-delete-dialog session-delete-dialog session-delete-confirm-dialog conversation-chrome-theme"
    title={t.workspaces.delete} description={t.workspaces.deletePrompt(label)} tone="danger"
    pending={pending} error={error} cancelLabel={t.workspaces.cancel}
    confirmLabel={pending ? t.workspaces.deleting : t.workspaces.delete} onCancel={close}
    onConfirm={() => {
      if (saving.current) return;
      saving.current = true; setPending(true); setError("");
      void onDelete(workspace.workspace_id).then(() => setAccepted(true)).catch(cause => {
        saving.current = false; setPending(false); setError(queryError(cause));
      });
    }}>
    <p className="session-delete-note">{t.workspaces.deleteNote}</p>
  </ConfirmDialog>;
}
