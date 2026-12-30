import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { DesktopAccountProfile, DesktopCloudDestination } from "@lxe/desktop-protocol";
import { accountCallbackPage } from "./account-callback-page";
import type { SafeStoragePort } from "./config-store/repository";

const ORIGIN = "https://www.leixiuer.com";
const CALLBACK = "/lxe/account/callback";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const WEB_DESTINATIONS: readonly DesktopCloudDestination[] = ["agent_dashboard", "erp_dashboard", "admin_dashboard"];
const randomToken = () => randomBytes(32).toString("base64url");

type StoredProfile = Omit<DesktopAccountProfile, "avatar_id"> & { avatar_url?: string; team_skill_catalog?: "web" | "native" };
const avatarId = (url: string) => createHash("sha256").update(url).digest("base64url");

function displayProfile({ avatar_url, team_skill_catalog: _catalog, ...profile }: StoredProfile): DesktopAccountProfile {
  if (avatar_url && !profile.expired && !profile.offline) return { ...profile, avatar_id: avatarId(avatar_url) };
  return profile;
}

function avatarSource(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.length > 4096) return;
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password
    || !/(^|\.)(feishucdn\.com|feishu\.cn|larksuitecdn\.com)$/.test(url.hostname)) return;
  return url.href;
}

function parseProfile(value: unknown): StoredProfile | null {
  if (!value || typeof value !== "object") return null;
  const { name, avatar_url, departments, department_sync_status, role, web_destinations, team_skill_catalog } = value as Record<string, unknown>;
  const avatar = avatarSource(avatar_url);
  if (typeof name !== "string" || !Array.isArray(departments) || !departments.every(d => typeof d === "string")
    || (department_sync_status !== "ok" && department_sync_status !== "failed")) return null;
  return {
    name, departments, department_sync_status,
    ...(team_skill_catalog === "web" || team_skill_catalog === "native" ? { team_skill_catalog } : {}),
    ...(avatar ? { avatar_url: avatar } : {}),
    ...(role === "admin" || role === "member" ? { role } : {}),
    ...(Array.isArray(web_destinations) ? { web_destinations: WEB_DESTINATIONS.filter(d => web_destinations.includes(d)) } : {}),
  };
}

type ActiveSession = { token: string; profile: StoredProfile | null };
type AccountSession = ActiveSession | { expired: true; profile: StoredProfile | null };

const expiredProfile = (profile: StoredProfile | null): DesktopAccountProfile => displayProfile({
  ...(profile ?? { name: "", departments: [], department_sync_status: "ok" }), offline: false, expired: true,
  ...(profile?.role && { role: "member" }),
  ...(profile?.web_destinations && { web_destinations: [] }),
});

export class AccountCredential {
  constructor(private readonly file: string, private readonly storage: SafeStoragePort & {
    getSelectedStorageBackend?: () => string;
  }) {}

  exists(): boolean { return existsSync(this.file); }

  read(): string | null {
    return this.readState()?.token ?? null;
  }

  readState(): ActiveSession | null {
    const session = this.readSession();
    return session && "token" in session ? session : null;
  }

