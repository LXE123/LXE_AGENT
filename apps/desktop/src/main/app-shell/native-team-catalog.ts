import { randomUUID } from "node:crypto";
import { writeFile, rename, unlink } from "node:fs/promises";
import { readTeamZip } from "@lxe/desktop-protocol/team-zip";
import {
  parseTeamInstallTicket, teamTagKey, validTeamSkillId, validTeamVersion, TEAM_CATALOG_REUSE_MS,
  type TeamSkillFile, type TeamSkillDetail, type TeamCatalogPage, type TeamCatalogQuery, type TeamCatalogSession, type TeamCatalogItem,
  type TeamDepartment, type TeamInstallResult, type TeamInstallTicket,
} from "@lxe/desktop-protocol/team-skills";
import { AccountCloudClient, type CloudAccount, type CloudFetch } from "../cloud/account-cloud-client";
import type { FeishuAccount } from "../feishu-account";
import { CloudHttpError } from "../cloud/cloud-errors";

type Release = Pick<TeamCatalogItem, "id" | "version">;
type CatalogResponse = Omit<TeamCatalogPage, "installed" | "navigation"> & { releaseIndex?: Release[] | null };

function catalogIndex(data: CatalogResponse) {
  const releases = data.releaseIndex ?? (data.items.length === data.total ? data.items : undefined);
  if (!releases) return;
  check(Array.isArray(releases) && releases.length === data.total);
  const versions = new Map<string, string>();
  for (const entry of releases) {
    check(validTeamSkillId(entry?.id) && validTeamVersion(entry.version) && !versions.has(entry.id));
    versions.set(entry.id, entry.version);
  }
  check(data.items.every(row => versions.get(row.id) === row.version));
  const departments = data.departments.map(row => {
    check(count(row.count));
    return { ...department(row), count: row.count };
  });
  return { versions, departments };
}

function projectPage(directory: Omit<TeamCatalogPage, "installed">, installed: Record<string, string>): TeamCatalogPage {
  const visible = directory.items.flatMap(({ id }) => installed[id] ? [[id, installed[id]]] : []);
  return { ...directory, installed: Object.fromEntries(visible) };
}

type Host = {
  versions(ids: string[]): Promise<Record<string, string>>;
  install(ticket: TeamInstallTicket, replaceLocalName?: string): Promise<TeamInstallResult>;
  confirmOverwrite(name: string): Promise<boolean>;
};
type Account = CloudAccount & Pick<FeishuAccount, "onDidChange" | "onProfileDidChange" | "teamSkillCatalog" | "refreshProfile">;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid team catalog data");
}
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(s => typeof s === "string");
const count = (v: number) => Number.isSafeInteger(v) && v >= 0;
function department({ openId, name }: TeamDepartment) {
  check(typeof openId === "string" && typeof name === "string");
  return { openId, name };
}
function card(item: TeamCatalogItem): TeamCatalogItem {
  const { id, name, displayName, description, version, tags, departments, icon, iconColor, downloadUsers, size, updatedAt, hasInputForm } = item;
  check(validTeamSkillId(id) && validTeamVersion(version) && (displayName === null || typeof displayName === "string")
    && strings([name, description, icon, iconColor, updatedAt]) && strings(tags) && Array.isArray(departments)
    && (hasInputForm === undefined || typeof hasInputForm === "boolean")
    && count(downloadUsers) && count(size) && Number.isFinite(Date.parse(updatedAt)));
  const group = item.departmentGroup;
  if (group) check(count(group.count) && (group.openId === null || typeof group.openId === "string"));
  return {
    ...(group && { departmentGroup: { openId: group.openId, count: group.count } }),
    ...(hasInputForm !== undefined && { hasInputForm }),
    id, name, displayName, description, version, tags, departments: departments.map(department), icon, iconColor, downloadUsers, size, updatedAt,
  };
}

/** No credentials, signed URLs or arbitrary upstream properties cross into the dashboard. */
export class NativeTeamCatalog {
  private readonly client: AccountCloudClient;
  private epoch = 0;
  private latestList?: AbortController;
  // Keep only the most recent complete scan. Never cache local versions, files or grants.
  private scan: undefined | {
    key: string; expires: number; directory: Omit<TeamCatalogPage, "installed">;
    index: ReturnType<typeof catalogIndex>;
  };
  private controller = new AbortController();

