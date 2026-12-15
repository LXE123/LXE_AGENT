import type { DesktopModelProvider, DesktopSetupState } from "@lxe/desktop-protocol";
import { settingsSearchTerms as terms } from "../shared/text/desktop/settings";
import { UI_TEXT, type UiText } from "../shared/i18n";
import { ERP_INTEGRATIONS, type DesktopSettingsSection, type ErpIntegrationName } from "./settings-model";

export interface SettingTarget {
  label: string;
  anchor?: string;
  provider?: DesktopModelProvider;
  erp?: ErpIntegrationName;
}

interface SearchEntry extends SettingTarget {
  keywords?: string[];
}

// Search display names only. Paths, form values and credentials stay out of the index.
export function settingsSearchIndex(
  text: UiText, providers: DesktopSetupState["local_model_providers"], hasNativeAccess: boolean, version?: string,
): Record<DesktopSettingsSection, SearchEntry[]> {
  const t = text.desktop;
  return {
    general: [
      { label: t.interfaceLanguage, anchor: "language", keywords: terms.language },
      { label: t.base.workspace, anchor: "workspace", keywords: terms.workspace },
    ],
    appearance: [
      { label: t.appearance.themeAria, anchor: "theme", keywords: terms.theme },
      { label: t.appearance.fontSizeAria, anchor: "font", keywords: terms.font },
      { label: t.appearance.motion, anchor: "motion", keywords: terms.motion },
      { label: t.companion.title, anchor: "companion", keywords: [...terms.companion, ...Object.values(t.companion.shapes)] },
    ],
    account: [
      { label: t.account.identity, keywords: [t.sectionTitles.cloud, ...terms.account] },
      { label: t.cloud.advancedHint, anchor: "device", keywords: [t.settings.advanced, ...terms.device] },
    ],
    models: [
      { label: t.base.localCredentials, anchor: "credentials", keywords: terms.credentials },
      ...providers.map(({ provider, label, capabilities }) => ({ label, provider,
        keywords: [provider, ...capabilities.map(capability => capability === "chat" ? t.base.chatModels : t.base[capability]),
          ...(provider === "bailian" ? [t.base.bailianWorkspaceId, ...terms.bailian] : [])] })),
      { label: t.settings.balance, anchor: "balance", keywords: terms.balance },
      { label: t.base.localAuthPath, anchor: "storage", keywords: [t.settings.advanced, "auth.json"] },
      ...(hasNativeAccess ? [{ label: t.cloud.nativeAccess.clearCache, anchor: "cache", keywords: terms.cache }] : []),
    ],
    ziniao: [
      { label: t.ziniao.company, anchor: "company", keywords: terms.company },
      { label: t.ziniao.account, anchor: "ziniao-account" },
      { label: t.ziniao.password, anchor: "ziniao-password" },
      { label: t.ziniao.appPath, anchor: "app-path", keywords: terms.appPath },
      { label: t.ziniao.webdriverPath, anchor: "webdriver", keywords: [t.settings.advanced, ...terms.driver] },
    ],
    erp: ERP_INTEGRATIONS.map(erp => ({
      label: t.integrationNames[erp], erp, keywords: [erp, UI_TEXT.zh.desktop.integrationNames[erp], UI_TEXT.en.desktop.integrationNames[erp]],
    })),
    logistics: [
      { label: t.sectionTitles.logistics, keywords: ["FBA", "logistics", "物流", "货代"] },
    ],
    feishu: [
      { label: "App ID", anchor: "app-id", keywords: terms.feishu },
      { label: t.feishu.appSecret, anchor: "app-secret", keywords: ["App Secret"] },
    ],
    about: [
      { label: t.appVersion, anchor: "version", keywords: [version ?? "", text.updates.check, ...terms.version] },
      { label: t.companion.group, anchor: "portrait" },
    ],
    status: [
      ...["Gateway", "agent-cli", "lxeskill"].map(label => ({ label, anchor: label })),
      { label: t.status.restart, anchor: "maintenance", keywords: [t.status.maintenance] },
      { label: t.status.directories, anchor: "directories", keywords: [t.status.dataRoot, t.status.resourceRoot, t.status.workspaceRoot] },
    ],
    logging: [
      { label: t.logging.profile, anchor: "profile", keywords: terms.profile },
      { label: t.logging.retention, anchor: "retention", keywords: terms.retention },
      { label: t.logging.directory, anchor: "logs", keywords: terms.logs },
    ],
  };
}

const normalize = (term: string) => term.toLowerCase().replace(/[\s_-]+/g, "");

export function settingsMatches(entries: SearchEntry[], search: string, pageLabels: string[]): (SettingTarget | undefined)[] {
  const query = normalize(search);
  const matches = (term: string) => normalize(term).includes(query);
  if (!query) return [undefined];
  const exact = entries.filter(entry => normalize(entry.label) === query);
  if (exact.length) return exact;
  const results = entries.filter(entry => matches(entry.label) || entry.keywords?.some(matches));
  if (results.length) return results;
  return pageLabels.some(matches) ? [undefined] : [];
}

export function focusSetting(heading: HTMLElement | null, target?: SettingTarget) {
  const pane = heading?.closest(".desktop-settings-content");
  if (!pane || !heading) return;
  const anchor = target?.provider ?? target?.anchor;
  const element = anchor && pane.querySelector<HTMLElement>(`[data-setting="${CSS.escape(anchor)}"]`);
  if (!element) {
    pane.scrollTop = 0;
    heading.focus({ preventScroll: true });
    return;
  }
  const details = element.closest("details");
  if (details) details.open = true;
  const focusable = "input:enabled, select:enabled, button:enabled, summary";
  const control = element.matches(focusable) || element.hasAttribute("tabindex") ? element
    : element.querySelector<HTMLElement>("input:checked:enabled") ?? element.querySelector<HTMLElement>(focusable);
  (control ?? heading).focus({ preventScroll: true });
  element.scrollIntoView({ block: "center", inline: "nearest" });
}
