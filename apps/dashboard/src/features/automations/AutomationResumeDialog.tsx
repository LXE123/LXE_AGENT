import { Field, Input } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { Dialog } from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { useState } from "react";
import type { Automation } from "@lxe/desktop-protocol";
import { automationActions } from "../../api/automation-actions";
import { queryError } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { instant } from "./form";

export function AutomationResumeDialog({ task, onClose, onSaved }: {
  task: Automation; onClose(): void; onSaved(): Promise<void>;
}) {
  const copy = useUiText().automations;
  const [at, setAt] = useState("");
  const [version, setVersion] = useState(task.version);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setError(""); setSaving(true);
    try {
      const { name, prompt, timezone, target } = task;
      const saved = await automationActions.save({ id: task.id, version,
        definition: { name, prompt, timezone, target, schedule: { kind: "once", at: instant(at, timezone) } } });
      // Preserve the successful save's version if the separate resume request fails.
      setVersion(saved.version);
      await automationActions.status(saved.id, saved.version, "active");
      await onSaved();
    } catch (cause) { setError(queryError(cause)); } finally { setSaving(false); }
  }
  return <Dialog size="md" className="automation-editor" onClose={onClose} busy={saving}
    title={copy.resumeDialog.title} form={{ onSubmit: event => { event.preventDefault(); void submit(); } }}
    footer={<>
      <Button size="lg" disabled={saving} onClick={onClose}>{copy.cancel}</Button>
      <Button variant="primary" size="lg" type="submit" className="automation-primary" disabled={saving}>{saving ? copy.editor.saving : copy.resumeDialog.save}</Button>
    </>}>
    <Notice id="automation-resume-notice" tone="warning">{copy.resumeDialog.notice}</Notice>
    <fieldset className="automation-editor-fields" disabled={saving} aria-label={copy.resumeDialog.newTime}>
      <Field className="automation-editor-field" label={copy.schedule.runTime} hint={copy.resumeDialog.hint(task.timezone)}>
        <Input type="datetime-local" required aria-describedby="automation-resume-notice" value={at} onChange={event => setAt(event.target.value)}/>
      </Field>
    </fieldset>
    {error && <Notice tone="danger">{error}</Notice>}
    {saving && <p className="automation-muted" role="status">{copy.working}</p>}
  </Dialog>;
}
