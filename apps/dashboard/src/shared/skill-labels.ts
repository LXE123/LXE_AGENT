import labels from "../../../../config/retired-skill-labels.json";

/** Display only: callers must keep the original name for identity and requests. */
export function skillDisplayName(name: string, locale: string, displayNameZh?: string): string {
  if (locale !== "zh" && locale !== "zh-CN") return name;
  if (displayNameZh) return displayNameZh;
  return Object.hasOwn(labels, name) ? labels[name as keyof typeof labels] : name;
}
