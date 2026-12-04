import type { ReactNode } from "react";
import { ICON } from "./icon-size";

// A shared 24-unit drawing grid; motion targets are semantic parts of each glyph.
function glyph(name: string, paths: ReactNode) {
  return <svg className={`navigation-icon navigation-icon-${name}`} viewBox="0 0 24 24"
    width={ICON.lg} height={ICON.lg} fill="none" stroke="currentColor" strokeWidth="1.65"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <g className="navigation-icon-glyph">{paths}</g>
  </svg>;
}

export const navigationIcons = {
  home: glyph("home", <>
    <path d="m4 10 8-6.5 8 6.5v8.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
    <path className="navigation-icon-home-door" d="M9.5 20.5V14h5v6.5" />
  </>),
  sessions: glyph("sessions", <>
    <path d="M4 6.5A2 2 0 0 1 6 4.5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9L4 21Z" />
    <path className="navigation-icon-reply" d="M8 10.5h8" />
  </>),
  workbench: glyph("workbench", <>
    <rect x="3.5" y="8.5" width="17" height="11.5" rx="2.5" />
    <path className="navigation-icon-toolbox-handle" d="M9 8.5V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5v2" />
    <path d="M3.5 13.5h17M10.5 12.5v2h3v-2" />
  </>),
  automations: glyph("automations", <>
    <circle cx="12" cy="12" r="8.5" />
    <path className="navigation-icon-clock-hand" d="M12 7v5l3.5 2" />
  </>),
  capabilities: glyph("capabilities", <>
    <rect x="4" y="4" width="6" height="16" rx="2" />
    <rect className="navigation-icon-module" x="14" y="4" width="6" height="6" rx="2" />
    <rect x="14" y="14" width="6" height="6" rx="2" />
  </>),
  activity: glyph("activity", <>
    <path d="M5 20V13M12 20V4" />
    <path className="navigation-icon-activity-bar" d="M19 20V9" />
  </>),
  "team-skills": <svg className="navigation-icon navigation-icon-team-skills" viewBox="0 -2 64 64"
    width={ICON.lg} height={ICON.lg} fill="none" stroke="currentColor" strokeWidth="5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M8 40 32 52 56 40" />
    <path d="M8 30 32 42 56 30" />
    <path d="M32 8 56 20 32 32 8 20Z" fill="#E8683A" stroke="#E8683A" />
  </svg>,
};
