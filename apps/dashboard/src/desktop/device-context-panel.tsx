import { EmptyState } from "../shared/ui/feedback";
import { ChevronDown } from "lucide-react";
import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { skillTypeDisplay } from "../shared/format";
import { ICON } from "../shared/icon-size";

export function CloudPermissionDetails({ cloud }: { cloud: DesktopCloudState }) {
  const text = useUiText();
  const t = text.desktop.cloud.permission;
  const context = cloud.device_context;
  const pending = context?.pending_device;
  const known = cloud.permission_verified_at > 0 && cloud.permission_status !== "denied" && !pending;
  // Presentation only: never change grants, infer permissions, or hide unknown identifiers.
  const label = (group: keyof typeof t.labels, value: string) => {
    const labels: Readonly<Record<string, string>> = t.labels[group];
    return Object.hasOwn(labels, value) ? labels[value]! : value;
  };
  const skillTypes = skillTypeDisplay(text, cloud.skill_type_catalog);
  const grantList = (group: keyof typeof t.labels, values: string[] | null | undefined, all: string) =>
    !known || values == null ? t.unknown : !values.length ? t.empty : values.map(value => value === "*" ? all : label(group, value)).join(" · ");
  const scopes = [
    [context?.skill_types, t.skills, t.allSkills, t.skillCount],
    [cloud.desktop_features, t.features, t.allFeatures, t.featureCount],
    [context?.server_capabilities, t.services, t.allServices, t.serviceCount],
    [context?.erp_actions, t.actions, t.allActions, t.actionCount],
  ] as const;
  const digest = !known ? t.unknown : scopes.map(([values, name, all, count]) => {
    if (!values?.length) return t.scopeState(name, values == null ? t.unknown : t.empty);
    return values.includes("*") ? all : count(values.length);
  }).join(" · ");
  const hasGrants = scopes.some(([values]) => values && values.length > 0);
  const direct = cloud.permission_profile === "direct" || (cloud.permission_profile === null && hasGrants);
  const authorization = !known ? t.unknown : direct ? t.directGrants
    : cloud.profile_labels[t.labelLocale] ?? cloud.permission_profile ?? t.unassigned;
  const showSkills = known || (!pending && (cloud.permission_status === "pending_verification" || cloud.permission_status === "error"));

  return <details className="desktop-cloud-permissions">
    <summary><ChevronDown size={ICON.sm} aria-hidden />{t.details}<span>{digest}</span></summary>
    <div className="device-permission-details">
      <div className="device-permission-profile"><span>{t.authorization}</span><span>{authorization}</span></div>
      <div className="device-permission-skills">
        <span className="device-permission-label">{t.skills}</span>
        {showSkills && context?.skill_types?.length ? <ul aria-label={t.skills}>
          {[...context.skill_types].sort(skillTypes.compare).map(value => <li key={value}>{value === "*" ? t.allSkills : skillTypes.label(value)}</li>)}
        </ul> : <EmptyState layout="inline">{!known || context?.skill_types == null ? t.unknown : t.empty}</EmptyState>}
      </div>
      <dl>
        <div><dt>{t.features}</dt><dd>{grantList("features", cloud.desktop_features, t.allFeatures)}</dd></div>
        <div><dt>{t.services}</dt><dd>{grantList("services", context?.server_capabilities, t.allServices)}</dd></div>
        <div><dt>{t.actions}</dt><dd>{grantList("actions", context?.erp_actions, t.allActions)}</dd></div>
      </dl>
      <p className="device-permission-checked">{t.checked} · {cloud.permission_verified_at ? new Date(cloud.permission_verified_at * 1000).toLocaleString(t.labelLocale) : t.unknown}</p>
      {cloud.permission_error ? <details className="device-permission-error">
        <summary>{t.errorDetails}</summary>
        <pre>{cloud.permission_error}</pre>
      </details> : null}
    </div>
  </details>;
}
