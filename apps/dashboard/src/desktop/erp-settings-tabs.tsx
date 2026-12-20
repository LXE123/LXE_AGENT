import type { ReactNode } from "react";
import { useUiText } from "../shared/i18n";
import { Tabs } from "../shared/ui/tabs";
import { Tooltip } from "../shared/ui/tooltip";
import { ERP_INTEGRATIONS, desktopSettingsSectionIsDirty, type DesktopSettingsFormValue, type ErpIntegrationName } from "./settings-model";

export function ErpSettingsTabs({ active, baseline, children, form, onSelect }: {
  active: ErpIntegrationName;
  baseline: DesktopSettingsFormValue;
  children: ReactNode;
  form: DesktopSettingsFormValue;
  onSelect: (name: ErpIntegrationName) => void;
}) {
  const t = useUiText();
  const items = ERP_INTEGRATIONS.map(name => ({
    id: name,
    label: t.desktop.integrationNames[name],
    adornment: desktopSettingsSectionIsDirty(name, form, baseline) && <Tooltip content={t.desktop.unsavedChanges}>
      <i role="img" aria-label={t.desktop.unsavedChanges} className="desktop-settings-dirty-dot" />
    </Tooltip>,
  }));
  return <div className="desktop-erp-settings">
    <Tabs label={t.desktop.sectionTitles.erp} className="desktop-erp-tabs" value={active} onValueChange={onSelect} items={items}>
      {children}
    </Tabs>
  </div>;
}
