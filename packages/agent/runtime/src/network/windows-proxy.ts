import { createHash } from "node:crypto";
import type { Logger } from "@lxe/core";
import { bypassesProxy, environmentRoute, isLoopback, type ProxyRoute } from "./proxy-route";
import { httpProxyUrl } from "./system-proxy";
import { queryWinHttp, type WinHttpRequest, type WinHttpSettings } from "./winhttp-client";

type Lookup = (request: WinHttpRequest, timeoutMs: number) => Promise<WinHttpSettings>;
const direct: ProxyRoute = { proxy: false, source: "direct" };
const AUTO_TIMEOUT_MS = 5_000;

// WinHTTP accepts both protocol mappings (https=host:port) and ordered PAC-style directives.
export function windowsProxyRoute(url: URL, settings: WinHttpSettings): ProxyRoute {
  if (bypassesProxy(url, (settings.bypass ?? "").split(/[;,\s]+/u))) return { proxy: false, source: "bypass" };
  if (!settings.proxy?.trim()) return direct;
  const tokens = settings.proxy.match(/(?:^|[;\s]+)((?:PROXY|HTTPS?|SOCKS(?:4|5)?)\s+[^;\s]+|[^;\s]+)/giu) ?? [];
  for (const entry of tokens) {
    const token = entry.replace(/^[;\s]+/u, "");
    if (/^direct$/iu.test(token)) return direct;
    const mapping = /^([\w]+)=(.*)$/u.exec(token);
    if (mapping && mapping[1]!.toLowerCase() + ":" !== url.protocol) continue;
    const parts = token.split(/\s+/u);
    const directive = parts.length === 2 ? parts[0]!.toLowerCase() : undefined;
    if (directive?.startsWith("socks")) continue;
    const address = mapping?.[2] ?? parts.at(-1)!;
    try {
      return { proxy: httpProxyUrl(directive === "https" && !address.includes("://") ? `https://${address}` : address), source: "system" };
    } catch { /* WinHTTP may list a supported candidate after an unsupported proxy. */ }
  }
  throw new Error(`WinHTTP returned no usable ${url.protocol} proxy in its named proxy list`);
}

type Decision = { route?: ProxyRoute; errors: string[] };

async function resolveWindows(url: URL, query: Lookup): Promise<Decision> {
  const errors: string[] = [];
  const record = (error: unknown) => errors.push(error instanceof Error ? error.message : String(error));
  try {
    const settings = await query({ kind: "settings" }, 3_000);
    const modes: Array<string | undefined> = [];
    if (settings.pacUrl) modes.push(settings.pacUrl);
    if (settings.autoDetect) modes.push(undefined);
    for (const pacUrl of modes) {
      try {
        const proxy = await query({ kind: "automatic", url: url.href, ...(pacUrl && { pacUrl }) },
          AUTO_TIMEOUT_MS / modes.length);
        return { route: windowsProxyRoute(url, proxy), errors };
      } catch (error) { record(error); }
    }
    // Auto-detection that failed with no manual configuration means "unavailable", not DIRECT.
    if (!modes.length || settings.proxy) return { route: windowsProxyRoute(url, settings), errors };
  } catch (error) { record(error); }
  return { errors };
}

export function createWindowsRouteResolver(environment: Record<string, string | undefined>, logger: Logger,
  query: Lookup = queryWinHttp, now = Date.now) {
  const cached = new Map<string, { decision: Decision; expires: number }>();
  const pending = new Map<string, Promise<Decision>>();
  const routeFor = (url: URL, decision: Decision) => decision.route ?? environmentRoute(url, environment, true) ?? direct;
  return async (destination: URL): Promise<ProxyRoute> => {
    if (isLoopback(destination)) return { proxy: false, source: "bypass" };
    const url = new URL(destination);
    url.username = url.password = url.hash = "";
    // PAC can distinguish paths and queries. Do not retain signed URLs or tokens as cache keys.
    const key = createHash("sha256").update(url.href).digest("hex");
    const entry = cached.get(key);
    if (entry && entry.expires > now()) return routeFor(url, entry.decision);
    let work = pending.get(key);
    if (!work) {
      const started = now();
      work = resolveWindows(url, query).then(decision => {
        cached.delete(key);
        if (cached.size >= 256) cached.delete(cached.keys().next().value!);
        cached.set(key, { decision, expires: now() + (decision.route ? 60_000 : 5_000) });
        if (decision.errors.length) logger.warn("windows_proxy_resolution_failed", {
          destination: url.origin, errors: decision.errors, source: routeFor(url, decision).source,
          elapsed_ms: now() - started,
        });
        return decision;
      }).finally(() => pending.delete(key));
      pending.set(key, work);
    }
    return routeFor(url, await work);
  };
}
