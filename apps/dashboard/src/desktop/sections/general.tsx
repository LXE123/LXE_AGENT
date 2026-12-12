import { FolderOpen } from "lucide-react";
import { IconButton } from "../../shared/ui/button";
import { Field, Input } from "../../shared/ui/field";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
import { SettingsSectionForm } from "../settings-section-form";
import { DesktopSectionHeading } from "../settings-section-heading";
import { LanguageSwitch } from "../../shared/ui/language-switch";
import type { DesktopSettingsPreferences } from "../settings-dialog";

export function GeneralSection({ settings, preferences }: { settings: DesktopSettings; preferences: DesktopSettingsPreferences }) {
  const t = useUiText();
  const { form, sectionHeadingRef: headingRef, actions } = settings;
  return (
    <section className="desktop-settings-section desktop-general-panel">
      <DesktopSectionHeading
        description={t.desktop.settings.generalHint}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.general}
      />
      <div className="desktop-setting-row" data-setting="language">
        <div className="desktop-setting-copy"><strong>{t.desktop.interfaceLanguage}</strong><p>{t.desktop.appearance.languageHint}</p></div>
        <LanguageSwitch language={preferences.language} onLanguageChange={preferences.onLanguageChange} />
      </div>
      <SettingsSectionForm settings={settings} section="general">
        <div className="desktop-field-grid">
          <Field layout="row" label={t.desktop.base.workspace}>
            <span className="desktop-path-input">
              <Input data-setting="workspace" onChange={(event) => actions.updateForm({ workspaceRoot: event.target.value })} value={form.workspaceRoot} />
              <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={actions.selectWorkspace} label={t.desktop.base.selectFolder} />
            </span>
          </Field>
        </div>
      </SettingsSectionForm>
    </section>
  );
}
