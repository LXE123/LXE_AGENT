import type { DesktopCloudDestination } from "@lxe/desktop-protocol";
import { CloudContextError, type CloudContextQuery } from "./cloud-context";
import { CloudHttpError, parseCloudError } from "./cloud-errors";
import type { NativeCloudClient } from "./native-cloud-client";

const MAX_RESPONSE_BYTES = 4 * 1024 ** 2;

export const ACCOUNT_EXPIRED = "飞书账号会话已失效或已被管理员停用，请重新登录或退出账号";
export const DEVICE_PORTAL_ONLY = "此网页仅支持 WireGuard 设备模式，请先退出飞书账号";

export interface CloudAccount {
  readonly serverOrigin: string;
  sessionMode(): "account" | "device";
  activeToken(): string | null;
  isExpired(): boolean;
  webRole?(): "member" | "admin";
  webDestinations?(): DesktopCloudDestination[] | undefined;
  refreshProfile?(): Promise<void>;
  markSessionExpired(expectedToken: string): void;
}

export type CloudFetch = (input: string, init?: RequestInit) => Promise<Response>;

async function readText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks).toString("utf8");
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error(`Cloud response exceeded ${MAX_RESPONSE_BYTES} bytes [truncated]`);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
}

export class AccountCloudClient implements CloudContextQuery, NativeCloudClient {
  constructor(private readonly account: CloudAccount, private readonly fetch: CloudFetch) {}

  async query(server: string, signal: AbortSignal): Promise<unknown> {
    try {
      return await this.json(server, "/api/v1/device-context", signal);
    } catch (error) {
      if (error instanceof CloudHttpError) throw new CloudContextError(error.message, error.detail.code, error.httpStatus);
      throw error;
    }
  }

  async request(server: string, path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
    const pathname = path.split("?", 1)[0]!;
    if (!/^\/api\/v1\/device-access(?:\/[a-zA-Z0-9_-]+)*$/u.test(pathname) || path.includes("#")) {
      throw new Error("Invalid account access path");
    }
    if (pathname.split("/").includes("browser-handoff")) throw new Error(DEVICE_PORTAL_ONLY);
    return this.json(server, path, signal, body);
  }

  teamSkills(body: unknown, signal: AbortSignal): Promise<unknown> {
    return this.json(this.account.serverOrigin, "/account/desktop/skills", signal, body, 30_000);
  }

  private async json(server: string, path: string, signal: AbortSignal, body?: unknown, timeout = 15_000): Promise<unknown> {
    if (server !== this.account.serverOrigin) throw new Error("Invalid account server origin");
    const token = this.account.sessionMode() === "account" && !this.account.isExpired() && this.account.activeToken();
    const denied = () => new CloudHttpError({ code: "account_session_required", diagnostic: ACCOUNT_EXPIRED,
      userMessage: undefined }, 401, ACCOUNT_EXPIRED);
    if (!token) throw denied();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
    let response: Response;
    try {
      response = await this.fetch(server + path, {
        method: body === undefined ? "GET" : "POST", redirect: "error", cache: "no-store", credentials: "omit",
        headers: { Authorization: "Bearer " + token, "X-LXE-Client": "cli", Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? null : JSON.stringify(body), signal: deadline,
      });
    } catch (error) {
      throw new CloudContextError(parseCloudError(String(error), [token]).diagnostic,
        deadline.aborted ? "cloud_context_timeout" : "cloud_connection_failed");
    }
    if (response.status === 401) {
      this.account.markSessionExpired(token);
      void response.body?.cancel().catch(() => {});
      throw denied();
    }
    const text = await readText(response).catch(error => { throw new Error(parseCloudError(String(error), [token]).diagnostic); });
    if (!response.ok) {
      const detail = parseCloudError(text.replace(/((?:api[_-]?key|token|secret|password|authorization|cookie)["']?\s*:\s*")[^"]*"/giu, '$1[redacted]"'), [token]);
      if (detail.code?.includes(token)) detail.code = undefined;
      const retry = response.status === 429 && response.headers.get("Retry-After");
      if (retry) {
        const suffix = " (Retry-After: " + parseCloudError(retry, [token]).diagnostic + ")";
        detail.diagnostic += suffix;
        if (detail.userMessage) detail.userMessage += suffix;
      }
      throw new CloudHttpError(detail, response.status, `HTTP ${response.status}: ${detail.diagnostic}`);
    }
    try { return JSON.parse(text); }
    // JSON parser diagnostics may quote plaintext credential fragments.
    catch { throw new Error("Invalid account cloud JSON response"); }
  }
}
