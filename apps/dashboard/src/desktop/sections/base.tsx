import { FolderOpen } from "lucide-react";
import { IconButton } from "../../shared/ui/button";
import { Field, Input } from "../../shared/ui/field";
import { Card } from "../../shared/ui/surface";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
import { DesktopSectionHeading } from "../settings-section-heading";
import { ModelCredentials } from "./model-credentials";

export function BaseSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { form, sectionHeadingRef: headingRef, onboarding, actions } = settings;
  const credentials = <ModelCredentials settings={settings} />;
  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        badge={t.desktop.base.badge}
        description={t.desktop.base.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.base}
      />
      {onboarding ? <Card className="desktop-local-model-container">{credentials}</Card> : credentials}
      <div className="desktop-field-grid">
        <Field layout="row" label={t.desktop.base.workspace}>
          <span className="desktop-path-input">
            <Input onChange={(event) => actions.updateForm({ workspaceRoot: event.target.value })} value={form.workspaceRoot} />
            <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={actions.selectWorkspace} label={t.desktop.base.selectFolder} />
          </span>
        </Field>
      </div>
    </section>
  );
}
