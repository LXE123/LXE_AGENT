import { Fragment, type ReactNode } from "react";
import type { DashboardSection, PrimarySection } from "./navigation";
import { Tooltip } from "./ui/tooltip";

type Destination<Id extends DashboardSection = DashboardSection> = {
  id: Id; label: string; icon: ReactNode; dividerBefore?: boolean; attention?: { label: string };
};

export function NavigationButton({ item, activeSection, onNavigate, sidebar = false }: {
  item: Destination;
  activeSection: DashboardSection;
  onNavigate: (section: DashboardSection) => void;
  sidebar?: boolean;
}) {
  const active = activeSection === item.id;
  const button = <button
    type="button"
    className={`${sidebar ? "sidebar-shortcut" : "navigation-rail-button"} tab-${item.id}${active ? " active" : ""}`}
    aria-label={item.attention?.label ?? item.label}
    aria-current={active ? "page" : undefined}
    onClick={() => onNavigate(item.id)}
  >
    {item.icon}
    {sidebar && item.label}
    {item.attention && <span className="navigation-rail-indicator" aria-hidden="true" />}
  </button>;
  return sidebar ? button : <Tooltip placement="right" content={item.attention?.label ?? item.label}>{button}</Tooltip>;
}

export function NavigationRail({ items, activeSection, label, onNavigate, footer }: {
  items: Destination<PrimarySection>[];
  activeSection: PrimarySection;
  label: string;
  onNavigate: (section: DashboardSection) => void;
  footer: ReactNode;
}) {
  return <div className="app-navigation">
    <nav className="navigation-rail-list" aria-label={label}>
      {items.map(item => <Fragment key={item.id}>
        {item.dividerBefore && <hr className="navigation-rail-divider" />}
        <NavigationButton item={item} activeSection={activeSection} onNavigate={onNavigate} />
      </Fragment>)}
    </nav>
    {footer}
  </div>;
}
