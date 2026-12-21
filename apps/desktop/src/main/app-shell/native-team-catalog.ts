import {
  parseTeamInstallTicket, validTeamSkillId, validTeamVersion,
  type TeamCatalogPage, type TeamCatalogQuery, type TeamCatalogSession, type TeamCatalogItem,
  type TeamDepartment, type TeamInstallResult, type TeamInstallTicket,
} from "@lxe/desktop-protocol/team-skills";
import { AccountCloudClient, type CloudAccount, type CloudFetch } from "../cloud/account-cloud-client";
import { CloudHttpError } from "../cloud/cloud-errors";

type Host = {
  versions(ids: string[]): Promise<Record<string, string>>;
  install(ticket: TeamInstallTicket, replaceLocalName?: string): Promise<TeamInstallResult>;
  confirmOverwrite(name: string): Promise<boolean>;
};
type Account = CloudAccount & { onDidChange(callback: () => void): () => void };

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
  const { id, name, displayName, description, version, tags, departments, icon, iconColor, downloadUsers, size, updatedAt } = item;
  check(validTeamSkillId(id) && validTeamVersion(version) && (displayName === null || typeof displayName === "string")
    && strings([name, description, icon, iconColor, updatedAt]) && strings(tags) && Array.isArray(departments)
    && count(downloadUsers) && count(size) && Number.isFinite(Date.parse(updatedAt)));
  return { id, name, displayName, description, version, tags, departments: departments.map(department), icon, iconColor, downloadUsers, size, updatedAt };
}

/** No credentials, signed URLs or arbitrary upstream properties cross into the dashboard. */
export class NativeTeamCatalog {
  private readonly client: AccountCloudClient;
  private epoch = 0;
  private controller = new AbortController();

  constructor(private readonly account: Account, fetch: CloudFetch) {
    this.client = new AccountCloudClient(account, fetch);
  }

  session(): TeamCatalogSession {
    const mode = this.account.sessionMode();
    return { mode: mode === "account" && this.account.isExpired() ? "expired" : mode, epoch: this.epoch };
  }

  watch(listener: (session: TeamCatalogSession) => void) {
    const unsubscribe = this.account.onDidChange(() => {
      this.epoch++;
      this.controller.abort();
      this.controller = new AbortController();
      listener(this.session());
    });
    return () => { unsubscribe(); this.controller.abort(); };
  }

  check(epoch: number) {
    if (this.epoch !== epoch || this.session().mode !== "account" || this.controller.signal.aborted)
      throw new Error("Team catalog session changed");
  }

  private async request(epoch: number, body: unknown) {
    this.check(epoch);
    try {
      const result = await this.client.teamSkills(body, this.controller.signal);
      this.check(epoch);
      return result;
    } catch (error) {
      // The upstream body may contain a signed URL. Send only the HTTP status.
      if (error instanceof CloudHttpError) throw new Error("Team catalog HTTP " + error.httpStatus);
      throw new Error("Team catalog unavailable");
    }
  }

  async list(epoch: number, { q, sort, department: filter, tag, page }: TeamCatalogQuery,
    host: Pick<Host, "versions">): Promise<TeamCatalogPage> {
    check(typeof q === "string" && q.length <= 200 && (tag === null || typeof tag === "string")
      && (filter === null || typeof filter === "string") && count(page) && page > 0
      && ["smart", "name", "updated", "downloads"].includes(sort));
    const data = await this.request(epoch, { action: "list", q, tag, department: filter, sort, page }) as TeamCatalogPage;
    check(data && Array.isArray(data.items) && data.items.length <= 24 && strings(data.tags)
      && count(data.total) && count(data.page) && data.page > 0 && Array.isArray(data.departments));
    const items = data.items.map(card);
    const departments = data.departments.map(row => {
      check(count(row.count));
      return { ...department(row), count: row.count };
    });
    const installed = items.length ? await host.versions(items.map(item => item.id)) : {};
    this.check(epoch);
    return { items, installed, departments, tags: data.tags, total: data.total, page: data.page };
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
