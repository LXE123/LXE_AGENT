import { Button } from "../../shared/ui/button";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, Trash2 } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import { queryError } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { ConfirmDialog, Dialog } from "../../shared/ui/dialog";
import type { SessionWorkspace } from "./workspace-state";
import "./conversation-theme.css";

export function WorkspaceActionsMenu({ anchor, onClose, onRename, onDelete }: {
  anchor: HTMLElement; onClose: (restoreFocus?: boolean) => void; onRename: () => void; onDelete: () => void;
}) {
  const t = useUiText();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const menu = ref.current;
      if (!menu) return;
      const anchorRect = anchor.getBoundingClientRect();
      const { width, height } = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, anchorRect.right - width))}px`;
      menu.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, anchorRect.bottom + 5))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor, t]);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target) && !anchor.contains(event.target)) onClose(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [anchor, onClose]);
  return createPortal(<div className="session-actions-menu workspace-actions-menu conversation-chrome-theme" ref={ref} role="menu" aria-label={t.workspaces.actions}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length]?.focus();
      }
      if (event.key === "Tab") onClose(false);
    }}>
    <button className="session-menu-item" role="menuitem" type="button" onClick={onRename}><Pencil size={ICON.sm} /><span>{t.workspaces.rename}</span></button>
    <button className="danger session-menu-item session-menu-delete" role="menuitem" type="button" onClick={onDelete}><Trash2 size={ICON.sm} /><span>{t.workspaces.delete}</span></button>
  </div>, document.body);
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
    <label htmlFor="workspace-display-name">{t.workspaces.name}</label>
    <input id="workspace-display-name" value={name} disabled={pending} autoComplete="off"
      aria-describedby="workspace-name-help" onChange={event => setName(event.target.value)} />
    <p id="workspace-name-help">{t.workspaces.nameHelp}</p>
    {error ? <p className="session-delete-error" role="alert">{error}</p> : null}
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
