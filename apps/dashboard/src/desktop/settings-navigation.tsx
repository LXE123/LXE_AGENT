import { useState } from "react";
import { Activity, Feather, Globe, Languages, Palette, ScrollText, Search, Settings2, Store, UserRound, Wallet, X, type LucideIcon } from "lucide-react";
import type { DesktopCloudState, DesktopHealth, DesktopSetupState } from "@lxe/desktop-protocol";
import type { DashboardFontSize } from "../shared/appearance";
import { useUiText, type Language, type UiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";
import { IconButton } from "../shared/ui/button";
import { EmptyState } from "../shared/ui/feedback";
import { LanguageSwitch } from "../shared/ui/language-switch";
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
  language,
  setup,
  cloud,
  onLanguageChange,
  onSelect,
}: {
  activeSection: DesktopSettingsSection;
  baseline: DesktopSettingsFormValue;
  form: DesktopSettingsFormValue;
  health: DesktopHealth | null;
  fontSize: DashboardFontSize;
  language: Language;
  setup: DesktopSetupState;
  cloud: DesktopCloudState;
  onLanguageChange: (language: Language) => void;
  onSelect: (section: DesktopSettingsSection) => void;
}) {
  const t = useUiText();
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const accountStatus = cloud.device_context ? t.desktop.cloud.permission.status[cloud.permission_status] : t.desktop.cloudStates[cloud.connection];
  const groups: Array<{ label: string; items: Array<[DesktopSettingsSection, string, string, LucideIcon]> }> = [
    { label: t.desktop.preferencesGroup, items: [
      ["appearance", t.desktop.sectionTitles.appearance, t.desktop.fontSizeStatus(fontSizeLabel(t.desktop, fontSize)), Palette],
      ["account", t.desktop.sectionTitles.account, accountStatus, UserRound],
      ["base", t.desktop.sectionTitles.base, desktopSettingsSectionStatus(t.desktop, "base", setup), Settings2],
      ["usage", t.desktop.sectionTitles.usage, t.desktop.usage.availableBalance, Wallet],
    ] },
    { label: t.desktop.integrationsGroup, items: [
      ["ziniao", t.desktop.sectionTitles.ziniao, desktopSettingsSectionStatus(t.desktop, "ziniao", setup), Globe],
      ["erp", t.desktop.sectionTitles.erp, desktopSettingsSectionStatus(t.desktop, "erp", setup), Store],
      ["feishu", t.desktop.sectionTitles.feishu, desktopSettingsSectionStatus(t.desktop, "feishu", setup), Feather],
    ] },
    { label: t.desktop.computerGroup, items: [
      ["status", t.desktop.sectionTitles.status, t.home.componentStates[health?.gateway ?? "starting"], Activity],
      ["logging", t.desktop.sectionTitles.logging, desktopSettingsSectionStatus(t.desktop, "logging", setup), ScrollText],
    ] },
  ];
  const filteredGroups = groups.map(group => ({ ...group, items: group.items.filter(([section, label, status]) => {
    const aliases = section === "account" ? [t.desktop.sectionTitles.cloud, t.desktop.account.identity] : [];
    return [group.label, label, status, ...aliases].join(" ").toLocaleLowerCase().includes(query);
  }) })).filter(group => group.items.length > 0);
  const item = (section: DesktopSettingsSection, label: string, status: string, Icon: LucideIcon) => {
    const dirty = desktopSettingsSectionIsDirty(section, form, baseline);
    const active = activeSection === section;
    return (
      <Tooltip key={section} content={status ? `${label} · ${status}` : label}>
        <button
          aria-current={active ? "page" : undefined}
          className={`desktop-settings-nav-item${active ? " active" : ""}`}
          onClick={() => onSelect(section)}
          type="button"
        >
          <Icon aria-hidden size={ICON.md} />
          <span>
            <strong>{label}</strong>
            {status && <small>{status}</small>}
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
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} type="search" />
        {search ? <IconButton size="sm" icon={X} label={t.desktop.clearSearch} onClick={() => setSearch("")} /> : null}
      </div>
      <div className="desktop-settings-nav-list">
        {filteredGroups.map(group => <div className="desktop-settings-nav-section" key={group.label}>
          <p className="desktop-settings-nav-group">{group.label}</p>
          {group.items.map(args => item(...args))}
        </div>)}
        {filteredGroups.length === 0 ? <EmptyState layout="inline" className="desktop-settings-search-empty" role="status">{t.desktop.noSettingsFound}</EmptyState> : null}
      </div>
      <div className="desktop-settings-nav-footer">
        <div className="desktop-settings-language">
          <span><Languages aria-hidden size={ICON.sm} />{t.desktop.interfaceLanguage}</span>
          <LanguageSwitch language={language} onLanguageChange={onLanguageChange} />
        </div>
      </div>
    </nav>
  );
}
