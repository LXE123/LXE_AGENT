import { Panel } from "../../shared/ui/surface";
import { InlineError } from "../../shared/ui/feedback";
import { Menu, MenuItemRadio, useMenu } from "../../shared/ui/menu";
import { Notice } from "../../shared/ui/notice";
import { Button } from "../../shared/ui/button";
import React, { useRef, useState } from "react";
import { ChevronDown, Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import type { PendingApproval, PermissionMode } from "@lxe/desktop-protocol";
import { ICON } from "../../shared/icon-size";
import { useApprovalActions, useSessionPermissionMutation, useSessionPermissionQuery } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { ConfirmDialog } from "../../shared/ui/dialog";
import "./permissions.css";

const modes = ["read-only", "workspace-write", "danger-full-access"] as const;
export const permissionOptions = {
  "workspace-write": { label: "Workspace Write", description: "workspaceWrite", icon: Shield },
  "read-only": { label: "Read Only", description: "readOnly", icon: ShieldCheck },
  "danger-full-access": { label: "Full access", description: "fullAccess", icon: ShieldAlert },
} as const;

/** Mount by session id: responses for a previous session only update that session's query. */
export function PermissionPicker({ sessionId, initialMode, ready }: { sessionId: string; initialMode: PermissionMode; ready: boolean }) {
  const t = useUiText().permissions;
  const query = useSessionPermissionQuery(sessionId, ready);
  const mutation = useSessionPermissionMutation();
  const current = query.data ?? initialMode;
  const { icon: Icon, label } = permissionOptions[current];
  const { triggerProps, menuProps } = useMenu({ placement: "top-start" });
  const [confirm, setConfirm] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const busy = useRef(false);
  const save = async (mode: PermissionMode) => {
    if (!ready || busy.current) return;
    busy.current = true; setSaving(true); setError("");
    try {
      await mutation.mutateAsync({ session_id: sessionId, permission_mode: mode });
      setConfirm(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { busy.current = false; setSaving(false); }
  };
  return <div className="conversation-model-picker permission-picker">
    <button type="button" {...triggerProps} className="composer-toolbar-control conversation-model-trigger" disabled={!ready || saving || !sessionId}
      aria-label={`${t.mode}: ${label}`}>
      <Icon size={ICON.md} strokeWidth={1.75} /><span>{label}</span><ChevronDown size={ICON.xs} />
    </button>
    <Menu {...menuProps} label={t.mode} className="permission-menu">
      {modes.map(mode => <MenuItemRadio key={mode} checked={mode === current} icon={permissionOptions[mode].icon}
        description={t[permissionOptions[mode].description]} onSelect={() => {
          if (mode === current) return;
          if (mode === "danger-full-access") { setError(""); setConfirm(true); } else void save(mode);
        }}>{permissionOptions[mode].label}</MenuItemRadio>)}
    </Menu>
    {!confirm && (error || query.error) ? <InlineError className="permission-error">{error || (query.error instanceof Error ? query.error.message : String(query.error))}</InlineError> : null}
    {confirm ? <FullAccessConfirmation pending={saving} ready={ready} error={error} onCancel={() => { if (!busy.current) setConfirm(false); }} onConfirm={() => void save("danger-full-access")} /> : null}
  </div>;
}

export function FullAccessConfirmation({ pending, ready, error, confirmLabel, onCancel, onConfirm }: { pending: boolean; ready: boolean; error: string; confirmLabel?: string; onCancel(): void; onConfirm(): void }) {
  const t = useUiText().permissions;
  return <ConfirmDialog className="session-delete-dialog permission-confirm-dialog"
    title={t.confirmTitle} description={t.confirmBody} pending={pending} error={error}
    tone="contrast" confirmDisabled={!ready} confirmLabel={confirmLabel ?? t.confirm} cancelLabel={t.cancel}
    onCancel={onCancel} onConfirm={onConfirm} />;
}

export function ApprovalGate({ requests, ready, onChanged, children }: { requests: PendingApproval[]; ready: boolean; onChanged?(): void; children: React.ReactNode }) {
  const [held, setHeld] = useState<PendingApproval>();
  const shown = held ?? requests[0];
  return shown && ready ? <ApprovalCard key={shown.request_id} request={shown} count={requests.length} onChanged={onChanged}
    onBusy={busy => setHeld(busy ? shown : undefined)} /> : children;
}

export function ApprovalCard({ request, count, onChanged, onBusy }: { request: PendingApproval; count: number; onChanged?(): void; onBusy?(busy: boolean): void }) {
  const t = useUiText().permissions;
  const title = { exec: t.runTitle, write: t.writeTitle, edit: t.editTitle }[request.tool];
  const actions = useApprovalActions();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  const decide = async (decision: "allow" | "deny") => {
    if (lock.current) return;
    lock.current = true; setBusy(true); onBusy?.(true); setError("");
    try { await actions.decide({ session_id: request.session_id, request_id: request.request_id, decision }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { lock.current = false; setBusy(false); onBusy?.(false); onChanged?.(); }
  };
  return <Panel title={title} headingLevel={3} data-testid="permission-approval" aria-busy={busy} data-request-id={request.request_id}
    actions={count > 1 ? <span className="permission-approval-count">{count} {t.pending}</span> : undefined}>
    <div className="permission-approval-body">
      <p className="permission-approval-mode">{t.requestedMode} <strong>{permissionOptions[request.target_mode].label}</strong></p>
      <p className="permission-approval-reason">{request.justification}</p>
      <ApprovalOperation request={request} />
    </div>
    {error ? <div className="permission-approval-error"><Notice tone="danger">{error}</Notice></div> : null}
    <footer className="permission-approval-actions"><Button disabled={busy} onClick={() => void decide("deny")}>{t.deny}</Button><Button className="permission-allow" disabled={busy} onClick={() => void decide("allow")}>{t.allow}</Button></footer>
  </Panel>;
}

/** Render the frozen host preview, without rereading files or changing the operation. */
function ApprovalOperation({ request }: { request: PendingApproval }) {
  const t = useUiText().permissions;
  const { preview } = request;
  if (request.tool === "exec") return <div className="permission-operation">
    <pre className="permission-command">{String(preview.command ?? "")}</pre>
    <p className="permission-target">{t.cwd} <code>{String(preview.cwd ?? "")}</code></p>
    {typeof preview.requested_command === "string" && preview.requested_command !== preview.command ?
      <details className="permission-operation-details"><summary>{t.originalCommand}</summary><pre>{preview.requested_command}</pre></details> : null}
  </div>;
  const edits = (Array.isArray(preview.edits) ? preview.edits : []) as { oldText: string; newText: string }[];
  return <div className="permission-operation">
    <p className="permission-target">{request.tool === "write" ? t.write : t.edit} <code>{String(preview.path ?? "")}</code></p>
    <details className="permission-operation-details">
      <summary>{request.tool === "write" ? t.viewContents : t.viewChanges}</summary>
      {request.tool === "write" ? <pre>{String(preview.content ?? "")}</pre> : edits.map((edit, index) =>
        <div className="permission-edit" key={index}>
          <div><span>{t.before}</span><pre>{edit.oldText}</pre></div>
          <div><span>{t.after}</span><pre>{edit.newText}</pre></div>
        </div>)}
    </details>
  </div>;
}
