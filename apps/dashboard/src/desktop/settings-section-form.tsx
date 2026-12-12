import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { useUiText } from "../shared/i18n";
import { Button } from "../shared/ui/button";
import type { SettingsSaveAction } from "./settings-input";
import type { DesktopSettingsFormSection } from "./settings-model";
import type { DesktopSettings } from "./use-desktop-settings";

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
      {(integration || action !== "hidden") && (
        <div className="desktop-section-actions">
          {integration && (
            <Button size="lg" icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration(integration)}>
              {t.desktop.clearIntegration}
            </Button>
          )}
          <SectionSaveButton action={action} workspace={section === "general"} />
        </div>
      )}
    </form>
  );
}
