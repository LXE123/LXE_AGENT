import { createLogger } from "@lxe/core";
import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { TEAM_SKILLS_URL, validTeamSkillId, type HomePick, type TeamDepartment, type TeamRecommendations } from "@lxe/desktop-protocol/team-skills";

type Department = TeamDepartment & { parentOpenId: string | null };
type Rule = {
  enabled: boolean; includeChildren: boolean; departments: TeamDepartment[];
  level: "essential" | "recommended" | "advanced"; rank: number; scene: string; reason: string;
};
type Spotlight = {
  kind: "pin" | "featured"; position: number; reason: string;
  departments: string[] | null; expiresAt: number | null;
};
type Skill = {
  spotlights?: Spotlight[];
  id: string; name: string; displayName: string | null;
  source: "curated" | "manual" | "automatic" | "none"; rules: Rule[];
};
type Index = { mine: string[]; departments: Department[]; skills: Skill[] };
type Match = { skill: Skill; rule: Rule; member: string; distance: number; tier: number };

const levels = { essential: 0, recommended: 1, advanced: 2 };
const byScope = (m: Match) => m.skill.source === "curated" ? m.rule.departments.length : 0;
function order(a: Match, b: Match) {
  return a.tier - b.tier || Number(b.skill.source === "manual") - Number(a.skill.source === "manual")
    || byScope(a) - byScope(b) || a.distance - b.distance || a.rule.rank - b.rule.rank
    || a.skill.name.localeCompare(b.skill.name) || a.member.localeCompare(b.member);
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid team recommendations");
}

export function canRecommendLinkFox(cloud: DesktopCloudState) {
  return !cloud.account_expired && !cloud.device_context?.pending_device &&
    cloud.permission_status === "verified" && cloud.permission_verified_at > 0 &&
    cloud.device_context?.server_capabilities?.includes("linkfox") === true;
}

/** Preview of the library's department ranking. Only the server's own memberships
 * participate, and only the final three summaries per view leave the main process. */
export function homeRecommendations(raw: unknown, allowLinkFox: boolean, batch = 0, departmentIndex = -1): TeamRecommendations {
  check(Number.isSafeInteger(batch) && batch >= 0 && Number.isSafeInteger(departmentIndex) && departmentIndex >= -1);
  const index = raw as Index;
  check(index && Array.isArray(index.mine) && Array.isArray(index.departments) && Array.isArray(index.skills));
  const teams = new Map(index.departments.map(team => {
    check(typeof team.openId === "string" && typeof team.name === "string");
    return [team.openId, { ...team, name: team.name.replace(/^LXR_/, "") || team.name }];
  }));
  const mine = [...new Set(index.mine)].filter(id => teams.has(id));
  const skills = index.skills.filter(skill => {
    check(validTeamSkillId(skill.id) && typeof skill.name === "string" &&
      (skill.displayName === null || typeof skill.displayName === "string") && Array.isArray(skill.rules));
    return allowLinkFox || !skill.name.startsWith("linkfox-");
  });

  const now = Date.now();
  function preview(ids: string[], page: number) {
    const origins = new Map<string, { member: string; distance: number }>();
    for (const member of [...ids].sort()) {
      let team = teams.get(member);
      for (let distance = 0; team && distance < (origins.get(team.openId)?.distance ?? Infinity); distance++) {
        origins.set(team.openId, { member, distance });
        team = team.parentOpenId ? teams.get(team.parentOpenId) : undefined;
      }
    }
    const candidates: Match[][] = [];
    const placements: Array<{ item: HomePick; position: number }> = [];
    for (const skill of skills) {
      const hits: Match[] = [];
      for (const rule of skill.rules) {
        if (rule.enabled !== true) continue;
        check(Array.isArray(rule.departments) && Object.hasOwn(levels, rule.level) && Number.isFinite(rule.rank)
          && typeof rule.scene === "string" && typeof rule.reason === "string");
        for (const team of rule.departments) {
          const origin = origins.get(team.openId);
          if (!origin || (origin.distance && rule.includeChildren !== true)) continue;
          hits.push({ skill, rule, ...origin, tier: skill.source === "automatic" ? 3 : levels[rule.level] });
        }
      }
      const best = hits.sort((a, b) => a.distance - b.distance || order(a, b))[0];
      // The service sends only matching direct memberships, or null for company-wide.
      // Recheck the active department locally before picking one pin across all teams.
      check(skill.spotlights === undefined || Array.isArray(skill.spotlights));
      for (const entry of skill.spotlights ?? []) {
        check(entry && (entry.kind === "pin" || entry.kind === "featured") &&
          Number.isFinite(entry.position) && typeof entry.reason === "string" &&
          (entry.expiresAt === null || Number.isSafeInteger(entry.expiresAt)) &&
          (entry.departments === null || (Array.isArray(entry.departments) && entry.departments.length > 0 &&
            entry.departments.every(id => typeof id === "string" && id.length > 0))));
        if (entry.expiresAt !== null && entry.expiresAt <= now) continue;
        const member = entry.departments?.find(id => ids.includes(id));
        if (entry.departments !== null && !member) continue;
        placements.push({ position: entry.position, item: {
          id: skill.id, title: skill.displayName || skill.name, scene: best?.rule.scene ?? "",
          reason: entry.reason, department: member ? teams.get(member)!.name : "",
          spotlight: entry.kind, ...(entry.expiresAt !== null && { expiresAt: entry.expiresAt }),
        } });
      }
      if (best) candidates.push(hits.filter(hit => hit.rule === best.rule && hit.distance === best.distance));
    }

    placements.sort((a,b) => a.position - b.position || a.item.id.localeCompare(b.item.id));
    const pin = placements.find(p => p.item.spotlight === "pin")?.item;
    const reserved = new Set(pin ? [pin.id] : []);
    const featured: HomePick[] = [];
    for (const { item } of placements) {
      if (item.spotlight !== "featured" || reserved.has(item.id)) continue;
      reserved.add(item.id);
      featured.push(item);
    }

    // Assign shared skills after dedicated ones. Round-robin within each priority tier.
    const counts = new Map<string, number>();
    function count(hit: Match) { return counts.get(hit.member + "/" + hit.tier) ?? 0; }
    function take(hit: Match) {
      const turn = count(hit);
      counts.set(hit.member + "/" + hit.tier, turn + 1);
      return turn;
    }
    const picks = candidates.filter(group => !reserved.has(group[0]!.skill.id)).sort((a, b) => a.length - b.length || order(a[0]!, b[0]!)).map(options => {
      const pick = options.reduce((best, hit) => count(hit) < count(best) ? hit : best);
      take(pick);
      return pick;
    });
    counts.clear();
    // Page only the already-authorized and balanced results. The renderer
    // cannot supply a department ID or extend the membership list.
    const regular: HomePick[] = picks.sort(order).map(hit => ({ hit, turn: take(hit) }))
      .sort((a, b) => a.hit.tier - b.hit.tier || a.turn - b.turn || order(a.hit, b.hit))
      .map(({ hit: { skill, rule, member } }) => ({
        id: skill.id, title: skill.displayName || skill.name, scene: rule.scene,
        reason: rule.reason, department: teams.get(member)!.name,
      }));
    const rotating = [...featured, ...regular];
    const size = pin ? 2 : 3;
    const pages = Math.ceil(rotating.length / size);
    const current = page < pages ? page : 0;
    const items = rotating.slice(current * size, (current + 1) * size);
    if (pin) items.unshift(pin);
    return pages > 1 ? { picks: items, nextBatch: (current + 1) % pages } : { picks: items };
  }
  const departments = mine.map((id, i) => ({
    name: teams.get(id)!.name, ...preview([id], departmentIndex === i ? batch : 0),
  }));
  return { status: "ready", departments, ...preview(mine, departmentIndex === -1 ? batch : 0) };
}

