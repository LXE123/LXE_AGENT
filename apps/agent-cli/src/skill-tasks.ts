import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { parseSkillTasks, SKILL_TASKS_FILE, SKILL_TASKS_MAX_BYTES, type SkillTask } from "@lxe/desktop-protocol";

export type SkillTasksRead = { tasks?: SkillTask[]; tasks_error?: string };

/** Reads `<skill root>/agents/lxe.yaml`. No file means no tasks; a bad file reports why instead of failing the skill. */
export function readSkillTasks(root: string): SkillTasksRead {
  const path = join(root, ...SKILL_TASKS_FILE.split("/"));
  let size: number;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return { tasks_error: `${SKILL_TASKS_FILE} is not a file` };
    size = stat.size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    return { tasks_error: `cannot read ${SKILL_TASKS_FILE}: ${(error as Error).message}` };
  }
  if (size > SKILL_TASKS_MAX_BYTES) return { tasks_error: `${SKILL_TASKS_FILE} is larger than ${SKILL_TASKS_MAX_BYTES} bytes` };
  try {
    const tasks = parseSkillTasks(parse(readFileSync(path, "utf8")));
    return tasks.length ? { tasks } : {};
  } catch (error) {
    return { tasks_error: `${SKILL_TASKS_FILE}: ${(error as Error).message}` };
  }
}
