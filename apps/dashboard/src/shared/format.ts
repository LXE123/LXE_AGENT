import type { UiText } from "./i18n";
import type { DesktopSkillType } from "@lxe/desktop-protocol";

export function formatDate(value: number): string {
  if (!value) {
    return "-";
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value * 1000));
}

export function formatMessageTime(value: number): string {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp * 1000));
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.max(0, Number(value) || 0));
}

export function formatCompactNumber(value: number): string {
  const normalized = Math.max(0, Number(value) || 0);
  if (normalized < 1_000) return formatNumber(normalized);
  let [divisor, suffix] = normalized >= 1_000_000
    ? [1_000_000, "M"] as const
    : [1_000, "K"] as const;
  let scaled = normalized / divisor;
  if (suffix === "K" && Math.round(scaled * 10) / 10 >= 1_000) {
    divisor = 1_000_000;
    suffix = "M";
    scaled = normalized / divisor;
  }
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(scaled)}${suffix}`;
}

export function formatDuration(value: number | null | undefined): string {
  const duration = Number(value);
  if (!Number.isFinite(duration) || duration < 0) {
    return "-";
  }
  return `${duration.toFixed(duration >= 10 ? 0 : 1)}s`;
}


export function formatDurationMs(value: number): string {
  const ms = Math.max(0, Number(value) || 0);
  if (ms <= 0) {
    return "-";
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  const seconds = ms / 1000;
  return `${seconds.toFixed(seconds >= 10 ? 0 : 1)}s`;
}

export function skillTypeDisplay(t: UiText, catalog?: readonly DesktopSkillType[]) {
  const entries = new Map(catalog?.map(entry => [entry.id, entry]));
  return {
    label(id: string): string {
      const entry = entries.get(id);
      if (entry) return t.skillTypeName(entry);
      return catalog ? t.unregisteredSkillType(id) : id;
    },
    compare(left: string, right: string): number {
      const a = entries.get(left);
      const b = entries.get(right);
      if (!a || !b) return Number(Boolean(b)) - Number(Boolean(a));
      return a.sort_order - b.sort_order || (left < right ? -1 : left > right ? 1 : 0);
    },
  };
}

export function groupSkillsByType<T extends { type: string; name: string }>(
  skills: readonly T[], t: UiText, catalog?: readonly DesktopSkillType[],
) {
  const display = skillTypeDisplay(t, catalog);
  const groups = new Map<string, T[]>();
  for (const skill of skills) {
    const type = skill.type?.trim() || "default";
    const group = groups.get(type);
    if (group) group.push(skill);
    else groups.set(type, [skill]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => display.compare(left, right))
    .map(([type, items]) => ({
      type,
      label: display.label(type),
      skills: items.sort((left, right) => left.name.localeCompare(right.name)),
    }));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
