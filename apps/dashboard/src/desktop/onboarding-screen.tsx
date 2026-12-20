import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { useUiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";
import { BrandFamily } from "../shared/ui/brand-mark";
import { Button } from "../shared/ui/button";
import { Field, Input, Select } from "../shared/ui/field";
import { Notice } from "../shared/ui/notice";
import { ProviderBrandMark } from "../shared/ui/provider-brand-mark";
import { supportsChat } from "./model-access";
import { ProviderKeyLink } from "./provider-key-link";
import { credentialDraftFor, type ModelProviderInfo } from "./settings-model";
import { useCloudAccount } from "./use-cloud-account";
import type { DesktopSettings } from "./use-desktop-settings";

function ConnectModel({ settings, providers, onBack }: {
  settings: DesktopSettings;
  providers: ModelProviderInfo[];
  onBack: () => void;
}) {
  const { onboarding: t, base } = useUiText().desktop;
  const { setup, form, actions, credentialBusy, error } = settings;
  const [selected, setSelected] = useState(setup.local_provider);
  const info = providers.find(item => item.provider === selected) ?? providers[0]!;
  const { apiKey } = credentialDraftFor(form, info);
  const back = () => {
    if (credentialBusy) return;
    actions.updateForm({ credentialDrafts: {} });
    onBack();
  };
  return (
    <form className="desktop-onboarding-connect" aria-labelledby="welcome-title"
      onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing) back(); }}
      onSubmit={event => { event.preventDefault(); actions.saveLocalCredential(info); }}>
      <Button variant="ghost" icon={ArrowLeft} onClick={back} disabled={credentialBusy}>{t.back}</Button>
      <h1 id="welcome-title">{t.connect}</h1>
      <Field label={t.provider}>
        <div className="desktop-onboarding-provider">
          <ProviderBrandMark provider={info.provider} size={ICON.lg} />
          <Select autoFocus value={info.provider} disabled={credentialBusy}
            onChange={event => { setSelected(event.target.value); actions.clearFeedback(); }}>
            {providers.map(row => <option key={row.provider} value={row.provider}>{row.label}</option>)}
          </Select>
        </div>
      </Field>
      <Field label={info.configured ? base.replaceKey : base.apiKey} hint={base.plaintextWarning}>
        <Input type="password" autoComplete="new-password" placeholder={base.apiKeyPlaceholder}
          value={apiKey} disabled={credentialBusy} required
          onChange={event => actions.editCredential(info, { apiKey: event.target.value })} />
      </Field>
      <ProviderKeyLink provider={info.provider} />
      {(error || setup.local_auth_error) && <Notice tone="danger">{error || setup.local_auth_error}</Notice>}
      <Button type="submit" size="lg" variant="primary" loading={credentialBusy} disabled={!apiKey.trim()}>
        {credentialBusy ? base.savingLocalKey : t.save}
      </Button>
    </form>
  );
}

export function OnboardingScreen({ settings, frameClassName, dragRegion, onContinue }: {
  settings: DesktopSettings;
  frameClassName: string;
  dragRegion: ReactNode;
  onContinue: () => void;
}) {
  const { desktop: { onboarding: t, account, cloud: copy } } = useUiText();
  const { desktop, firstRun, cloud, actions, cloudActivating } = settings;
  const { busy, profile, error, run, cancel } = useCloudAccount(desktop, { interactiveOnly: true });
  const [personal, setPersonal] = useState(false);
  const providers = settings.setup.local_model_providers.filter(supportsChat);
  const waiting = busy === "login";
  const pending = firstRun === "confirmDevice" && cloud.device_context?.pending_device;
  const login = firstRun === "login" && (!profile || cloud.account_expired);
  const syncing = cloudActivating || firstRun === "syncing";
  const signIn = async () => {
    if (await run("login")) await actions.queryCloudContext();
  };
  const access = cloud.native_access;
  const title = waiting || login || syncing ? t.title : pending ? t.device : t.noModel;
  const description = waiting ? account.waiting : syncing ? t.syncing
    : pending ? copy.permission.changed : login ? t.copy
    : access?.model_status === "upgrade_required" ? copy.nativeAccess.models.upgrade_required : t.alternatives;
  const problem = settings.error || (login ? error : !syncing && (access?.last_error || cloud.permission_error || cloud.last_error));
  return (
    <main className={`desktop-onboarding ${frameClassName}`} data-lxe-root-state="setup">
      {dragRegion}
      {personal && providers.length > 0
        ? <ConnectModel settings={settings} providers={providers} onBack={() => setPersonal(false)} />
        : <section className="desktop-onboarding-welcome" aria-labelledby="welcome-title">
          <div className="desktop-onboarding-mark"><BrandFamily title="LXE Agent" /></div>
          <h1 id="welcome-title">{title}</h1>
          <p className="desktop-onboarding-copy" role="status">
            {pending && !waiting && !syncing && <strong>{pending.display_name}</strong>}
            {description}
          </p>
          <div className="desktop-onboarding-actions">
            {login || waiting ? <Button size="lg" variant="primary" trailingIcon={waiting ? undefined : ArrowUpRight}
              loading={waiting} onClick={signIn}>
              {cloud.account_expired ? account.signInAgain : account.signIn}
            </Button> : <Button size="lg" variant="primary" loading={syncing}
              onClick={() => actions.queryCloudContext(Boolean(pending))}>
              {pending ? copy.permission.confirm : t.retry}
            </Button>}
            {!waiting && providers.length > 0 && <Button size="lg" onClick={() => {
              actions.clearFeedback();
              setPersonal(true);
            }}>{t.personal}</Button>}
            <Button variant="ghost" onClick={waiting ? cancel : onContinue}>
              {waiting ? account.cancel : t.skip}
            </Button>
          </div>
          {problem && <Notice className="desktop-onboarding-error" tone="danger">{problem}</Notice>}
        </section>}
    </main>
  );
}
