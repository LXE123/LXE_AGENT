import type { HomePick, SessionPayload, SkillPayload } from "@lxe/desktop-protocol";
import { sessionRowState, type SessionRowStatuses } from "../sessions/session-row-state";
import type { DirectoryTask } from "./task-directory";

export type Favorite =
  | { kind: "task"; skill: string; task: string }
  | { kind: "skill"; skill: string }
  | { kind: "template"; id: string; title: string; text: string };

export const taskFavorite = ({ skill, task }: DirectoryTask): Favorite => ({ kind: "task", skill, task: task.id });
export function favoriteId(f: Favorite) {
  return f.kind === "template" ? "template:" + f.id :
    f.kind === "task" ? JSON.stringify([f.skill, f.task]) : "skill:" + f.skill;
}

export function readFavorites(storage: Pick<Storage, "getItem">, key: string): Favorite[] | null {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  const items: unknown = JSON.parse(raw);
  if (!Array.isArray(items)) throw new Error("Invalid favorites");
  const valid = (value: unknown) => typeof value === "string" && !!value.trim();
  const result = new Map<string, Favorite>();
  for (const item of items) {
    if (item && (item.kind === "task" && valid(item.skill) && valid(item.task)
      || item.kind === "skill" && valid(item.skill)
      || item.kind === "template" && valid(item.id) && valid(item.title) && valid(item.text))) {
      result.set(favoriteId(item), item);
    }
  }
  return [...result.values()];
}

export function sceneGroups(picks: HomePick[]) {
  const groups = new Map<string, HomePick[]>();
  for (const pick of picks) {
    const label = pick.scene.trim() || pick.title;
    const group = groups.get(label) ?? [];
    if (!group.some(item => item.id === pick.id)) group.push(pick);
    groups.set(label, group);
  }
  return [...groups].map(([label, items]) => ({ label, items }));
}

export function recentWork(sessions: SessionPayload[], status: SessionRowStatuses) {
  const priority = ({ waitingState, runState }: ReturnType<typeof sessionRowState>) =>
    waitingState ? 0 : ["running", "queued", "stopping"].includes(runState) ? 1 : 2;
  return sessions.filter(s => !s.blank).map(session => ({ session, state: sessionRowState(session.session_id, status) }))
    .filter(({ session, state }) => session.message_count > 0 || session.tool_call_count > 0 || priority(state) < 2)
    .sort((a, b) => priority(a.state) - priority(b.state) || b.session.last_active_at - a.session.last_active_at);
}

export function skillLabel(skill: SkillPayload) {
  return skill.name_zh?.trim() || skill.name;
}
