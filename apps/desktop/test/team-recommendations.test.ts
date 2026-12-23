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
  expect(result.picks[0]).not.toHaveProperty("name");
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
  expect([...first.picks, ...next.picks].map(p => p.title).sort()).toEqual(["task2", "task3", "task4", "task5", "task6"]);
  const scoped = read(1, 0);
  expect(scoped.departments[0]!.picks.map(p => p.title)).toEqual(["task5"]);
  expect(scoped.departments[0]!.nextBatch).toBe(0);
  expect(scoped.departments[1]!.nextBatch).toBeUndefined();
  expect(scoped.picks).toEqual(first.picks);
  expect(read(1000)).toEqual(first);
  expect(read(1, 50)).toEqual(first);
  expect(() => read(-1)).toThrow("Invalid team recommendations");
  expect(() => read(0, 0.5)).toThrow("Invalid team recommendations");
});

const api = TEAM_SKILLS_URL + "/api/recommendations";
const csrfHeader = "X-Suda-Csrf-Token";
const cookie = (value: string) => ({ get: async (filter: Electron.CookiesGetFilter) => {
  expect(filter).toEqual({ url: api, name: "suda-csrf-token" });
  return value ? [{ value }] : [];
} });

test("fixed Miaoda endpoint and isolated session; login, denied and network failures remain distinct", async () => {
  const read = (response: Response) => readTeamRecommendations({ cookies: cookie("current"), fetch: async (url, init) => {
    expect(url).toBe(api);
    expect(new Headers(init?.headers).get(csrfHeader)).toBe("current");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store", redirect: "manual" });
    return response;
  } }, () => false);
  expect(await read(new Response(null, { status: 302 }))).toEqual({ status: "login" });
  expect(await read(new Response(null, { status: 401 }))).toEqual({ status: "login" });
  expect(await read(new Response(null, { status: 403, headers: { "x-login-url": "/login" } }))).toEqual({ status: "login" });
  expect(await read(new Response(null, { status: 403 }))).toEqual({ status: "denied" });
  expect(await read(Response.json({ message: "Forbidden" }, { status: 403 }))).toEqual({ status: "denied" });
  expect(await read(new Response("Forbidden: no access to csrf token settings", { status: 403 }))).toEqual({ status: "denied" });
  await expect(read(new Response("sensitive upstream", { status: 503 }))).rejects.toThrow("Team recommendations HTTP 503");
  const result = await read(Response.json({ mine: [], departments, skills: [] }));
  expect(result.status).toBe("ready");
  expect(teamDestinationUrl("recommendations")).toBe(TEAM_SKILLS_URL + "/recommendations");
  expect(teamDestinationUrl("skill:" + skill(1, []).id)).toBe(TEAM_SKILLS_URL + "/contributions/" + skill(1, []).id);
  expect(teamDestinationUrl("skill:../admin")).toBeUndefined();
});

test("missing cookie opens only the fixed library document and rechecks the same session", async () => {
  for (const [http, expected] of [[302, "login"], [401, "login"], [403, "denied"], [200, "csrf"]] as const) {
    const result = await readTeamRecommendations({ cookies: cookie(""), fetch: async (url, init) => {
      expect(url).toBe(TEAM_SKILLS_URL);
      expect(init).toMatchObject({ credentials: "include", cache: "no-store", redirect: "manual" });
      expect(new Headers(init?.headers).has(csrfHeader)).toBe(false);
      return new Response(null, { status: http });
    } }, () => false);
    expect(result).toEqual({ status: expected });
  }
});

test("invalid cookie content never reaches the request or the dashboard", async () => {
  const result = await readTeamRecommendations({
    cookies: cookie("malformed\r\nvalue"), fetch: async () => { throw new Error("unexpected fetch"); },
  }, () => false);
  expect(result).toEqual({ status: "csrf" });
});

