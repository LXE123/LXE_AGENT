import type { RefObject } from "react";
import { RotateCcw } from "lucide-react";
import type { DesktopHealth } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { Button } from "../shared/ui/button";
import { Notice } from "../shared/ui/notice";
import { DesktopSectionHeading } from "./settings-section-heading";
import { UpdateControl } from "./update-control";

export function DesktopStatusPanel({
  health,
  headingRef,
  restarting,
  updateCheckRequest,
  onRestart,
}: {
  health: DesktopHealth | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  restarting: boolean;
  updateCheckRequest: number;
  onRestart: () => void;
}) {
  const t = useUiText();
  const hasHealthError = health
    ? [health.gateway, health.agent_cli, health.lxeskill].includes("error")
    : false;
  return (
    <section className="desktop-settings-section desktop-status-panel">
      <DesktopSectionHeading
        description={t.desktop.status.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.status}
      />
      <div className="desktop-health-grid">
        <div className="desktop-health-card" data-setting="version" tabIndex={-1}>
          <span>{t.desktop.status.version}</span>
          <div className="desktop-version-updates">
            <span className="desktop-version">{health?.version ? `v${health.version}` : "—"}</span>
            <UpdateControl manual checkRequest={updateCheckRequest} />
          </div>
        </div>
        {([
          ["Gateway", health?.gateway],
          ["agent-cli", health?.agent_cli],
          ["lxeskill", health?.lxeskill],
        ] as const).map(([label, value]) => (
          <div className={`desktop-health-card state-${value ?? "stopped"}`} key={label} data-setting={label} tabIndex={-1}>
            <span>{label}</span>
            <strong><i aria-hidden="true" className="desktop-health-dot" />{t.home.componentStates[value ?? "stopped"]}</strong>
          </div>
        ))}
      </div>
      {health?.message && hasHealthError ? <Notice tone="danger">{health.message}</Notice> : null}
      <div className="desktop-maintenance-panel">
        <div className="desktop-maintenance-heading" data-setting="maintenance" tabIndex={-1}>
          <div>
            <strong>{t.desktop.status.maintenance}</strong>
            <span>{t.desktop.status.maintenanceHint}</span>
          </div>
          <Button size="lg" icon={RotateCcw} className="desktop-restart-button" disabled={restarting} onClick={onRestart}>
            {restarting ? t.desktop.status.restarting : t.desktop.status.restart}
          </Button>
        </div>
        {health ? (
          <details className="desktop-diagnostics" data-setting="directories">
            <summary>{t.desktop.status.directories}</summary>
            <dl>
              <div><dt>{t.desktop.status.resourceRoot}</dt><dd>{health.resource_root}</dd></div>
              <div><dt>{t.desktop.status.dataRoot}</dt><dd>{health.data_root}</dd></div>
              <div><dt>{t.desktop.status.workspaceRoot}</dt><dd>{health.workspace_root}</dd></div>
            </dl>
          </details>
        ) : null}
      </div>
    </section>
  );
}