  constructor(private readonly account: Account, private readonly fetch: CloudFetch, private readonly previewNative = false) {
    this.client = new AccountCloudClient(account, fetch);
  }

  session(): TeamCatalogSession {
    const epoch = this.epoch;
    if (this.account.sessionMode() === "device") return { mode: "web", epoch };
    if (this.account.isExpired()) return { mode: "expired", epoch };
    const route = this.account.teamSkillCatalog();
    if (route === "native") return { mode: "account", epoch, partner: true };
    if (route === "web") return { mode: this.previewNative ? "account" : "web", epoch };
    return { mode: "unavailable", epoch };
  }

  async resolveSession(): Promise<TeamCatalogSession> {
    // Pre-upgrade profiles lack a route. Never mount a previous Miaoda login while resolving it.
    if (this.session().mode === "unavailable") await this.account.refreshProfile();
    return this.session();
  }

  watch(listener: (session: TeamCatalogSession) => void) {
    let previous = this.session();
    const update = (identityChanged: boolean) => {
      const next = this.session();
      // Miaoda has an independent login. Preserve it between two web sessions.
      if (next.mode === previous.mode && next.partner === previous.partner && (!identityChanged || next.mode === "web")) return;
      this.epoch++;
      this.scan = undefined;
      this.controller.abort();
      this.controller = new AbortController();
      previous = this.session();
      listener(previous);
    };
    const unsubscribe = this.account.onDidChange(() => update(true));
    const unsubscribeProfile = this.account.onProfileDidChange(() => update(false));
    return () => { unsubscribe(); unsubscribeProfile(); this.scan = undefined; this.controller.abort(); };
  }

  check(epoch: number) {
    if (this.epoch !== epoch || this.session().mode !== "account" || this.controller.signal.aborted)
      throw new Error("Team catalog session changed");
  }

  private async request(epoch: number, body: unknown, signal = this.controller.signal) {
    this.check(epoch);
    try {
      signal.throwIfAborted();
      const result = await this.client.teamSkills(body, signal);
      signal.throwIfAborted();
      this.check(epoch);
      return result;
    } catch (error) {
      // The upstream body may contain a signed URL. Send only the HTTP status.
      if (error instanceof CloudHttpError) {
        if (epoch === this.epoch && [401, 403, 404, 409].includes(error.httpStatus)) this.scan = undefined;
        throw new Error("Team catalog HTTP " + error.httpStatus);
      }
      throw new Error("Team catalog unavailable");
    }
  }

