import { useState } from "react";
import { Search, X, type LucideIcon } from "lucide-react";
import { settingsMatches, settingsSearchIndex, type SettingTarget } from "./settings-search";
import { SETTINGS_PAGES } from "./settings-pages";
import type { DesktopCloudState, DesktopHealth, DesktopSetupState } from "@lxe/desktop-protocol";
import type { DashboardFontSize } from "../shared/appearance";
import { useUiText, type UiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";
import { IconButton } from "../shared/ui/button";
import { EmptyState } from "../shared/ui/feedback";
import { Tooltip } from "../shared/ui/tooltip";
import {
  desktopSettingsSectionIsDirty, desktopSettingsSectionStatus,
  type DesktopSettingsFormValue, type DesktopSettingsSection,
} from "./settings-model";

const fontSizeLabel = (text: UiText["desktop"], fontSize: DashboardFontSize): string =>
  text.fontSizeOptions[fontSize].label;

export function DesktopSettingsNavigation({
  activeSection,
  baseline,
  form,
  health,
  fontSize,
  enrollmentDraft = false,
  setup,
  cloud,
  logisticsSummary,
  logisticsDirty = false,
  onSelect,
}: {
  activeSection: DesktopSettingsSection;
  baseline: DesktopSettingsFormValue;
  form: DesktopSettingsFormValue;
  health: DesktopHealth | null;
  fontSize: DashboardFontSize;
  enrollmentDraft?: boolean;
  setup: DesktopSetupState;
  cloud: DesktopCloudState;
  logisticsSummary?: string;
  logisticsDirty?: boolean;
  onSelect: (section: DesktopSettingsSection, target?: SettingTarget) => void;
}) {
  const t = useUiText();
  const [search, setSearch] = useState("");
  const query = search.trim();
  const accountStatus = cloud.device_context ? t.desktop.cloud.permission.status[cloud.permission_status] : t.desktop.cloudStates[cloud.connection];
  const statusFor = (section: DesktopSettingsSection): string => {
    switch (section) {
      case "appearance": return t.desktop.fontSizeStatus(fontSizeLabel(t.desktop, fontSize));
      case "account": return accountStatus;
      case "models": return t.desktop.base.localCredentials;
      case "about": return health?.version ? `v${health.version}` : "—";
      case "status": return t.home.componentStates[health?.gateway ?? "starting"];
      case "logistics": return logisticsSummary ?? "";
      default: return desktopSettingsSectionStatus(t.desktop, section, setup);
    }
  };
  type NavItem = { section: DesktopSettingsSection; label: string; status: string; Icon: LucideIcon; target?: SettingTarget };
  const groups: Array<{ label: string; items: NavItem[] }> = [];
  const index = query && settingsSearchIndex(t, setup.local_model_providers, Boolean(cloud.native_access), health?.version);
  for (const section of Object.keys(SETTINGS_PAGES) as DesktopSettingsSection[]) {
    if (section === "logistics" && logisticsSummary === undefined) continue;
    const { group, icon: Icon } = SETTINGS_PAGES[section];
    const groupLabel = t.desktop[group];
    const label = t.desktop.sectionTitles[section];
    const status = statusFor(section);
    const matches = index ? settingsMatches(index[section], query, [label, status, groupLabel]) : [undefined];
    for (const target of matches) {
      if (groups.at(-1)?.label !== groupLabel) groups.push({ label: groupLabel, items: [] });
      groups.at(-1)!.items.push({ section, label, status, Icon, target });
    }
  }
  const select = ({ section, target }: NavItem) => {
    setSearch("");
    onSelect(section, target);
  };
  const item = (entry: NavItem) => {
    const { section, label, status, Icon, target } = entry;
    const dirty = section === "logistics" ? logisticsDirty : desktopSettingsSectionIsDirty(section, form, baseline, enrollmentDraft);
    const active = !query && activeSection === section;
    const detail = target?.label ?? status;
    return (
      <Tooltip key={`${section}-${target?.provider ?? target?.erp ?? target?.anchor ?? ""}`} content={detail ? `${label} · ${detail}` : label}>
        <button
          data-section={section}
          aria-current={active ? "page" : undefined}
          className={`desktop-settings-nav-item${active ? " active" : ""}`}
          onClick={() => select(entry)}
          type="button"
        >
          <Icon aria-hidden size={ICON.md} />
          <span>
            <strong>{label}</strong>
            {detail && <small className={target ? "desktop-search-match" : undefined}>{detail}</small>}
          </span>
          {dirty ? (
            <Tooltip content={t.desktop.unsavedChanges}><i role="img" aria-label={t.desktop.unsavedChanges} className="desktop-settings-dirty-dot" /></Tooltip>
          ) : null}
        </button>
      </Tooltip>
    );
  };

  return (
    <nav aria-label={t.desktop.menuAria} className="desktop-settings-nav">
      <h2 className="desktop-settings-nav-title" id="desktop-settings-title">{t.desktop.settingsTitle}</h2>
      <div className="desktop-settings-search">
        <Search aria-hidden size={ICON.md} />
        <input aria-label={t.desktop.searchSettings} placeholder={t.desktop.searchSettings}
          value={search} onChange={event => setSearch(event.target.value)}
          type="search" onKeyDown={event => {
            if (event.nativeEvent.isComposing || !search) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setSearch("");
            } else if (event.key === "Enter" && query) {
              event.preventDefault();
              const first = groups[0]?.items[0];
              if (first) select(first);
            }
          }} />
        {search ? <IconButton size="sm" icon={X} label={t.desktop.clearSearch} onClick={() => setSearch("")} /> : null}
      </div>
      <div className="desktop-settings-nav-list">
        {groups.map(group => <div className="desktop-settings-nav-section" key={group.label}>
          <p className="desktop-settings-nav-group">{group.label}</p>
          {group.items.map(item)}
        </div>)}
        {groups.length === 0 ? <EmptyState layout="inline" className="desktop-settings-search-empty" role="status">{t.desktop.noSettingsFound}</EmptyState> : null}
      </div>
    </nav>
  );
}
