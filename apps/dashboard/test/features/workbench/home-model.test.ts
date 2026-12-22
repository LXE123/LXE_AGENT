import { expect, test } from "bun:test";
import type { HomePick, SessionPayload } from "@lxe/desktop-protocol";
import { readFavorites, recentWork, sceneGroups } from "../../../src/features/workbench/home-model";

test("automatic suggestions and an intentionally empty list remain distinct", () => {
  const read = (data: string | null) => readFavorites({ getItem: () => data }, "device");
  expect(read(null)).toBeNull();
  expect(read("[]")).toEqual([]);
  expect(() => read("{}")).toThrow();
  expect(() => read("[")).toThrow();
});

test("favorites preserve order, ignore broken records and separate tasks from chat skills", () => {
  const task = { kind: "task", skill: "report", task: "run" };
  const skill = { kind: "skill", skill: "report" };
  const prompt = { kind: "template", id: "1", text: "/report then /review", title: "Review" };
  const entries = [skill, null, { ...task, task: " " }, prompt, task, skill, { ...prompt, text: 1 }];
  expect(readFavorites({ getItem: key => key === "a" ? JSON.stringify(entries) : null }, "a")).toEqual([skill, prompt, task]);
});

test("the current department preview defines scenes and the skill order within each scene", () => {
  const pick = (name: string, scene: string): HomePick => ({
    scene, id: name, name, title: name, reason: "", department: "Design",
  });
  const [a, b, c] = [pick("draw", " Design "), pick("review", ""), pick("color", "Design")] as const;
  expect(sceneGroups([a, b, c, a])).toEqual([{ label: "Design", items: [a, c] }, { label: "review", items: [b] }]);
  expect(sceneGroups([])).toEqual([]);
});

test("resume skips empty chats and puts waiting and active work ahead of recent history", () => {
  const row = (id: string, time: number, message_count = 1) =>
    ({ session_id: id, last_active_at: time, message_count, tool_call_count: 0 } as SessionPayload);
  const sessions = [row("old", 2), row("empty", 10, 0), row("busy", 1, 0), row("new", 8),
    { ...row("blank", 9), blank: true }, row("answer", 4), row("approve", 3)];
  const rows = recentWork(sessions, {
    statuses: new Map([["busy", { session_id: "busy", state: "running", version: 1 }]]),
    waitingStates: new Map([["answer", "waiting_input"], ["approve", "waiting_approval"]]),
  });
  expect(rows.map(r => r.session.session_id)).toEqual(["answer", "approve", "busy", "new", "old"]);
});
