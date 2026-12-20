import type { RefObject } from "react";
import type { DashboardFontSize, DashboardMotion, DashboardTheme } from "../shared/appearance";
import { useUiText } from "../shared/i18n";
import { SegmentedControl } from "../shared/ui/choice";
import { setMotion, useMotionPreference } from "../shared/motion";
import { CompanionSettings } from "./companion-settings";
import { DesktopSectionHeading } from "./settings-section-heading";

const FONT_SIZE_VALUES: ReadonlyArray<DashboardFontSize> = ["small", "standard", "large"];
const THEME_VALUES: ReadonlyArray<DashboardTheme> = ["system", "light", "dark"];
const MOTION_VALUES: ReadonlyArray<DashboardMotion> = ["system", "on", "off"];

export function DesktopAppearancePanel({
  fontSize,
  headingRef,
  onFontSizeChange,
  onThemeChange,
  theme,
}: {
  fontSize: DashboardFontSize;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onFontSizeChange: (fontSize: DashboardFontSize) => void;
  onThemeChange: (theme: DashboardTheme) => void;
  theme: DashboardTheme;
}) {
  const t = useUiText();
  const motion = useMotionPreference();
  return (
    <section className="desktop-settings-section desktop-appearance-panel">
      <DesktopSectionHeading
        description={t.desktop.appearance.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.appearance}
      />
      <div data-setting="theme" className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.desktop.appearance.themeAria}</strong><p>{t.desktop.appearance.themeHint}</p></div>
        <SegmentedControl className="desktop-appearance-options" label={t.desktop.appearance.themeAria} value={theme}
          options={THEME_VALUES.map(value => {
            const { label, description } = t.desktop.themeOptions[value];
            return { value, label, title: description };
          })}
          onChange={onThemeChange} />
      </div>
      <div data-setting="font" className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.desktop.appearance.fontSizeAria}</strong><p>{t.desktop.appearance.fontSizeHint}</p></div>
        <SegmentedControl className="desktop-appearance-options" label={t.desktop.appearance.fontSizeAria} value={fontSize}
          options={FONT_SIZE_VALUES.map(value => {
            const { label, description } = t.desktop.fontSizeOptions[value];
            return { value, label, title: description };
          })}
          onChange={onFontSizeChange} />
      </div>
      <div data-setting="motion" className="desktop-setting-row">
        <div className="desktop-setting-copy">
          <strong>{t.desktop.appearance.motion}</strong>
          <p>{t.desktop.appearance.motionHint}</p>
        </div>
        <SegmentedControl className="desktop-appearance-options" label={t.desktop.appearance.motion} value={motion}
          options={MOTION_VALUES.map(value => {
            const { label, description } = t.desktop.motionOptions[value];
            return { value, label, title: description };
          })}
          onChange={setMotion} />
      </div>
      <CompanionSettings />
    </section>
  );
}
