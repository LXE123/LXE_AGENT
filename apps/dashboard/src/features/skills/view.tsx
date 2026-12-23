import { useContext } from "react";
import { SkillTypeCatalogContext } from "../../shared/skill-type-catalog";
import { Inbox } from "lucide-react";
import { EmptyState } from "../../shared/ui/feedback";
import {
  BookOpen,
  ChevronDown,
  Layers3,
  PackagePlus,
  Sparkles,
  Store,
  TerminalSquare,
  Warehouse
} from "lucide-react";

import { Badge } from "../../shared/ui/badge";
import { isInvocableSkillName } from "@lxe/protocol/skill-references";
import { ICON } from "../../shared/icon-size";
import { formatNumber, groupSkillsByType } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import type { CliCommandPayload, SkillPayload } from "../../api/payloads";
import type { DetailTarget } from "../../shared/ui/detail-target";
import { useStoredExpanded } from "../../shared/ui/use-stored-expanded";
import type { UserSkillPayload } from "@lxe/desktop-protocol";
import { isManagedSkill, mergeSkillCatalog } from "./catalog";

const SKILLS_EXPANDED_STORAGE_KEY = "lxe.window.main.catalog-skills.v1";

function skillGroupIcon(type: string) {
  switch (type) {
    case "amazon_fba":
      return Warehouse;
    case "replenishment":
      return PackagePlus;
    case "amazon_operations":
      return Store;
    case "default":
      return Sparkles;
    default:
      return Layers3;
  }
}

export function SkillsView({
  skills,
  userSkills = [],
  commands,
  onOpen,
  onOpenUser,
}: {
  skills: SkillPayload[];
  userSkills?: UserSkillPayload[];
  commands: CliCommandPayload[];
  onOpen: (target: DetailTarget) => void;
  onOpenUser?: (skill: UserSkillPayload) => void;
}) {
  const t = useUiText();
  const typeCatalog = useContext(SkillTypeCatalogContext);
  const [expandedSections, setSectionExpanded] = useStoredExpanded(SKILLS_EXPANDED_STORAGE_KEY);
  const maintenanceExpanded = expandedSections.maintenance ?? false;

  const catalog = mergeSkillCatalog(skills, userSkills);
  if (!catalog.length && !commands.some(command => command.visibility === "maintenance")) {
    return <EmptyState icon={Inbox}>{t.skills.empty}</EmptyState>;
  }
  const groups = groupSkillsByType(catalog, t, typeCatalog);
  const maintenanceCommands = commands.filter((command) => command.visibility === "maintenance");
  return (
    <div className="catalog-page skills-catalog">
      <div className="toolset-stack">
        {maintenanceCommands.length ? (
          <section className="toolset-section catalog-section maintenance-section">
            <button
              aria-expanded={maintenanceExpanded}
              className="section-title-button catalog-section-toggle"
              onClick={() => setSectionExpanded("maintenance", !maintenanceExpanded)}
              type="button"
            >
              <span className="catalog-section-icon">
                <TerminalSquare size={ICON.lg} />
              </span>
              <div>
                <h2>{t.skills.maintenanceCommands}</h2>
                <p>{t.skills.maintenanceDescription}</p>
              </div>
              <span className="catalog-count">
                {t.common.countItems(formatNumber(maintenanceCommands.length), t.skills.commandUnit)}
              </span>
              <ChevronDown aria-hidden className="catalog-section-chevron" size={ICON.md} />
            </button>
            <div className={maintenanceExpanded ? "catalog-collapsible expanded" : "catalog-collapsible"}>
              <div className="catalog-collapsible-inner">
                <div className="grid-list catalog-grid">
                  {maintenanceCommands.map((command) => (
                    <article className="catalog-item maintenance-command-card" key={command.command}>
                      <div className="item-heading">
                        <div className="item-icon">
                          <TerminalSquare size={ICON.lg} />
                        </div>
                        <div>
                          <h3 className="maintenance-command-name">{command.command}</h3>
                        </div>
                      </div>
                      <p className="description">{t.skills.maintenanceNote}</p>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </section>
        ) : null}
        {groups.map((group, groupIndex) => {
          // "maintenance" is already the saved key for the command section.
          const sectionKey = group.type === "maintenance" || group.type.startsWith("type:") ? `type:${group.type}` : group.type;
          const expanded = Object.hasOwn(expandedSections, sectionKey) ? expandedSections[sectionKey] : groupIndex === 0;
          const GroupIcon = skillGroupIcon(group.type);
          return (
            <section className="toolset-section catalog-section" key={group.type}>
              <button
                className="section-title-button catalog-section-toggle"
                type="button"
                aria-expanded={expanded}
                onClick={() => setSectionExpanded(sectionKey, !expanded)}
              >
                <span className="catalog-section-icon">
                  <GroupIcon size={ICON.lg} />
                </span>
                <div>
                  <h2>{group.label}</h2>
                </div>
                <span className="catalog-count">
                  {t.common.countItems(formatNumber(group.skills.length), t.skills.itemUnit)}
                </span>
                <ChevronDown aria-hidden className="catalog-section-chevron" size={ICON.md} />
              </button>
              <div className={expanded ? "catalog-collapsible expanded" : "catalog-collapsible"}>
                <div className="catalog-collapsible-inner">
                  <div className="grid-list catalog-grid">
                    {group.skills.map((skill) => {
                      const needsRename = !isInvocableSkillName(skill.name);
                      return (
                        <button
                          className="catalog-item catalog-item-action"
                          key={isManagedSkill(skill) ? skill.id : skill.location}
                          type="button"
                          onClick={() => isManagedSkill(skill) ? onOpenUser?.(skill) : onOpen({ type: "skill", item: skill, title: skill.name })}
                        >
                          <div className="item-heading">
                            <h3 title={skill.name}>{isManagedSkill(skill) ? skill.name : t.skillDisplayName(skill.name, skill.name_zh)}</h3>
                          </div>
                          <p className="description">{skill.description}</p>
                          {needsRename || (isManagedSkill(skill) && !skill.available) || skill.source === "shared" || skill.references.length ? (
                            <div className="pill-row">
                              {needsRename ? <Badge>{t.userSkills.needsRename}</Badge> : null}
                              {isManagedSkill(skill) && !skill.available ? <Badge>{
                                !skill.enabled ? t.userSkills.disabled : t.userSkills.unavailable
                              }</Badge> : null}
                              {skill.source === "shared" ? <Badge>{t.userSkills.shared}</Badge> : null}
                              {skill.references.length ? (
                                <Badge icon={BookOpen}>
                                  {t.skills.refs(formatNumber(skill.references.length))}
                                </Badge>
                              ) : null}
                            </div>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
