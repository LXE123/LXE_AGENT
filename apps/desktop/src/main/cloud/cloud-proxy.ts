import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { ACCOUNT_EXPIRED, type CloudAccount, type CloudFetch } from "./account-cloud-client";
import { parseCloudError } from "./cloud-errors";

const MAX_BODY = 8 * 1024 ** 2;
const UUID = "[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}";
const contract = new RegExp("^/api/v1/erp/contracts/" + UUID + "/download$");
const reconciliation = new RegExp("^/api/v1/erp/reconciliations/" + UUID + "$");
const postPaths = new Set([
  "/api/v1/lxeskill/command-calls", "/api/v1/agent-data/turn-usage/batches",
  "/api/v1/agent-data/media-usage/batches",
  "/api/v1/erp/purchase-batches/preview", "/api/v1/erp/purchase-batches/import",
  "/api/v1/erp/customs-declarations/preview", "/api/v1/erp/packing-snapshots/preview",
  "/api/v1/erp/packing-snapshots/confirm",
]);

function allowed(method: string | undefined, target: string): boolean {
  const raw = target.split("?", 1)[0]!;
  if (!raw.startsWith("/") || /[%](?:2f|25)|[\\#]/iu.test(raw) || target.includes("#")) return false;
  let path: string;
  try { path = decodeURIComponent(raw); } catch { return false; }
  if (/[\\?#\x00-\x1f\x7f]/u.test(path) || path.includes("//") || path.includes("..") || path.split("/").includes(".")) return false;
  if (method === "GET") return path === "/api/v1/device-context"
    || /^\/api\/v1\/data-sources\/(?:mabang|saihu)\/apis(?:\/[^/]+)?$/u.test(path)
    || /^\/api\/v1\/erp\/purchase-batches\/by-number\/[^/]+\/artifact-snapshot$/u.test(path)
    || contract.test(path) || reconciliation.test(path);
  if (method === "PUT") return path === "/api/v1/agent-data/team-skill-inventory";
  if (method !== "POST") return false;
  if (postPaths.has(path)) return true;
  const source = /^\/api\/v1\/data-sources\/(mabang|saihu)\/(.+)$/u.exec(path);
  return !!source && !/^gateway\/status(?:\/|$)/u.test(source[2]!)
    && !(source[1] === "saihu" && source[2]!.startsWith("mcp"));
}

function reject(res: ServerResponse, status: number, code: string, message = code): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", Connection: "close" });
  res.end(JSON.stringify({ detail: { code, user_message: message } }));
}

// Keep a suffix across chunks so diagnostics cannot expose a split credential.
// Latin-1 maps bytes one-to-one, including non-text error responses.
async function* redactErrorBody(chunks: AsyncIterable<Uint8Array>, secrets: string[]) {
  const retain = Math.max(...secrets.map(s => s.length)) - 1;
  let tail = "";
  for await (const chunk of chunks) {
    let data = tail + Buffer.from(chunk).toString("latin1");
    for (const secret of secrets) data = data.replaceAll(secret, "[redacted]");
    const end = Math.max(0, data.length - retain);
    if (end) yield Buffer.from(data.slice(0, end), "latin1");
    tail = data.slice(end);
  }
  if (tail) yield Buffer.from(tail, "latin1");
}

export class DesktopCloudProxy {
  private server: Server | undefined;
  private authority = "";
  private token = "";
  constructor(private readonly account: CloudAccount, private readonly fetch: CloudFetch) {}

  async start(): Promise<void> {
    if (this.server) return;
    const server = createServer((req, res) => { void this.forward(req, res); });
    const listening = once(server, "listening");
    server.listen(0, "127.0.0.1");
    await listening;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Cloud proxy listener has no port");
    this.authority = "127.0.0.1:" + address.port;
    this.rotateToken();
    this.server = server;
  }

  rotateToken(): void { this.token = randomBytes(32).toString("hex"); }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.authority = this.token = "";
    if (!server) return;
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }

  environment(mode: "account" | "device", upstreamOrigin: string): Record<string, string> {
    if (mode === "device") return {};
    if (!this.server || upstreamOrigin !== this.account.serverOrigin) throw new Error("Account proxy is unavailable");
    return { LXE_DATA_SERVER_ENABLED: "1", LXE_DATA_SERVER_URL: upstreamOrigin,
      LXE_CLOUD_PROXY_URL: "http://" + this.authority, LXE_CLOUD_PROXY_TOKEN: this.token,
      LXE_CLOUD_PROXY_UPSTREAM: upstreamOrigin };
  }

  private async forward(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const supplied = req.headers["x-lxe-proxy-token"];
    const proxyToken = this.token;
    let token: string | null = null;
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    try {
      if ("origin" in req.headers || "sec-fetch-site" in req.headers || req.headers.host !== this.authority
        || req.headers["x-lxe-client"] !== "cli" || typeof supplied !== "string" || !proxyToken
        || Buffer.byteLength(supplied) !== proxyToken.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(proxyToken))) {
        return reject(res, 403, "proxy_forbidden");
      }
      const path = req.url ?? "";
      if (!allowed(req.method, path)) return reject(res, 403, "proxy_path_forbidden");
      token = this.account.sessionMode() === "account" && !this.account.isExpired() ? this.account.activeToken() : null;
      if (!token) return reject(res, 401, "account_session_required", ACCOUNT_EXPIRED);
      if (Number(req.headers["content-length"]) > MAX_BODY) return reject(res, 413, "proxy_body_too_large");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > MAX_BODY) return reject(res, 413, "proxy_body_too_large");
        chunks.push(chunk);
      }
      if (token !== this.account.activeToken() || this.token !== proxyToken) return reject(res, 401, "account_session_required", ACCOUNT_EXPIRED);
      const headers = new Headers({ Authorization: "Bearer " + token, "X-LXE-Client": "cli" });
      for (const name of ["accept", "content-type"] as const) {
        if (req.headers[name]) headers.set(name, req.headers[name]!);
      }
      const upstream = await this.fetch(this.account.serverOrigin + path, {
        method: req.method!, headers, body: req.method === "GET" ? null : Buffer.concat(chunks),
        redirect: "error", cache: "no-store", credentials: "omit", signal: abort.signal,
      });
      if (upstream.status === 401) this.account.markSessionExpired(token);
      res.statusCode = upstream.status;
      res.setHeader("Cache-Control", "no-store");
      for (const name of ["Content-Type", "Content-Disposition", "Retry-After"]) {
        const value = upstream.headers.get(name);
        if (value) res.setHeader(name, value.replaceAll(token, "[redacted]").replaceAll(proxyToken, "[redacted]"));
      }
      if (!upstream.body) { res.end(); return; }
      if (upstream.ok) await pipeline(upstream.body, res);
      else {
        const secrets = [token, proxyToken];
        await pipeline(upstream.body, chunks => redactErrorBody(chunks, secrets), res);
      }
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      reject(res, 502, "proxy_upstream_failed", parseCloudError(String(error), [proxyToken, token ?? ""]).diagnostic);
    }
  }
}
