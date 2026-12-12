import { AlertTriangle, Trash2 } from "lucide-react";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
import { Field, Input } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import { credentialDraftFor, type ModelProviderInfo } from "../settings-model";
import { SettingsActions, SettingsFeedback } from "../settings-section-form";
import type { DesktopSettings } from "../use-desktop-settings";

function CredentialEditor({ settings, info }: { settings: DesktopSettings; info: ModelProviderInfo }) {
  const t = useUiText().desktop;
  const { form, credentialBusy, actions } = settings;
  const draft = credentialDraftFor(form, info);
  const needsWorkspace = info.provider === "bailian";
  const dirty = Boolean(form.credentialDrafts[info.provider]);
  return (
    <form data-setting={info.provider} id={`credential-${info.provider}`} className="desktop-credential-editor"
      onSubmit={event => { event.preventDefault(); actions.saveLocalCredential(info); }}>
      <div className="desktop-field-grid">
        {needsWorkspace && <Field layout="row" label={t.base.bailianWorkspaceId}>
          <Input value={draft.workspaceId}
            onChange={event => actions.editCredential(info, { workspaceId: event.target.value })} />
        </Field>}
        <Field layout="row" label={info.configured ? t.base.replaceKey : t.base.apiKey}>
          <Input type="password" autoComplete="new-password" placeholder={t.base.apiKeyPlaceholder}
            value={draft.apiKey} onChange={event => actions.editCredential(info, { apiKey: event.target.value })} />
        </Field>
      </div>
      <p className="desktop-form-hint desktop-local-model-warning">
        <AlertTriangle size={ICON.sm} />{t.base.plaintextWarning}
      </p>
      <SettingsFeedback settings={settings} />
      {dirty && (
        <SettingsActions onCancel={() => actions.editCredential(info, null)}>
          <Button type="submit" size="lg" variant="primary"
            disabled={credentialBusy || !draft.apiKey.trim() || (needsWorkspace && !draft.workspaceId.trim())}>
            {credentialBusy ? t.base.savingLocalKey : t.base.saveLocalKey}
          </Button>
        </SettingsActions>
      )}
      {info.configured && !dirty && (
        <details className="desktop-settings-danger">
          <summary>{t.settings.danger}</summary>
          <Button icon={Trash2} variant="danger" onClick={() => actions.deleteLocalCredential(info)}>
            {t.base.deleteLocalKey}
          </Button>
        </details>
      )}
    </form>
  );
}

export function ModelCredentials({ settings }: { settings: DesktopSettings }) {
  const t = useUiText().desktop.base;
  const { setup, form, expandedProvider, actions } = settings;
  return (
    <section className="desktop-local-model-card" data-setting="credentials" tabIndex={-1}>
      <div className="desktop-setting-copy">
        <strong>{t.localCredentials}</strong>
        <p>{t.localCredentialsDescription}</p>
      </div>
      {setup.local_auth_error && <Notice tone="danger">{setup.local_auth_error}</Notice>}
      {!expandedProvider && <SettingsFeedback settings={settings} />}
      <div>
        {setup.local_model_providers.map(info => {
          const { provider, label, configured } = info;
          const expanded = provider === expandedProvider;
          const dirty = Boolean(form.credentialDrafts[provider]);
          const action = expanded ? t.collapse : configured ? t.manageKey : t.addKey;
          return (
            <div key={provider} className="desktop-credential" data-provider={provider}>
              <div className="desktop-credential-row">
                <ProviderBrandMark provider={provider} size={ICON.lg} />
                <span>{label}</span>
                <Badge tone={dirty ? "accent" : configured ? "success" : "neutral"}>
                  {dirty ? t.pendingKey : configured ? t.configured : t.notConfigured}
                </Badge>
                <Button size="sm" aria-expanded={expanded} aria-label={`${action} ${label}`}
                  aria-controls={expanded ? `credential-${provider}` : undefined}
                  onClick={() => actions.selectProvider(expanded ? null : provider)}>
                  {action}
                </Button>
              </div>
              {expanded && <CredentialEditor settings={settings} info={info} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}
