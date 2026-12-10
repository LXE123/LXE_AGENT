import type { DesktopModelProvider } from "@lxe/desktop-protocol";
import { AlertTriangle, FileKey2, Trash2 } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
import { Field, Input, Select } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";

export function ModelCredentials({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { credentialBusy, setup, form, actions } = settings;
  const selectedProvider = setup.local_model_providers.find(
    (provider) => provider.provider === form.localProvider,
  );
  const selectedProviderConfigured = selectedProvider?.configured === true;
  return (
    <div className="desktop-local-model-card">
      <div className="desktop-local-model-heading">
        <div>
          <strong>{t.desktop.base.localCredentials}</strong>
          <span>{t.desktop.base.localCredentialsDescription}</span>
        </div>
        <Badge tone={selectedProviderConfigured ? "success" : "neutral"}>
          {selectedProviderConfigured ? t.desktop.base.configured : t.desktop.base.notConfigured}
        </Badge>
      </div>
      <div className="desktop-field-grid">
        <Field layout="row" label={t.desktop.base.provider}>
          <Select
            disabled={credentialBusy}
            value={form.localProvider}
            onChange={(event) => actions.updateForm({ localProvider: event.target.value as DesktopModelProvider, localApiKey: "" })}
          >
            {setup.local_model_providers.map(({ provider, label }) => (
              <option key={provider} value={provider}>{label}</option>
            ))}
          </Select>
        </Field>
        {form.localProvider === "bailian" && <Field layout="row" label={t.desktop.base.bailianWorkspaceId}>
          <Input disabled={credentialBusy} value={form.bailianWorkspaceId}
            onChange={event => actions.updateForm({ bailianWorkspaceId: event.target.value })} />
        </Field>}
        <Field layout="row" label={t.desktop.base.apiKey}>
          <Input
            autoComplete="new-password"
            disabled={credentialBusy}
            onChange={(event) => actions.updateForm({ localApiKey: event.target.value })}
            placeholder={t.desktop.base.apiKeyPlaceholder}
            type="password"
            value={form.localApiKey}
          />
        </Field>
      </div>
      <div className="desktop-local-model-actions">
        <Button
          size="lg" icon={FileKey2}
          className="desktop-primary-button"
          disabled={credentialBusy || !form.localApiKey.trim() || (form.localProvider === "bailian" && !form.bailianWorkspaceId.trim())}
          onClick={actions.saveLocalCredential}
        >
          {credentialBusy ? t.desktop.base.savingLocalKey : t.desktop.base.saveLocalKey}
        </Button>
        {selectedProviderConfigured ? (
          <Button
            size="lg" icon={Trash2}
            className="desktop-local-model-delete"
            disabled={credentialBusy}
            onClick={() => actions.deleteLocalCredential(form.localProvider)}
          >
            {t.desktop.base.deleteLocalKey}
          </Button>
        ) : null}
      </div>
      <p className="desktop-form-hint desktop-local-model-warning"><AlertTriangle size={ICON.sm} />{t.desktop.base.plaintextWarning}</p>
      <div className="desktop-local-auth-path">
        <span>{t.desktop.base.localAuthPath}</span>
        <code title={setup.local_auth_path}>{setup.local_auth_path}</code>
      </div>
      {setup.local_auth_error ? <Notice tone="danger">{setup.local_auth_error}</Notice> : null}
    </div>
  );
}
