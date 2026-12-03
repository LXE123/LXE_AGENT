import { InlineError } from "../../shared/ui/feedback";
import { Field, Input } from "../../shared/ui/field";
import { Button } from "../../shared/ui/button";
import { useEffect, useRef, useState } from "react";
import type { SessionPayload } from "@lxe/desktop-protocol";
import { queryError } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { Dialog } from "../../shared/ui/dialog";

export function SessionRenameDialog({ session, onClose, onRename }: {
  session: SessionPayload; onClose: () => void; onRename: (session: SessionPayload, title: string) => Promise<void>;
}) {
  const t = useUiText();
  const [title, setTitle] = useState(session.title);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const composing = useRef(false);
  const close = () => { if (!saving.current) onClose(); };
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.select(); }, []);
  useEffect(() => { if (error && !pending) input.current?.focus(); }, [error, pending]);
  return <Dialog size="sm" className="session-delete-dialog workspace-rename-dialog" busy={pending}
    title={t.sessions.rename} onClose={close} form={{ onSubmit: event => {
      event.preventDefault();
      if (saving.current || composing.current || !title.trim()) return;
      saving.current = true; setPending(true); setError("");
      void onRename(session, title).then(onClose).catch(cause => setError(queryError(cause)))
        .finally(() => { saving.current = false; setPending(false); });
    } }}
    footer={<>
      <Button size="lg" disabled={pending} onClick={close}>{t.workspaces.cancel}</Button>
      <Button variant="primary" size="lg" type="submit" disabled={pending || !title.trim()}>{pending ? t.workspaces.saving : t.workspaces.save}</Button>
    </>}>
    <Field id="session-title-input" label={t.sessions.name}>
      <Input ref={input} value={title} disabled={pending} autoComplete="off"
        onChange={event => setTitle(event.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => { if (event.key === "Enter" && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
    </Field>
    {error ? <InlineError className="session-delete-error">{error}</InlineError> : null}
  </Dialog>;
}
