import { useState, type RefObject } from "react";
import { useUiText } from "../shared/i18n";
import { BrandFamily } from "../shared/ui/brand-mark";
import { Button } from "../shared/ui/button";
import { DesktopSectionHeading } from "./settings-section-heading";
import { UpdateControl } from "./update-control";

export function DesktopAboutPanel({ headingRef, version, updateCheckRequest }: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  version?: string;
  updateCheckRequest: number;
}) {
  const t = useUiText().desktop;
  const [together, setTogether] = useState(false);
  return (
    <section className="desktop-settings-section desktop-about-panel">
      <DesktopSectionHeading headingRef={headingRef} title={t.sectionTitles.about} />
      <div className="desktop-about-family" data-setting="portrait" tabIndex={-1}>
        <Button variant="plain" aria-label={together ? t.companion.word : t.companion.group} onClick={() => setTogether(v => !v)}>
          <span className="desktop-portrait">
            <BrandFamily together={together} title={together ? t.companion.group : "LXE"} />
            <strong>LXE Agent</strong>
            <span>{together ? t.companion.word : t.companion.group}</span>
          </span>
        </Button>
      </div>
      <div className="desktop-health-card" data-setting="version" tabIndex={-1}>
        <span>{t.appVersion}</span>
        <div className="desktop-version-updates">
          <span className="desktop-version">{version ? `v${version}` : "—"}</span>
          <UpdateControl manual checkRequest={updateCheckRequest} />
        </div>
      </div>
    </section>
  );
}