  readSession(): AccountSession | null {
    let data: Buffer;
    try { data = readFileSync(this.file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const plaintext = this.storage.decryptString(data);
    if (TOKEN.test(plaintext)) return { token: plaintext, profile: null };
    let state: { expired?: unknown; token?: unknown; profile?: unknown } | null;
    try { state = JSON.parse(plaintext); } catch {
      throw new Error("无效的桌面会话，解密后的数据不是有效的 JSON。");
    }
    if (state?.expired === true && !("token" in state)) return { expired: true, profile: parseProfile(state.profile) };
    if (typeof state?.token !== "string" || !TOKEN.test(state.token)) throw new Error("无效的桌面会话，请退出后重新登录。");
    return { token: state.token, profile: parseProfile(state.profile) };
  }

  save(token: string, profile?: StoredProfile | null): void {
    this.write({ token, ...(profile ? { profile: parseProfile(profile) } : {}) });
  }

  markExpired(expectedToken?: string): boolean {
    const state = this.readState();
    if (!state || (expectedToken !== undefined && state.token !== expectedToken)) return false;
    this.write({ expired: true, profile: state.profile });
    return true;
  }

  private write(session: { token: string; profile?: StoredProfile | null } | { expired: true; profile: StoredProfile | null }): void {
    if (!this.storage.isEncryptionAvailable()
      || (process.platform === "linux" && this.storage.getSelectedStorageBackend?.() === "basic_text")) {
      throw new Error("系统安全存储不可用，无法保存登录。");
    }
    const encrypted = this.storage.encryptString(JSON.stringify(session));
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = this.file + "." + randomToken();
    try {
      writeFileSync(temp, encrypted, { mode: 0o600, flag: "wx" });
      renameSync(temp, this.file);
    } finally { rmSync(temp, { force: true }); }
  }

  clear(): void { rmSync(this.file, { force: true }); }
}

export class FeishuAccount {
  private pending: { controller: AbortController; result: Promise<DesktopAccountProfile> } | undefined;
  private profileCheck: { token: string; result: Promise<DesktopAccountProfile | null> } | undefined;

  private readonly listeners = new Set<() => void>();
  private readonly profileListeners = new Set<() => void>();
  readonly serverOrigin: string;

  constructor(private readonly credential: AccountCredential,
    private readonly openBrowser: (url: string) => Promise<void>,
    private readonly transport: (input: string, init: RequestInit) => Promise<Response> = globalThis.fetch,
    origin = ORIGIN) {
    const url = URL.parse(origin);
    this.serverOrigin = url && (url.protocol === "https:" || url.protocol === "http:") && url.href === url.origin + "/"
      ? url.origin : ORIGIN;
  }

  sessionMode(): "account" | "device" { return this.credential.exists() ? "account" : "device"; }
  teamSkillCatalog() { return this.credential.readState()?.profile?.team_skill_catalog; }
  activeToken(): string | null { return this.credential.read(); }
  isExpired(): boolean {
    try {
      const session = this.credential.readSession();
      return !!session && "expired" in session;
    } catch {
      // Keep unreadable sessions locked. current() surfaces the storage error in account settings.
      return true;
    }
  }

  onDidChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  cloudProfile(): { role: "member" | "admin"; web_destinations?: DesktopCloudDestination[]; avatar_id?: string } {
    if (this.isExpired()) return { role: "member", web_destinations: [] };
    const profile = this.credential.readState()?.profile;
    return {
      role: profile?.role ?? "member",
      ...(profile?.web_destinations && { web_destinations: profile.web_destinations }),
      ...(profile?.avatar_url && { avatar_id: avatarId(profile.avatar_url) }),
    };
  }

  onProfileDidChange(listener: () => void): () => void {
    this.profileListeners.add(listener);
    return () => this.profileListeners.delete(listener);
  }

  private notify(): void { for (const listener of this.listeners) listener(); }

  markSessionExpired(expectedToken?: string): void {
    if (this.credential.markExpired(expectedToken)) this.notify();
  }

  private request(path: string, options: RequestInit = {}): Promise<Response> {
    return this.transport(this.serverOrigin + "/account/desktop/" + path, {
      ...options, redirect: "error", cache: "no-store", credentials: "omit",
      signal: AbortSignal.timeout(15000),
    });
  }

  private async profile(token: string, cached?: StoredProfile | null): Promise<StoredProfile | null> {
    let response: Response;
    let body = "";
    try {
      response = await this.request("me", { headers: { Authorization: "Bearer " + token } });
      if (response.ok) body = await response.text();
    } catch (error) {
      if (cached) return { ...cached, offline: true };
      throw error;
    }
    if (response.status === 401) return null;
    if (!response.ok) {
      if (cached && response.status >= 500 && response.status < 600) return { ...cached, offline: true };
      throw new Error("无法读取账号资料 (HTTP " + response.status + ")");
    }
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch (cause) {
      throw new Error("服务器返回的账号资料不是有效的 JSON。", { cause });
    }
    const profile = parseProfile(data);
    if (!profile) throw new Error("服务器返回了无效的账号资料。");
    return profile;
  }

  async current(): Promise<DesktopAccountProfile | null> {
    if (this.pending) return this.pending.result;
    const state = this.credential.readSession();
    if (!state) return null;
    if ("expired" in state) return expiredProfile(state.profile);
    if (this.profileCheck?.token === state.token) return this.profileCheck.result;
    const result = this.readCurrentProfile(state).finally(() => {
      if (this.profileCheck?.result === result) this.profileCheck = undefined;
    });
    this.profileCheck = { token: state.token, result };
    return result;
  }

  async avatar(id: unknown): Promise<string | null> {
    try {
      const session = this.credential.readState();
      const source = session?.profile?.avatar_url;
      if (!session || !source || id !== avatarId(source)) return null;

      // Never use the authenticated profile request or allow redirects to a different host.
      const response = await this.transport(source, {
        credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
      });
      const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      const limit = 1024 * 1024;
      if (!response.ok || !response.body || !type || !/^image\/(png|jpeg|webp|gif|avif)$/.test(type)
        || Number(response.headers.get("content-length")) > limit) {
        await response.body?.cancel();
        return null;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > limit) return null;
        chunks.push(chunk);
      }
      const current = this.credential.readState();
      if (!size || current?.token !== session.token || current.profile?.avatar_url !== source) return null;
      return `data:${type};base64,${Buffer.concat(chunks).toString("base64")}`;
    } catch {
      // Avatars are optional. A failed download must not affect the session or expose a signed URL.
      return null;
    }
  }

  async refreshProfile(): Promise<void> {
    // Background checks are best-effort. Opening account settings still surfaces errors from current().
    await this.current().catch(() => {});
  }

  private async readCurrentProfile(state: ActiveSession): Promise<DesktopAccountProfile | null> {
    const profile = await this.profile(state.token, state.profile);
    const latest = this.credential.readSession();
    if (latest && "expired" in latest) return expiredProfile(latest.profile);
    if (latest?.token !== state.token) return null;
    if (!profile) {
      this.markSessionExpired(state.token);
      return expiredProfile(state.profile);
    }
    if (profile.offline) return displayProfile(profile);
    this.credential.save(state.token, profile);
    if (latest.profile?.team_skill_catalog !== profile.team_skill_catalog
      || latest.profile?.role !== profile.role
      || latest.profile?.avatar_url !== profile.avatar_url
      || latest.profile?.web_destinations?.join() !== profile.web_destinations?.join()) {
      for (const listener of this.profileListeners) listener();
    }
    return displayProfile({ ...profile, offline: false });
  }

  signIn(): Promise<DesktopAccountProfile> {
    if (this.pending) return this.pending.result;
    const controller = new AbortController();
    const result = this.authorize(controller.signal).finally(() => {
      if (this.pending?.controller === controller) this.pending = undefined;
    });
    this.pending = { controller, result };
    return result;
  }

  async cancel(): Promise<void> {
    const pending = this.pending;
    if (!pending) return;
    pending.controller.abort(new Error("登录已取消。"));
    await pending.result.catch(() => undefined);
  }

  private async revoke(token: string): Promise<void> {
    const response = await this.request("logout", { method: "POST", headers: { Authorization: "Bearer " + token } });
    if (!response.ok && response.status !== 401) throw new Error("撤销会话失败 (HTTP " + response.status + ")");
  }

  async signOut(): Promise<void> {
    const cancelled = this.cancel();
    let token: string | null;
    try { token = this.credential.read(); } finally { this.credential.clear(); this.notify(); }
    await cancelled;
    if (token) {
      try { await this.revoke(token); } catch (error) {
        throw new Error("本机已退出，服务端撤销未确认：" + (error instanceof Error ? error.message : String(error)).replaceAll(token, "[redacted]"));
      }
    }
  }

  private async authorize(signal: AbortSignal): Promise<DesktopAccountProfile> {
    const state = randomToken();
    const verifier = randomToken();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]);
    const server = createServer();
    server.requestTimeout = 5000;
    server.headersTimeout = 5000;
    let token: string | undefined;
    try {
      const ready = once(server, "listening", { signal: deadline });
      server.listen(0, "127.0.0.1");
      await ready;
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("本地登录端口不可用。");
      const authority = "127.0.0.1:" + address.port;
      const start = new URL("/account/desktop/start", this.serverOrigin);
      start.search = new URLSearchParams({ port: String(address.port), challenge, state }).toString();
      const code = await new Promise<string>((resolve, reject) => {
        const abort = () => reject(deadline.reason);
        deadline.addEventListener("abort", abort, { once: true });
        let received = false;
        server.on("request", (req, res) => {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Referrer-Policy", "no-referrer");
          res.setHeader("Connection", "close");
          if (req.url?.split("?", 1)[0] !== CALLBACK) { res.writeHead(404).end(); return; }
          const url = new URL(req.url, "http://127.0.0.1");
          const states = url.searchParams.getAll("state");
          const validState = states.length === 1 && TOKEN.test(states[0]!) && timingSafeEqual(Buffer.from(states[0]!), Buffer.from(state));
          if (received || req.method !== "GET" || req.headers.host !== authority || url.pathname !== CALLBACK || !validState) {
            res.writeHead(404).end(); return;
          }
          const codes = url.searchParams.getAll("code");
          const denied = url.searchParams.has("error");
          if (!denied && (codes.length !== 1 || !TOKEN.test(codes[0]!))) { res.writeHead(400).end(); return; }
          received = true;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
          res.end(accountCallbackPage(denied ? "incomplete" : "received"));
          if (!denied) { resolve(codes[0]!); return; }
          const failure = url.searchParams.get("error");
          if (failure === "access_denied") reject(new Error("飞书授权未完成。"));
          else if (failure === "feishu_tenant_mismatch") reject(new Error("请使用公司飞书账号登录。"));
          else if (failure === "account_disabled") reject(new Error("该账号已被管理员停用，请联系管理员。"));
          else reject(new Error("飞书身份验证失败，请重新登录。"));
        });
        void this.openBrowser(start.href).catch(reject);
      });
      deadline.throwIfAborted();
      const exchanged = await this.request("exchange", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, verifier }) });
      if (!exchanged.ok) throw new Error("登录交接失败 (HTTP " + exchanged.status + ")");
      const data = await exchanged.json();
      if (typeof data.access_token !== "string" || !TOKEN.test(data.access_token)) throw new Error("服务器返回了无效的桌面会话。");
      token = data.access_token as string;
      const profile = await this.profile(token);
      if (!profile) throw new Error("桌面会话已过期。");
      deadline.throwIfAborted();
      this.credential.save(token, profile);
      token = undefined;
      this.notify();
      return displayProfile({ ...profile, offline: false });
    } finally {
      server.close();
      server.closeAllConnections();
      if (token) await this.revoke(token).catch(() => undefined);
    }
  }
}