type RecommendationSession = Pick<Electron.Session, "fetch"> & {
  cookies: { get(filter: Electron.CookiesGetFilter): Promise<Pick<Electron.Cookie, "value">[]> };
};
const recommendationsUrl = TEAM_SKILLS_URL + "/api/recommendations";
const logger = createLogger("desktop.team-skills");

async function rejection(response: Response) {
  if (response.status === 401 || response.headers.has("x-login-url")
    || (response.status >= 300 && response.status < 400)) return "login";
  if (response.status !== 403) return;
  // Miaoda's CSRF middleware sends these plain-text 403s before the controller runs.
  const failure = /^Forbidden[，,]\s*(csrf token not (?:found in (?:cookie|header)|match))\.$/i.exec((await response.text()).trim());
  // Only the recognized reason is safe to log, never the headers or arbitrary response body.
  logger.warn("recommendations_forbidden", { status: response.status, reason: failure?.[1] });
  return failure ? "csrf" : "denied";
}

export async function readTeamRecommendations(profile: RecommendationSession, allowLinkFox: () => boolean,
  batch?: number, departmentIndex?: number): Promise<TeamRecommendations> {
  // Keep the token in the team library's isolated session. Never forward it on a redirect.
  const options = { credentials: "include", cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(12_000) } as const;
  const readToken = async () => (await profile.cookies.get({ url: recommendationsUrl, name: "suda-csrf-token" }))[0]?.value;
  let token = await readToken();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!token || attempt > 0) {
      // Only a document request can issue a missing cookie. No page scripts need to run.
      const page = await profile.fetch(TEAM_SKILLS_URL, { ...options, headers: { Accept: "text/html" } });
      const status = await rejection(page);
      if (status) return { status };
      await page.body?.cancel();
      if (!page.ok) throw new Error("Team library HTTP " + page.status);
      token = await readToken();
    }
    if (!token || !/^[!-~]+$/.test(token)) {
      logger.warn("recommendations_csrf_cookie_unavailable", { reason: token ? "invalid" : "missing" });
      return { status: "csrf" };
    }
    const response = await profile.fetch(recommendationsUrl, {
      ...options, headers: { Accept: "application/json", "X-Suda-Csrf-Token": token },
    });
    const status = await rejection(response);
    if (status === "csrf") continue;
    if (status) return { status };
    if (!response.ok) throw new Error("Team recommendations HTTP " + response.status);
    if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Expected JSON from team recommendations");
    const data = await response.json().catch(() => { throw new Error("Invalid team recommendations JSON"); });
    return homeRecommendations(data, allowLinkFox(), batch, departmentIndex);
  }
  return { status: "csrf" };
}
