import type { DesktopSkillType, SkillTask } from "@lxe/desktop-protocol";
import { isInvocableSkillName } from "@lxe/protocol/skill-references";
import type { SkillPayload } from "../../api/payloads";
import type { UiText } from "../../shared/i18n";
import { skillTypeDisplay } from "../../shared/format";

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

export const ALL_TASK_TYPES = "";
const TYPE_STORAGE_KEY = "lxe.workbench.task-type.v2";

/** Groups tasks by skill type. Within a group, skills keep catalog order and tasks keep their `agents/lxe.yaml` order. */
export function groupDirectoryTasks(
  skills: readonly Pick<SkillPayload, "name" | "type" | "tasks">[], t: UiText, catalog?: readonly DesktopSkillType[],
): DirectoryTaskGroup[] {
  const display = skillTypeDisplay(t, catalog);
  const groups = new Map<string, DirectoryTask[]>();
  for (const skill of skills) {
    if (!skill.tasks?.length || !isInvocableSkillName(skill.name)) continue;
    const type = skill.type?.trim() || "default";
    groups.set(type, [...(groups.get(type) ?? []), ...skill.tasks.map(task => ({ skill: skill.name, task }))]);
  }
  // Map keeps first-seen order, and the sort is stable, so unlisted types stay in catalog order.
  return [...groups.entries()]
    .map(([type, tasks]) => ({ type, label: display.label(type), tasks }))
    .sort((left, right) => display.compare(left.type, right.type));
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

/** Rank only tasks in the current directory. Fill unused slots across types in catalog order. */
export function quickTasks(groups: DirectoryTaskGroup[], lastRun: (skill: string, task: string) => number) {
  return groups.flatMap(group => group.tasks.map((item, index) =>
    ({ item, index, time: lastRun(item.skill, item.task.id) })))
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .slice(0, 4).map(({ item }) => item);
}

/** The type filter is remembered per device. */
export function readTaskTypeFilter(storage: Pick<Storage, "getItem"> | undefined): string {
  try {
    const saved = storage?.getItem(TYPE_STORAGE_KEY);
    if (saved != null) return saved;
    const legacy = storage?.getItem("lxe.workbench.task-type.v1");
    return legacy && legacy !== "all" ? legacy : ALL_TASK_TYPES;
  } catch { return ALL_TASK_TYPES; }
}

/** A remembered type that no installed skill has any more shows all types. */
export function resolveTaskTypeFilter(selected: string, groups: readonly DirectoryTaskGroup[]): string {
  return groups.some(group => group.type === selected) ? selected : ALL_TASK_TYPES;
}

export function storeTaskTypeFilter(storage: Pick<Storage, "setItem"> | undefined, type: string) {
  try { storage?.setItem(TYPE_STORAGE_KEY, type); } catch { /* the in-memory choice still applies */ }
}
