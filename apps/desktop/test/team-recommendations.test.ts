import { expect, test } from "bun:test";
import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { TEAM_SKILLS_URL, teamDestinationUrl } from "@lxe/desktop-protocol/team-skills";
import { canRecommendLinkFox, homeRecommendations, readTeamRecommendations } from "../src/main/app-shell/team-recommendations";

const dept = (openId: string, parentOpenId: string | null = null) => ({ openId, name: openId.toUpperCase(), parentOpenId });
const departments = [dept("a", "sales"), dept("b"), dept("sales"), dept("c")];
const skill = (rank: number, ids: string[], source = "curated") => ({
  id: "2494cc39-0bc0-475b-909a-" + String(rank).padStart(12, "0"),
  name: "task" + rank, displayName: null, source, version: "1.0.0",
  rules: [{ rank, departments: ids.map(id => dept(id)), enabled: true, includeChildren: true, level: "essential",
    scene: "Research", reason: "Compare sales", prompt: "private sample" }],
});
const preview = (skills: ReturnType<typeof skill>[], mine = ["a", "b"], allowed = false) => {
  const result = homeRecommendations({ departments, skills, mine }, allowed);
  if (result.status !== "ready") throw new Error("Not ready");
  return result;
};

test("workbench inherits opt-in parent picks and balances direct departments at equal priority", () => {
  const excluded = skill(5, ["sales"]);
  excluded.rules[0]!.includeChildren = false;
  const off = skill(6, ["a"]);
  off.rules[0]!.enabled = false;
  const result = preview([skill(1, ["a"]), skill(2, ["a"]), skill(3, ["b"]), skill(4, ["sales"]), excluded, off, skill(7, ["c"])]);
  expect(result.picks.map(p => p.title)).toEqual(["task1", "task3", "task2"]);
  expect(result.picks.map(p => p.name)).toEqual(["task1", "task3", "task2"]);
  expect(result.departments.map(d => d.picks.map(p => p.title))).toEqual([["task1", "task2", "task4"], ["task3"]]);
  expect(JSON.stringify(result)).not.toContain("private sample");
  expect(preview([skill(1, ["a"])], ["invalid"])).toEqual({ status: "ready", departments: [], picks: [] });
});

test("shared picks appear once, manual ranks first, automatic fills only after curated", () => {
  const result = preview([skill(1, ["b"], "automatic"), skill(2, ["a", "b"]), skill(3, ["a"], "manual")]);
  expect(result.picks.map(p => [p.title, p.department])).toEqual([["task3", "A"], ["task2", "B"], ["task1", "B"]]);
  expect(() => preview([{ ...skill(1, ["a"]), id: "../admin" }])).toThrow("Invalid team recommendations");
  const loop = { mine: ["a"], departments: [dept("a", "a")], skills: [] };
  expect(homeRecommendations(loop, true).status).toBe("ready");
});

test("paid picks require an explicit verified LinkFox grant before slicing", () => {
  const cloud = { permission_status: "verified", permission_verified_at: 100,
    device_context: { server_capabilities: ["linkfox"] } } as DesktopCloudState;
  expect(canRecommendLinkFox(cloud)).toBe(true);
  for (const override of [{ account_expired: true }, { permission_status: "denied" }, { permission_status: "cached" },
    { device_context: { server_capabilities: ["*"] } }, { device_context: { pending_device: {}, server_capabilities: ["linkfox"] } }]) {
    expect(canRecommendLinkFox({ ...cloud, ...override } as DesktopCloudState)).toBe(false);
  }
  const skills = [{ ...skill(1, ["a"]), name: "linkfox-aba" }, skill(2, ["a"]), skill(3, ["a"]), skill(4, ["a"])];
  expect(preview(skills).picks.map(p => p.title)).toEqual(["task2", "task3", "task4"]);
  expect(preview(skills, ["a"], true).picks[0]?.title).toBe("linkfox-aba");
});

test("home batches rotate after permission filtering and keep other departments on their first batch", () => {
  const data = { mine: ["a", "b"], departments, skills: [
    { ...skill(1, ["a"]), name: "linkfox-private" }, ...[2, 3, 4, 5].map(i => skill(i, ["a"])),
    skill(6, ["b"]), skill(7, ["c"]),
  ] };
  const read = (page: number, department = -1) => {
    const result = homeRecommendations(data, false, page, department);
    if (result.status !== "ready") throw new Error("Not ready");
    expect(JSON.stringify(result)).not.toContain("linkfox-private");
    return result;
  };
  const first = read(0);
  expect(first.nextBatch).toBe(1);
  const next = read(first.nextBatch!);
  expect(next.nextBatch).toBe(0);
  expect([...first.picks, ...next.picks].map(p => p.name).sort()).toEqual(["task2", "task3", "task4", "task5", "task6"]);
  const scoped = read(1, 0);
  expect(scoped.departments[0]!.picks.map(p => p.name)).toEqual(["task5"]);
  expect(scoped.departments[0]!.nextBatch).toBe(0);
  expect(scoped.departments[1]!.nextBatch).toBeUndefined();
  expect(scoped.picks).toEqual(first.picks);
  expect(read(1000)).toEqual(first);
  expect(read(1, 50)).toEqual(first);
  expect(() => read(-1)).toThrow("Invalid team recommendations");
  expect(() => read(0, 0.5)).toThrow("Invalid team recommendations");
});

test("fixed Miaoda endpoint and isolated session; login, denied and network failures remain distinct", async () => {
  const read = (response: Response) => readTeamRecommendations({ fetch: async (url, init) => {
    expect(url).toBe(TEAM_SKILLS_URL + "/api/recommendations");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store", redirect: "manual" });
    return response;
  } }, () => false);
  expect(await read(new Response(null, { status: 302 }))).toEqual({ status: "login" });
  expect(await read(new Response(null, { status: 401 }))).toEqual({ status: "login" });
  expect(await read(new Response(null, { status: 403 }))).toEqual({ status: "denied" });
  await expect(read(new Response("sensitive upstream", { status: 503 }))).rejects.toThrow("Team recommendations HTTP 503");
  const result = await read(Response.json({ mine: [], departments, skills: [] }));
  expect(result.status).toBe("ready");
  expect(teamDestinationUrl("recommendations")).toBe(TEAM_SKILLS_URL + "/recommendations");
  expect(teamDestinationUrl("skill:" + skill(1, []).id)).toBe(TEAM_SKILLS_URL + "/contributions/" + skill(1, []).id);
  expect(teamDestinationUrl("skill:../admin")).toBeUndefined();
});
