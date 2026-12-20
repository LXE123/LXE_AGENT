// UI text lives in shared/text/<module>.ts. Add both languages to the module that renders the text.
import React from "react";
import { appEn, appZh } from "./text/app";
import { automationsEn, automationsZh } from "./text/automations";
import { conversationEn, conversationZh } from "./text/conversation";
import { desktopCloudEn, desktopCloudZh } from "./text/desktop/cloud";
import { desktopIntegrationsEn, desktopIntegrationsZh } from "./text/desktop/integrations";
import { desktopSettingsEn, desktopSettingsZh } from "./text/desktop/settings";
import { homeEn, homeZh } from "./text/home";
import { modelsEn, modelsZh } from "./text/models";
import { skillsEn, skillsZh } from "./text/skills";
import { toolsEn, toolsZh } from "./text/tools";
import { usageEn, usageZh } from "./text/usage";
import { workbenchEn, workbenchZh } from "./text/workbench";
import { workspacesEn, workspacesZh } from "./text/workspaces";

export const LANGUAGE_STORAGE_KEY = "lxe.window.main.language.v1";
const LEGACY_LANGUAGE_STORAGE_KEY = "agent-dashboard-language";

export type Language = "zh" | "en";

export const ZH_TEXT = {
  ...appZh,
  ...conversationZh,
  ...workbenchZh,
  ...skillsZh,
  ...modelsZh,
  ...toolsZh,
  ...usageZh,
  ...homeZh,
  ...workspacesZh,
  ...automationsZh,
  desktop: {
    ...desktopSettingsZh,
    ...desktopCloudZh,
    ...desktopIntegrationsZh,
  },
};

export type UiText = typeof ZH_TEXT;

export const UI_TEXT: Record<Language, UiText> = {
  zh: ZH_TEXT,
  en: {
    ...appEn,
    ...conversationEn,
    ...workbenchEn,
    ...skillsEn,
    ...modelsEn,
    ...toolsEn,
    ...usageEn,
    ...homeEn,
    ...workspacesEn,
    ...automationsEn,
    desktop: {
      ...desktopSettingsEn,
      ...desktopCloudEn,
      ...desktopIntegrationsEn,
    },
  },
};

export const I18nContext = React.createContext<UiText>(ZH_TEXT);

export function useUiText(): UiText {
  return React.useContext(I18nContext);
}

export function isLanguage(value: string | null): value is Language {
  return value === "zh" || value === "en";
}

export function initialLanguage(
  storage?: Pick<Storage, "getItem" | "setItem">,
): Language {
  try {
    const target = storage ?? window.localStorage;
    const stored = target.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguage(stored)) return stored;
    const legacy = target.getItem(LEGACY_LANGUAGE_STORAGE_KEY);
    if (!isLanguage(legacy)) return "zh";
    target.setItem(LANGUAGE_STORAGE_KEY, legacy);
    return legacy;
  } catch {
    return "zh";
  }
}
