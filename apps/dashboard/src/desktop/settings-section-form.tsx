import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { useUiText } from "../shared/i18n";
import { Notice } from "../shared/ui/notice";
import { Button } from "../shared/ui/button";
import { desktopStatusFeedback } from "./notice-model";
import type { SettingsSaveAction } from "./settings-input";
import type { DesktopSettingsFormSection } from "./settings-model";
import type { DesktopSettings } from "./use-desktop-settings";

export function SettingsFeedback({ settings }: { settings: DesktopSettings }) {
  const { notice, actions } = settings;
  const error = settings.activeSettingsSection === "status"
    ? desktopStatusFeedback(settings.health, settings.error)
    : settings.error;
  return <>
    {notice ? (
      <Notice tone="success" className="desktop-settings-feedback" onDismiss={notice.dismissible ? actions.dismissNotice : undefined}>
        {notice.message}
      </Notice>
    ) : null}
    {error ? <Notice tone="danger" className="desktop-settings-feedback">{error}</Notice> : null}
  </>;
}

export function SettingsActions({ onCancel, children }: { onCancel: () => void; children: ReactNode }) {
  const t = useUiText();
  return (
    <div className="desktop-section-actions">
      <Button size="lg" variant="ghost" className="desktop-cancel-changes" onClick={onCancel}>{t.desktop.cancel}</Button>
      {children}
    </div>
  );
}

export function SectionSaveButton({ action, workspace }: { action: SettingsSaveAction; workspace?: boolean }) {
  const copy = useUiText().desktop.settings;
  if (action === "hidden") return null;
  return (
    <Button type="submit" size="lg" variant="primary" disabled={action === "saving" || action === "blocked"}>
      {action === "saving" ? copy.saving : workspace ? copy.saveWorkspace : copy.submit}
    </Button>
  );
}

export function SettingsSectionForm({ settings, section, children }: {
  settings: DesktopSettings;
  section: DesktopSettingsFormSection;
  children: ReactNode;
}) {
  const t = useUiText();
  const { actions, setup } = settings;
  const action = settings.saveAction(section);
  const integration = section !== "general" && section !== "logging" && setup[section].managed ? section : null;
  return (
    <form className="desktop-integration-fields" onSubmit={event => {
      event.preventDefault();
      actions.save(section);
    }}>
      {children}
      <SettingsFeedback settings={settings} />
      {action !== "hidden" && (
        <SettingsActions onCancel={() => actions.cancelSection(section)}>
          <SectionSaveButton action={action} workspace={section === "general"} />
        </SettingsActions>
      )}
      {integration && (
        <details key={integration} className="desktop-settings-danger">
          <summary>{t.desktop.settings.danger}</summary>
          <Button size="lg" icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration(integration)}>
            {t.desktop.clearIntegration}
          </Button>
        </details>
      )}
    </form>
  );
}
