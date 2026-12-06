import { Fragment, type ReactNode } from "react";
import type { DashboardSection } from "./navigation";
import { Tooltip } from "./ui/tooltip";

export function NavigationRail({ items, activeSection, label, onNavigate, footer }: {
  items: Array<{ id: DashboardSection; label: string; icon: ReactNode; dividerBefore?: boolean; attention?: { label: string } }>;
  activeSection: DashboardSection;
  label: string;
  onNavigate: (section: DashboardSection) => void;
  footer: ReactNode;
}) {
  return <div className="app-navigation">
    <nav className="navigation-rail-list" aria-label={label}>
      {items.map(item => <Fragment key={item.id}>
        {item.dividerBefore && <hr className="navigation-rail-divider" />}
        <Tooltip placement="right" content={item.attention?.label ?? item.label}>
          <button
            type="button"
            className={`navigation-rail-button tab-${item.id}${activeSection === item.id ? " active" : ""}`}
            aria-label={item.attention?.label ?? item.label}
            aria-current={activeSection === item.id ? "page" : undefined}
            onClick={() => onNavigate(item.id)}
          >
            {item.icon}
            {item.attention && <span className="navigation-rail-indicator" aria-hidden="true" />}
          </button>
        </Tooltip>
      </Fragment>)}
    </nav>
    {footer}
  </div>;
}
