import type { RefObject } from "react";
import type { DashboardFontSize, DashboardTheme } from "../shared/appearance";
import { useUiText, type Language } from "../shared/i18n";
import { SegmentedControl } from "../shared/ui/choice";
import { LanguageSwitch } from "../shared/ui/language-switch";
import { DesktopSectionHeading } from "./settings-section-heading";

const FONT_SIZE_VALUES: ReadonlyArray<DashboardFontSize> = ["small", "standard", "large"];
const THEME_VALUES: ReadonlyArray<DashboardTheme> = ["system", "light", "dark"];

export function DesktopAppearancePanel({
  fontSize,
  headingRef,
  language,
  onLanguageChange,
  onFontSizeChange,
  onThemeChange,
  theme,
}: {
  fontSize: DashboardFontSize;
  headingRef: RefObject<HTMLHeadingElement | null>;
  language: Language;
  onLanguageChange: (language: Language) => void;
  onFontSizeChange: (fontSize: DashboardFontSize) => void;
  onThemeChange: (theme: DashboardTheme) => void;
  theme: DashboardTheme;
}) {
  const t = useUiText();
  return (
    <section className="desktop-settings-section desktop-appearance-panel">
      <DesktopSectionHeading
        description={t.desktop.appearance.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.appearance}
      />
      <div className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.desktop.appearance.themeAria}</strong><p>{t.desktop.appearance.themeHint}</p></div>
        <SegmentedControl className="desktop-appearance-options" label={t.desktop.appearance.themeAria} value={theme}
          options={THEME_VALUES.map(value => {
            const { label, description } = t.desktop.themeOptions[value];
            return { value, label, title: description };
          })}
          onChange={onThemeChange} />
      </div>
      <div className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.desktop.appearance.fontSizeAria}</strong><p>{t.desktop.appearance.fontSizeHint}</p></div>
        <SegmentedControl className="desktop-appearance-options" label={t.desktop.appearance.fontSizeAria} value={fontSize}
          options={FONT_SIZE_VALUES.map(value => {
            const { label, description } = t.desktop.fontSizeOptions[value];
            return { value, label, title: description };
          })}
          onChange={onFontSizeChange} />
      </div>
      <div className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.desktop.interfaceLanguage}</strong><p>{t.desktop.appearance.languageHint}</p></div>
        <LanguageSwitch language={language} onLanguageChange={onLanguageChange} />
      </div>
    </section>
  );
}
