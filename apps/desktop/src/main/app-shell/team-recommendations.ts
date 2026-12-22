import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { TEAM_SKILLS_URL, validTeamSkillId, type HomePick, type TeamDepartment, type TeamRecommendations } from "@lxe/desktop-protocol/team-skills";

type Department = TeamDepartment & { parentOpenId: string | null };
type Rule = {
  enabled: boolean; includeChildren: boolean; departments: TeamDepartment[];
  level: "essential" | "recommended" | "advanced"; rank: number; scene: string; reason: string;
};
type Skill = {
  id: string; name: string; displayName: string | null;
  source: "curated" | "manual" | "automatic"; rules: Rule[];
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
      if (best) candidates.push(hits.filter(hit => hit.rule === best.rule && hit.distance === best.distance));
    }

    // Assign shared skills after dedicated ones. Round-robin within each priority tier.
    const counts = new Map<string, number>();
    function count(hit: Match) { return counts.get(hit.member + "/" + hit.tier) ?? 0; }
    function take(hit: Match) {
      const turn = count(hit);
      counts.set(hit.member + "/" + hit.tier, turn + 1);
      return turn;
    }
    const picks = candidates.sort((a, b) => a.length - b.length || order(a[0]!, b[0]!)).map(options => {
      const pick = options.reduce((best, hit) => count(hit) < count(best) ? hit : best);
      take(pick);
      return pick;
    });
    counts.clear();
    // Page only the already-authorized and balanced results. The renderer
    // cannot supply a department ID or extend the membership list.
    const pages = Math.ceil(picks.length / 3);
    const current = page < pages ? page : 0;
    const items: HomePick[] = picks.sort(order).map(hit => ({ hit, turn: take(hit) }))
      .sort((a, b) => a.hit.tier - b.hit.tier || a.turn - b.turn || order(a.hit, b.hit))
      .slice(current * 3, current * 3 + 3).map(({ hit: { skill, rule, member } }) => ({
        id: skill.id, name: skill.name, title: skill.displayName || skill.name, scene: rule.scene,
        reason: rule.reason, department: teams.get(member)!.name,
      }));
    return pages > 1 ? { picks: items, nextBatch: (current + 1) % pages } : { picks: items };
  }
  const departments = mine.map((id, i) => ({
    name: teams.get(id)!.name, ...preview([id], departmentIndex === i ? batch : 0),
  }));
  return { status: "ready", departments, ...preview(mine, departmentIndex === -1 ? batch : 0) };
}

export async function readTeamRecommendations(profile: Pick<Electron.Session, "fetch">, allowLinkFox: () => boolean,
  batch?: number, departmentIndex?: number): Promise<TeamRecommendations> {
  // Use the isolated Miaoda session, never the dashboard's cookies or an Agent identity.
  const response = await profile.fetch(TEAM_SKILLS_URL + "/api/recommendations", {
    credentials: "include", cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(12_000),
    headers: { Accept: "application/json" },
  });
  if (response.status === 401 || response.headers.has("x-login-url") ||
    (response.status >= 300 && response.status < 400)) return { status: "login" };
  if (response.status === 403) return { status: "denied" };
  if (!response.ok) throw new Error("Team recommendations HTTP " + response.status);
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Expected JSON from team recommendations");
  const data = await response.json().catch(() => { throw new Error("Invalid team recommendations JSON"); });
  return homeRecommendations(data, allowLinkFox(), batch, departmentIndex);
}
