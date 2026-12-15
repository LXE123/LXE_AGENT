import { useState, type RefObject } from "react";
import type { DesktopLogisticsProfile, DesktopLogisticsProfileInput } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { Badge } from "../shared/ui/badge";
import { Button } from "../shared/ui/button";
import { Checkbox } from "../shared/ui/choice";
import { ConfirmDialog, Dialog } from "../shared/ui/dialog";
import { Field, Input, Select } from "../shared/ui/field";
import { Notice } from "../shared/ui/notice";
import { logisticsProfileInput } from "./logistics-settings-model";
import { DesktopSectionHeading } from "./settings-section-heading";
import type { LogisticsSettingsController } from "./use-logistics-settings";
import "./logistics-settings.css";

export function LogisticsConfirmation({ title, description, onCancel, onConfirm }: {
  title: string; description: string; onCancel: () => void; onConfirm: () => void;
}) {
  const t = useUiText();
  return <ConfirmDialog title={title} description={description} tone="danger"
    confirmLabel={t.desktop.logistics.confirm} cancelLabel={t.desktop.cancel}
    onConfirm={onConfirm} onCancel={onCancel} className="desktop-settings-theme" />;
}

export function LogisticsSettingsPanel({ controller: c, headingRef }: {
  controller: LogisticsSettingsController; headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useUiText().desktop.logistics;
  const [deleting, setDeleting] = useState<{ profile: DesktopLogisticsProfile; revision: number } | null>(null);
  const [replacing, setReplacing] = useState<{ input: DesktopLogisticsProfileInput | null } | null>(null);
  const state = c.state;
  const begin = (input: DesktopLogisticsProfileInput) => {
    if (c.dirty) setReplacing({ input }); else c.edit(input);
  };
  const input = c.draft?.input;
  const provider = state?.providers.find(p => p.provider_id === input?.provider_id);
  const savedProfile = state?.profiles.find(profile => profile.profile_id === input?.profile_id);
  const savedPassword = savedProfile?.provider_id === input?.provider_id && savedProfile?.password_configured;
  const changedLogin = savedPassword && input?.password === undefined && input?.login_username !== savedProfile?.login_username;
  const change = (value: Partial<DesktopLogisticsProfileInput>) => { if (input) c.change({ ...input, ...value }); };
  const closeEditor = () => {
    if (c.busy || replacing) return;
    if (c.dirty) setReplacing({ input: null }); else c.discard();
  };
  const error = c.error ? <Notice tone="danger" action={<Button size="sm" disabled={c.busy} onClick={c.reload}>{t.retry}</Button>}>
    {c.error}
  </Notice> : null;
  return <section className="desktop-settings-section logistics-settings">
    <DesktopSectionHeading title={t.title} description={t.description} headingRef={headingRef} />
    <div className="logistics-actions">
      <Button variant="primary" disabled={c.busy || !state} onClick={() => begin({ display_name: "", provider_id: "wesa", enabled: true, login_username: null })}>{t.add}</Button>
      <Button disabled={c.busy} onClick={c.reload}>{c.busy ? t.loading : t.refresh}</Button>
    </div>
    {!input ? error : null}
    {!state && c.busy ? <p role="status">{t.loading}</p> : null}
    {state && !state.profiles.length ? <p>{t.empty}</p> : null}
    {!!state?.profiles.length && <ul className="logistics-list" role="list">
      {state.profiles.map(profile => {
        const spec = state.providers.find(p => p.provider_id === profile.provider_id);
        return <li className="desktop-setting-row" key={profile.profile_id}>
          <div className="desktop-setting-copy">
            <div className="logistics-profile-heading">
              <strong>{profile.display_name}</strong>
              <Badge tone={profile.enabled ? "success" : "neutral"}>{profile.enabled ? t.active : t.disabled}</Badge>
            </div>
            <p>{spec?.label ?? profile.provider_id} · {spec?.transport === "account_browser" ? t.browser : t.public}</p>
            {spec?.transport === "account_browser" ? <>
              <p>{t.username}: {profile.login_username ?? t.notConfigured}</p>
              <p>{t.password}: {profile.password_configured ? t.passwordSaved : t.notConfigured}</p>
            </> : null}
          </div>
          <div className="logistics-actions">
            <Button size="sm" disabled={c.busy} onClick={() => begin(logisticsProfileInput(profile))}>{t.edit}</Button>
            <Button size="sm" disabled={c.busy || c.draft !== null} onClick={() => c.save({ ...logisticsProfileInput(profile), enabled: !profile.enabled }, state.revision, false)}>{profile.enabled ? t.disable : t.enable}</Button>
            <Button size="sm" disabled={c.busy || c.draft !== null} onClick={() => setDeleting({ profile, revision: state.revision })}>{t.delete}</Button>
          </div>
        </li>;
      })}
    </ul>}
    {input && state ? <Dialog title={input.profile_id ? t.editTitle : t.add} size="md" className="desktop-settings-theme"
      closeLabel={t.cancel} busy={c.busy} dismissOnBackdrop onClose={closeEditor}
      footer={<>
        <Button disabled={c.busy} onClick={closeEditor}>{t.cancel}</Button>
        <Button variant="primary" disabled={c.busy || !input.display_name.trim() || !provider || Boolean(changedLogin) || Boolean(typeof input.password === "string" && !input.login_username?.trim())} onClick={() => {
          c.save({ ...input, display_name: input.display_name.trim(), login_username: input.login_username?.trim() || null }, c.draft!.revision);
        }}>{t.save}</Button>
      </>}>
      {error}
      <fieldset className="logistics-editor-fields" disabled={c.busy}>
        <Field label={t.name}>
          <Input name="logistics-name" maxLength={80} value={input.display_name} onChange={event => change({ display_name: event.target.value })} />
        </Field>
        <Field label={t.provider}>
          <Select name="logistics-provider" value={input.provider_id} onChange={event => {
            const spec = state.providers.find(p => p.provider_id === event.target.value)!;
            change({ provider_id: spec.provider_id, login_username: null, password: null });
          }}>{state.providers.map(spec => <option value={spec.provider_id} key={spec.provider_id}>{spec.label}</option>)}</Select>
        </Field>
        {provider?.transport === "account_browser" ? <>
          <Field label={t.username}>
            <Input name="logistics-username" autoComplete="off" maxLength={200} value={input.login_username ?? ""} onChange={event => change({ login_username: event.target.value || null })} />
          </Field>
          <Field label={t.password} error={changedLogin ? t.changedLogin : undefined}
            hint={`${input.password === null && savedPassword ? t.passwordCleared : savedPassword ? t.keepPassword : t.credentialsOptional} ${t.credentialsHint}`}>
            <Input name="logistics-password" type="password" autoComplete="new-password" maxLength={1024} value={input.password ?? ""}
              placeholder={savedPassword && input.password !== null ? t.keepPassword : t.enterPassword}
              onChange={event => change({ password: event.target.value || (input.password === null ? null : undefined) })} />
          </Field>
          {savedPassword && input.password !== null ? <Button className="logistics-clear-password" size="sm" onClick={() => change({ password: null })}>{t.clearPassword}</Button> : null}
        </> : null}
        <Checkbox checked={input.enabled} onChange={event => change({ enabled: event.target.checked })}>{t.enabled}</Checkbox>
      </fieldset>
    </Dialog> : null}
    {deleting ? <LogisticsConfirmation title={t.delete} description={t.deleteDescription(deleting.profile.display_name)} onCancel={() => setDeleting(null)} onConfirm={() => {
      c.remove(deleting.profile.profile_id, deleting.revision); setDeleting(null);
    }} /> : null}
    {replacing ? <LogisticsConfirmation title={t.discardTitle} description={t.discardDescription} onCancel={() => setReplacing(null)} onConfirm={() => {
      if (replacing.input === null) c.discard(); else c.edit(replacing.input);
      setReplacing(null);
    }} /> : null}
  </section>;
}
