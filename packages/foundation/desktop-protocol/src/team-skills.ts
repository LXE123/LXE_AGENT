export const TEAM_SKILLS_URL = "https://qcnd7w5806gy.feishuapp.com/app/app_17gftabyhpd";

const libraryAliasOrigin = "https://qcnd7w5806gy.feishu.link";
// The Miaoda FileService signs objects in this application's storage bucket.
const storageOrigin = "https://dataloom-rdqueaxi.feishucdn.com";
const storagePrefix = "/4577945282/bucket_aadk3bkqatkfw/";
export const MAX_TEAM_ZIP = (10 * 1024 + 128) * 1024;
export type TeamInstallTicket = {
  skillId: string; version: string; downloadUrl: string; expiresAt: string; size: number; sha256: string;
};

/** A version string denotes success. An unmarked namesake needs a user decision. */
export type TeamInstallResult = string | { localName: string };

/** Local user entry and content revision used for a confirmed recycle operation. */
export type TeamUninstallTarget = { id: string; version: string; name: string };

/** Only the installed skill determines the available destinations. Forms stay in the workbench. */
export type TeamUseTask = { id: string; title: string };
export type TeamUseTarget = { name: string; tasks?: TeamUseTask[]; tasksError?: string };

/** A chosen task opens its form. Without a task the dashboard writes a conversation draft. */
export type TeamUseRequest = { requestId: string; name: string; taskId?: string };

export function parseTeamInstallTicket(raw: unknown): TeamInstallTicket {
  if (!raw || typeof raw !== "object") throw new Error("无效的技能安装凭据");
  const { skillId, version, downloadUrl, expiresAt, size, sha256 } = raw as Partial<TeamInstallTicket>;
  if (!validTeamSkillId(skillId) || !validTeamVersion(version) ||
      typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || size > MAX_TEAM_ZIP ||
      typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256) ||
      typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))) throw new Error("无效的技能安装凭据");
  if (Date.parse(expiresAt) <= Date.now()) throw new Error("技能下载凭据已过期，请重新点击安装或更新");
  const url = typeof downloadUrl === "string" && downloadUrl.length <= 8192 ? URL.parse(downloadUrl) : null;
  if (!url || url.origin !== storageOrigin || url.username || url.password || url.hash ||
      !url.pathname.startsWith(storagePrefix) || url.pathname.length <= storagePrefix.length ||
      !url.searchParams.get("sign")) throw new Error("下载地址不属于团队技能库存储");
  return { skillId, version, downloadUrl: url.href, expiresAt, size, sha256 };
}
export const validTeamSkillId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id);
export const validTeamVersion = (version: unknown): version is string =>
  typeof version === "string" && /^[1-9]\d{0,12}\.\d\.\d$/.test(version);
export function isTeamSkillsPage(raw: string): boolean {
  const url = URL.parse(raw);
  const library = new URL(TEAM_SKILLS_URL);
  return !!url && !url.username && !url.password &&
    (url.origin === library.origin || url.origin === libraryAliasOrigin) &&
    (url.pathname === library.pathname || url.pathname.startsWith(library.pathname + "/"));
}

/** Only compact, department-matched summaries cross into the workbench. */
export type HomePick = {
  id: string; title: string; scene: string; reason: string; department: string;
  spotlight?: "pin" | "featured"; expiresAt?: number;
};
type HomePreview = { picks: HomePick[]; nextBatch?: number };
export type TeamRecommendations =
  | { status: "login" | "csrf" | "denied" | "unavailable" }
  | (HomePreview & { status: "ready"; departments: Array<HomePreview & { name: string }> });
export type TeamDestination = "recommendations" | `skill:${string}`;
export function teamDestinationUrl(value: unknown): string | undefined {
  if (value === "recommendations") return TEAM_SKILLS_URL + "/recommendations";
  if (typeof value === "string" && value.startsWith("skill:") && validTeamSkillId(value.slice(6)))
    return TEAM_SKILLS_URL + "/contributions/" + value.slice(6);
}

export type TeamSkillsBrowserCommand = "state" | "back" | "forward" | "reload" | { url: string };
export interface TeamSkillsBrowserState {
  url: string;
  canGoBack: boolean;
  canGoForward: boolean;
}

export type TeamCatalogSession = {
  mode: "web" | "account" | "expired" | "unavailable";
  epoch: number;
  partner?: boolean;
};
// Maximum age for reusing a local view of the current account's catalog.
export const TEAM_CATALOG_REUSE_MS = 30_000;
export const teamTagKey = (tag: string) => tag.trim().toLowerCase();

export type TeamCatalogQuery = {
  refresh?: boolean; // Bypass the desktop's in-memory scan. Never sent to the server.
  page: number; q: string; tags: string[]; section: "all" | "installed" | "updates"; department: string | null;
  sort: "smart" | "downloads" | "updated" | "name";
};
export type TeamDepartment = { openId: string; name: string };
export type TeamCatalogItem = {
  id: string; name: string; displayName: string | null; description: string; version: string;
  departmentGroup?: { openId: string | null; count: number };
  tags: string[]; departments: TeamDepartment[]; icon: string; iconColor: string;
  downloadUsers: number; size: number; updatedAt: string; hasInputForm?: boolean;
};
export type TeamCatalogNavigation = {
  counts: Record<TeamCatalogQuery["section"], number>;
  departments: (TeamDepartment & { count: number })[];
};
export type TeamCatalogPage = {
  navigation?: TeamCatalogNavigation;
  items: TeamCatalogItem[]; departments: (TeamDepartment & { count: number })[];
  tags: string[]; total: number; page: number; installed: Record<string, string>;
};
export type TeamSkillDetail = {
  id: string; version: string; readme: string; files: string[];
  history: { version: string; publishedAt: string; releaseNotes?: string | null; downloads: number }[];
};
export type TeamSkillFile = { path: string; size: number } & (
  | { kind: "text"; content: string }
  | { kind: "image"; mediaType: string; dataBase64: string }
  | { kind: "binary" | "too-large" }
);
export type TeamCatalogAction = { name?: string; action: "install" | "uninstall" | "use" | "archive"; id: string; version: string; installed?: string };