test("only Miaoda CSRF failures refresh the cookie and retry once within the original timeout", async () => {
  for (const message of ["not found in cookie", "not found in header", "not match"]) {
    const requests: Array<[string, string | null]> = [];
    let token = "old";
    let signal: AbortSignal | null | undefined;
    const result = await readTeamRecommendations({
      cookies: { get: filter => cookie(token).get(filter) },
      fetch: async (url, init) => {
        signal ??= init?.signal;
        expect(signal).toBeDefined();
        expect(init?.signal).toBe(signal);
        expect(init?.redirect).toBe("manual");
        requests.push([String(url), new Headers(init?.headers).get(csrfHeader)]);
        if (url === TEAM_SKILLS_URL) {
          token = "new";
          return new Response("<html/>");
        }
        if (token === "new" && message === "not match") return Response.json({ mine: [], departments, skills: [] });
        return new Response("Forbidden，csrf token " + message + ".", { status: 403 });
      },
    }, () => false);
    expect(result.status).toBe(message === "not match" ? "ready" : "csrf");
    expect(requests).toEqual([[api, "old"], [TEAM_SKILLS_URL, null], [api, "new"]]);
    expect(result).not.toHaveProperty("token");
  }
});

test("one eligible pin survives rotation, department switches reselect it and featured picks never duplicate it", () => {
  const place = (position: number, ids: string[] | null, kind = "pin", expiresAt: number | null = null) =>
    ({ position, departments: ids, kind, expiresAt, reason: "Team pick" });
  const future = Date.now() + 30_000;
  const data = { departments, mine: ["a", "b"], skills: [
    { ...skill(1, []), rules: [], name: "linkfox-report", spotlights: [place(0, null)] },
    { ...skill(2, []), rules: [], spotlights: [place(1, ["a"], "pin", future), place(1, ["a"], "featured")] },
    { ...skill(3, []), rules: [], spotlights: [place(2, ["b"])] },
    { ...skill(4, ["a"]), spotlights: [place(3, null, "featured")] },
    { ...skill(5, ["b"]), spotlights: [place(-1, ["sales"]), place(-2, ["b"], "pin", 1)] },
    skill(6, ["a"]), skill(7, ["a"]),
  ] };
  const read = (batch: number, allowed = false) => {
    const result = homeRecommendations(data, allowed, batch);
    if (result.status !== "ready") throw new Error("Not ready");
    return result;
  };
  const first = read(0);
  expect(first.picks.map(p => p.title)).toEqual(["task2", "task4", "task5"]);
  expect(first.picks[0]).toMatchObject({ spotlight: "pin", expiresAt: future, reason: "Team pick" });
  expect(first.picks[1]?.spotlight).toBe("featured");
  expect(first.picks[0]).not.toHaveProperty("departments");
  expect(first.picks[0]).not.toHaveProperty("position");
  expect(first.departments.map(d => d.picks[0]?.title)).toEqual(["task2", "task3"]);
  expect(read(first.nextBatch!).picks.map(p => p.title)).toEqual(["task2", "task6", "task7"]);
  expect(read(0, true).picks[0]?.title).toBe("linkfox-report");
});

test("company picks work without department rules, expired pins fall back and malformed placements fail closed", () => {
  const entry = { kind: "pin", departments: null, position: 1, reason: "Start here", expiresAt: null };
  const item = { ...skill(1, []), rules: [], spotlights: [entry] };
  expect(preview([item], []).picks[0]?.spotlight).toBe("pin");
  const former = { ...skill(5, ["a"]), spotlights: [{ ...entry, expiresAt: 1 }] };
  expect(preview([former, skill(2, ["a"])]).picks.map(p => p.title)).toEqual(["task2", "task5"]);
  expect(() => homeRecommendations({ departments, mine: [], skills: [{ ...item, spotlights: [{ ...entry, kind: "x" }] }] }, true))
    .toThrow("Invalid team recommendations");
});
