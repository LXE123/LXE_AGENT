import type { SkillTask } from "@lxe/desktop-protocol";
import type { SkillPayload } from "../../api/payloads";
import type { UiText } from "../../shared/i18n";
import { skillTypeLabel } from "../../shared/format";

/** One skill task on the directory, with the skill it runs and the type it is grouped under. */
export interface DirectoryTask {
  skill: string;
  task: SkillTask;
}

export interface DirectoryTaskGroup {
  type: string;
  label: string;
  tasks: DirectoryTask[];
}

export const ALL_TASK_TYPES = "all";
const TYPE_STORAGE_KEY = "lxe.workbench.task-type.v1";
// Business types lead in this order; types not listed follow as first seen; untyped tasks come last.
const TYPE_ORDER = ["amazon_fba", "replenishment", "amazon_operations"];
const OTHER = "default";

/** `metadata.type` from SKILL.md, as `skills.list` reports it; `amazon_replenish` is the older spelling of replenishment. */
function taskType(skill: Pick<SkillPayload, "type">): string {
  const type = String(skill.type || "").trim();
  if (!type) return OTHER;
  return type === "amazon_replenish" ? "replenishment" : type;
}

function rank(type: string): number {
  if (type === OTHER) return Number.MAX_SAFE_INTEGER;
  const index = TYPE_ORDER.indexOf(type);
  return index >= 0 ? index : TYPE_ORDER.length;
}

/** Groups tasks by skill type. Within a group, skills keep catalog order and tasks keep their `agents/lxe.yaml` order. */
export function groupDirectoryTasks(skills: readonly Pick<SkillPayload, "name" | "type" | "tasks">[], t: UiText): DirectoryTaskGroup[] {
  const groups = new Map<string, DirectoryTask[]>();
  for (const skill of skills) {
    if (!skill.tasks?.length) continue;
    const type = taskType(skill);
    groups.set(type, [...(groups.get(type) ?? []), ...skill.tasks.map(task => ({ skill: skill.name, task }))]);
  }
  // Map keeps first-seen order, and the sort is stable, so unlisted types stay in catalog order.
  return [...groups.entries()]
    .map(([type, tasks]) => ({ type, label: type === OTHER ? t.workbenchIndex.otherTasks : skillTypeLabel(type, t), tasks }))
    .sort((left, right) => rank(left.type) - rank(right.type));
}

/** Keeps the selected type (or all of them) and the tasks whose title or summary contains every search word. */
export function filterDirectoryTasks(groups: readonly DirectoryTaskGroup[], type: string, query: string): DirectoryTaskGroup[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = ({ task }: DirectoryTask) => {
    const text = `${task.title} ${task.summary}`.toLocaleLowerCase();
    return words.every(word => text.includes(word));
  };
  return groups
    .filter(group => type === ALL_TASK_TYPES || group.type === type)
    .map(group => ({ ...group, tasks: group.tasks.filter(matches) }))
    .filter(group => group.tasks.length > 0);
}

/** The type filter is remembered per device. */
export function readTaskTypeFilter(storage: Pick<Storage, "getItem"> | undefined): string {
  try { return storage?.getItem(TYPE_STORAGE_KEY) || ALL_TASK_TYPES; } catch { return ALL_TASK_TYPES; }
}

/** A remembered type that no installed skill has any more shows all types. */
export function resolveTaskTypeFilter(selected: string, groups: readonly DirectoryTaskGroup[]): string {
  return groups.some(group => group.type === selected) ? selected : ALL_TASK_TYPES;
}

export function storeTaskTypeFilter(storage: Pick<Storage, "setItem"> | undefined, type: string) {
  try { storage?.setItem(TYPE_STORAGE_KEY, type); } catch { /* the in-memory choice still applies */ }
}