  async list(epoch: number, query: TeamCatalogQuery, host: Pick<Host, "versions">): Promise<TeamCatalogPage> {
    const { q, sort, department: filter, tags, page, section } = query;
    check(typeof q === "string" && q.length <= 200 && strings(tags) && tags.length <= 5
      && (filter === null || typeof filter === "string") && count(page) && page > 0 && page <= 99999
      && ["all", "installed", "updates"].includes(section)
      && ["smart", "name", "updated", "downloads"].includes(sort));
    this.check(epoch);
    this.latestList?.abort();
    this.latestList = new AbortController();
    const signal = AbortSignal.any([this.controller.signal, this.latestList.signal]);
    const localSection = section !== "all";
    const partner = this.session().partner;
    // Keep the full set of tags for each local destination, even if the previous
    // selection does not match. Tag and department changes can reuse one scan.
    const localFilters = localSection && partner;
    const departmentFilter = localFilters ? null : filter;
    const remoteTags = localFilters ? [] : tags;
    let index: ReturnType<typeof catalogIndex>;
    const load = async (page: number, navigationOnly = false) => {
      const selection = navigationOnly ? { q: "", tags: [], department: null } : { q, tags: remoteTags, department: departmentFilter };
      const data = await this.request(epoch, { action: "list", ...selection, sort, page }, signal) as CatalogResponse;
      check(data && Array.isArray(data.items) && data.items.length <= 24 && strings(data.tags)
        && count(data.total) && count(data.page) && data.page > 0 && Array.isArray(data.departments));
      if (partner && page === 1 && !selection.q && !selection.tags.length && !selection.department) {
        index = catalogIndex(data);
      }
      return { ...data, items: data.items.map(card) };
    };
    const key = JSON.stringify([epoch, q, sort, departmentFilter, [...remoteTags].sort()]);
    const cached = this.scan;
    let directory: Omit<TeamCatalogPage, "installed">;
    const reuse = localSection && !query.refresh && cached?.key === key && cached.expires > Date.now();
    if (reuse) {
      directory = cached.directory;
      index = cached.index;
    } else {
      this.scan = undefined;
      const data = await load(localSection ? 1 : page);
      const departments = data.departments.map(row => {
        check(count(row.count));
        return { ...department(row), count: row.count };
      });
      directory = { items: data.items, departments, tags: data.tags, total: data.total, page: data.page };
      if (localSection) {
        // Filter before paging. Never send the local installation list to Miaoda.
        const visible = new Map(data.items.map(item => [item.id, item]));
        for (let n = 2; n <= Math.ceil(data.total / 24); n++) {
          const next = await load(n);
          check(next.page === n && next.items.length > 0);
          for (const item of next.items) visible.set(item.id, item);
        }
        directory.items = [...visible.values()];
        if (partner && !q && !index) index = catalogIndex(directory);
      }
    }
    // A filtered refresh also refreshes the independent, catalog-wide navigation.
    if (partner && query.refresh && (q || remoteTags.length || departmentFilter || (!localSection && page !== 1))) await load(1, true);
    if (localSection && !reuse) {
      signal.throwIfAborted();
      this.check(epoch);
      this.scan = { key, directory, index, expires: Date.now() + TEAM_CATALOG_REUSE_MS };
    }
    const ids = [...new Set([...directory.items.map(item => item.id), ...index?.versions.keys() ?? []])];
    const installed: Record<string, string> = {};
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      signal.throwIfAborted();
      const local = await host.versions(batch);
      signal.throwIfAborted();
      this.check(epoch);
      for (const id of batch) if (validTeamVersion(local[id])) installed[id] = local[id]!;
    }
    this.check(epoch);
    if (index) {
      const counts = { all: index.versions.size, installed: 0, updates: 0 };
      for (const [id, version] of index.versions) {
        const local = installed[id];
        if (!local) continue;
        counts.installed++;
        if (local.localeCompare(version, "en", { numeric: true }) < 0) counts.updates++;
      }
      directory = { ...directory, navigation: { counts, departments: index.departments } };
    }
    if (!localSection) return projectPage(directory, installed);
    let items = directory.items.filter(item => {
      const local = installed[item.id];
      return local && (section === "installed" || local.localeCompare(item.version, "en", { numeric: true }) < 0);
    });
    if (localFilters) {
      const inDepartment = (item: TeamCatalogItem) => !filter || item.departments.some(d => d.openId === filter);
      const available = new Set(items.filter(inDepartment).flatMap(item => item.tags.map(teamTagKey)));
      const selected = tags.map(teamTagKey);
      if (selected.length) items = items.filter(item => {
        const keys = item.tags.map(teamTagKey);
        return selected.every(key => keys.includes(key));
      });
      const counts = new Map<string, number>();
      for (const item of items) {
        for (const { openId } of item.departments) counts.set(openId, (counts.get(openId) ?? 0) + 1);
      }
      const departments = directory.departments.map(d => ({ ...d, count: counts.get(d.openId) ?? 0 }))
        .filter(d => d.count || d.openId === filter);
      if (filter) items = items.filter(inDepartment);
      directory = { ...directory, departments, tags: directory.tags.filter(tag => available.has(teamTagKey(tag))) };
    }
    const current = Math.min(page, Math.max(1, Math.ceil(items.length / 24)));
    const slice = items.slice((current - 1) * 24, current * 24);
    return projectPage({ ...directory, items: slice, total: items.length, page: current }, installed);
  }

  async detail(epoch: number, id: string, version: string): Promise<TeamSkillDetail> {
    check(validTeamSkillId(id) && validTeamVersion(version));
    const data = await this.request(epoch, { action: "detail", id, version }) as TeamSkillDetail;
    check(data?.id === id && data.version === version && typeof data.readme === "string"
      && strings(data.files) && data.files.length <= 250 && Array.isArray(data.history));
    const history = data.history.map(entry => {
      check(validTeamVersion(entry.version) && Number.isFinite(Date.parse(entry.publishedAt))
        && count(entry.downloads) && (entry.releaseNotes == null || typeof entry.releaseNotes === "string"));
      return { version: entry.version, publishedAt: entry.publishedAt, downloads: entry.downloads, releaseNotes: entry.releaseNotes ?? null };
    });
    this.check(epoch);
    return { id, version, readme: data.readme, files: data.files, history };
  }

  async file(epoch: number, id: string, version: string, path: string): Promise<TeamSkillFile> {
    check(validTeamSkillId(id) && validTeamVersion(version) && typeof path === "string" && path.length <= 512);
    const data = await this.request(epoch, { action: "file", id, version, path }) as {
      id: string; version: string; file: TeamSkillFile;
    };
    this.check(epoch);
    check(data?.id === id && data.version === version && data.file?.path === path && count(data.file.size));
    const file = data.file;
    const { size, kind } = file;
    if (kind === "image") {
      check(/^image\/(?:gif|jpeg|webp|png|svg\+xml)$/.test(file.mediaType) && typeof file.dataBase64 === "string"
        && size <= 2 * 1024 * 1024 && file.dataBase64.length <= 2796204);
      return { path, size, kind, dataBase64: file.dataBase64, mediaType: file.mediaType };
    }
    if (kind === "text") {
      check(typeof file.content === "string" && size <= 256 * 1024 && file.content.length <= 256 * 1024);
      return { path, size, kind, content: file.content };
    }
    check(kind === "binary" || kind === "too-large");
    return { path, size, kind };
  }

  async archive(epoch: number, id: string, version: string, choose: (name: string) => Promise<string | undefined>, name?: string) {
    this.check(epoch);
    check(validTeamSkillId(id) && validTeamVersion(version));
    if (this.session().partner) throw new Error("Team catalog HTTP 403");
    const stem = typeof name === "string" && /^[\p{L}\p{N}_-]{1,100}$/u.test(name) ? name : id;
    const destination = await choose(stem + "-v" + version + ".zip");
    if (!destination) return false;
    if (!/\.zip$/i.test(destination)) throw new Error("Team catalog ZIP extension required");
    const ticket = parseTeamInstallTicket(await this.request(epoch, { action: "archive", id, version }));
    this.check(epoch);
    check(ticket.skillId === id && ticket.version === version);
    // Only the native save dialog supplies the path. Never forward desktop credentials to storage.
    const temp = destination + "." + randomUUID() + ".part";
    try {
      const response = await this.fetch(ticket.downloadUrl, {
        signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(60000)]),
        credentials: "omit", redirect: "error", cache: "no-store",
      });
      const zip = await readTeamZip(response, ticket.size, ticket.sha256);
      this.check(epoch);
      await writeFile(temp, zip, { flag: "wx", mode: 0o600 });
      this.check(epoch);
      await rename(temp, destination);
      return true;
    } catch {
      await unlink(temp).catch(() => {});
      throw new Error("Team catalog archive failed");
    }
  }

  async install(epoch: number, id: string, version: string, host: Pick<Host, "install" | "confirmOverwrite" | "versions">, installed?: string) {
    check(validTeamSkillId(id) && validTeamVersion(version));
    if (installed !== undefined) check(validTeamVersion(installed) && installed.localeCompare(version, "en", { numeric: true }) < 0);
    const grant = async () => {
      const ticket = parseTeamInstallTicket(await this.request(epoch, { action: "ticket", id, version }));
      check(ticket.skillId === id && ticket.version === version);
      check((await host.versions([id]))[id] === installed);
      this.check(epoch);
      return ticket;
    };
    const ticket = await grant();
    this.check(epoch);
    const result = await host.install(ticket);
    this.check(epoch);
    if (typeof result === "string") return true;
    if (!await host.confirmOverwrite(result.localName)) return false;
    const next = await grant();
    this.check(epoch);
    check(ticket.sha256 === next.sha256);
    const replaced = await host.install(next, result.localName);
    this.check(epoch);
    check(typeof replaced === "string");
    return true;
  }
}
