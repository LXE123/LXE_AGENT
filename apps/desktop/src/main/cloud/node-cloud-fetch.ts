import http from "node:http";
import https from "node:https";
import net from "node:net";
import { once } from "node:events";
import tls from "node:tls";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { CloudFetch } from "./account-cloud-client";

type ResolveProxy = (url: string) => Promise<string>;
const transport = (url: URL) => url.protocol === "https:" ? https : http;
const hostname = (url: URL) => url.hostname.replace(/^\[|\]$/gu, "");

// An explicit SNI name also keeps https.Agent from deriving the proxy's
// certificate identity from the target's HTTP Host header.
function tlsEndpoint(url: URL) {
  const host = hostname(url);
  return { host, servername: host.includes(":") || /^[\d.]+$/u.test(host) ? "" : host };
}

type ProxyRoute =
  | { kind: "direct" }
  | { kind: "http" | "https"; url: URL }
  | { kind: "socks5"; host: string; port: number };

class ProxyConnectError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

function trackProxyConnect(req: http.ClientRequest, reject: (error: unknown) => void, signal?: AbortSignal): void {
  let connected = false;
  req.once("socket", socket => { socket.once("connect", () => { connected = true; }); });
  req.once("error", error => reject(!connected && !signal?.aborted ? new ProxyConnectError(error) : error));
}

function parseProxyRoutes(pac: string): ProxyRoute[] {
  if (!pac.trim()) return [{ kind: "direct" }];
  const routes: ProxyRoute[] = [];
  for (const entry of pac.split(";")) {
    if (entry.trim().toUpperCase() === "DIRECT") {
      routes.push({ kind: "direct" });
      break;
    }
    const match = /^(PROXY|HTTP|HTTPS|SOCKS5)\s+(\[[\da-f:.]+\]|[\w.-]+):(\d+)$/iu.exec(entry.trim());
    if (!match) continue;
    const port = Number(match[3]);
    if (port < 1 || port > 65535) continue;
    const directive = match[1]!.toUpperCase();
    const kind = directive === "HTTPS" ? "https" : "http";
    const url = URL.parse(`${kind}://${match[2]}:${port}`);
    if (!url) continue;
    routes.push(directive === "SOCKS5" ? { kind: "socks5", host: hostname(url), port } : { kind, url });
  }
  if (routes.length) return routes;
  throw new Error(`Unsupported system proxy configuration: ${pac.replace(/[^\s;]+@/gu, "[redacted]@")}`);
}

async function resolveRoutes(url: URL, resolveProxy: ResolveProxy, signal?: AbortSignal): Promise<ProxyRoute[]> {
  // Chromium's resolver has no cancellation parameter. Abort the caller's wait
  // even if system proxy discovery is still pending.
  let abort: (() => void) | undefined;
  try {
    const resolving = Promise.resolve().then(() => resolveProxy(url.href)).then(parseProxyRoutes);
    if (!signal) return await resolving;
    return await Promise.race([resolving, new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    })]);
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

function socks5Address(target: URL): Buffer {
  const host = hostname(target);
  if (net.isIPv4(host)) return Buffer.from([1, ...host.split(".").map(Number)]);
  if (net.isIPv6(host)) {
    // URL has already canonicalized embedded IPv4 and validated the IPv6 literal.
    const [left, right] = host.split("::");
    const prefix = left ? left.split(":") : [];
    const suffix = right ? right.split(":") : [];
    const address = Buffer.alloc(17);
    address[0] = 4;
    prefix.forEach((word, i) => address.writeUInt16BE(parseInt(word, 16), 1 + 2 * i));
    suffix.forEach((word, i) => address.writeUInt16BE(parseInt(word, 16), 17 - 2 * (suffix.length - i)));
    return address;
  }
  const name = Buffer.from(host);
  if (name.length > 255) throw new Error("SOCKS5 target hostname exceeds 255 bytes");
  return Buffer.concat([Buffer.from([3, name.length]), name]);
}

async function readSocks5Bytes(socket: net.Socket, size: number): Promise<Buffer> {
  const bytes = Buffer.alloc(size);
  let offset = 0;
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    const copied = chunk.copy(bytes, offset);
    offset += copied;
    if (offset === size) {
      if (copied < chunk.length) socket.unshift(chunk.subarray(copied));
      return bytes;
    }
  }
  throw new Error("SOCKS5 proxy closed during handshake");
}

async function openSocks5Tunnel(host: string, port: number, target: URL, signal?: AbortSignal): Promise<net.Socket> {
  const address = socks5Address(target);
  const targetPort = Buffer.alloc(2);
  targetPort.writeUInt16BE(Number(target.port || (target.protocol === "https:" ? 443 : 80)));
  const socket = net.connect({ host, port, signal });
  try {
    try {
      await once(socket, "connect");
    } catch (error) {
      if (!signal?.aborted) throw new ProxyConnectError(error);
      throw error;
    }
    socket.write(Buffer.from([5, 1, 0]));
    const [version, method] = await readSocks5Bytes(socket, 2);
    if (version !== 5) throw new Error(`Invalid SOCKS5 greeting version ${version}`);
    if (method !== 0) throw new Error("SOCKS5 proxy requires unsupported authentication");
    socket.write(Buffer.concat([Buffer.from([5, 1, 0]), address, targetPort]));
    const [replyVersion, code, reserved, type] = await readSocks5Bytes(socket, 4);
    if (replyVersion !== 5 || reserved !== 0) throw new Error("Invalid SOCKS5 CONNECT reply");
    if (code !== 0) throw new Error(`SOCKS5 proxy CONNECT failed (code ${code})`);
    let addressLength: number;
    switch (type) {
      case 1: addressLength = 4; break;
      case 4: addressLength = 16; break;
      case 3: addressLength = (await readSocks5Bytes(socket, 1)).readUInt8(); break;
      default: throw new Error(`Invalid SOCKS5 reply address type ${type}`);
    }
    await readSocks5Bytes(socket, addressLength + 2);
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

function openTunnel(proxy: URL, target: URL, signal?: AbortSignal) {
  const authority = target.hostname + ":" + (target.port || "443");
  return new Promise<http.IncomingMessage["socket"]>((resolve, reject) => {
    // A CONNECT is addressed to the proxy. Origin credentials belong only to the inner request.
    const req = transport(proxy).request(proxy, { ...tlsEndpoint(proxy), method: "CONNECT", path: authority,
      agent: false, signal, setDefaultHeaders: false, headers: { Host: authority } });
    trackProxyConnect(req, reject, signal);
    req.once("connect", (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`Proxy CONNECT returned HTTP ${response.statusCode}`));
        return;
      }
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    req.end();
  });
}

function cloudResponse(message: http.IncomingMessage, method: string): Response {
  const status = message.statusCode!;
  if (status >= 300 && status < 400) throw new Error(`Cloud request rejected redirect (HTTP ${status})`);
  const headers = new Headers();
  for (let i = 0; i < message.rawHeaders.length; i += 2) {
    headers.append(message.rawHeaders[i]!, message.rawHeaders[i + 1]!);
  }
  if (method === "HEAD" || status === 204 || status === 205) {
    message.resume();
    return new Response(null, { status, headers });
  }
  const encoding = headers.get("content-encoding")?.toLowerCase();
  const decoder = encoding === "gzip" ? createGunzip() : encoding === "deflate" ? createInflate()
    : encoding === "br" ? createBrotliDecompress() : undefined;
  let stream: Readable = message;
  if (decoder) {
    // pipeline propagates read/decode errors and destroys the socket on body cancellation.
    stream = pipeline(message, decoder, () => {});
    headers.delete("content-encoding");
    headers.delete("content-length");
  }
  const chunks = stream[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await chunks.next();
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel() { stream.destroy(); },
  });
  return new Response(body, { status, headers });
}

async function sendOverRoute(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  route: ProxyRoute,
  signal?: AbortSignal,
): Promise<Response> {
  signal?.throwIfAborted();
  let destination = url;
  const request: https.RequestOptions = { method, signal, agent: false, headers: { ...headers } };
  const proxy = route.kind === "http" || route.kind === "https" ? route.url : undefined;
  const socket = route.kind === "socks5" ? await openSocks5Tunnel(route.host, route.port, url, signal)
    : proxy && url.protocol === "https:" ? await openTunnel(proxy, url, signal) : undefined;
  try {
    signal?.throwIfAborted();
    if (socket && url.protocol === "https:") {
      const agent = new https.Agent({ keepAlive: false });
      agent.createConnection = () => tls.connect({ socket, ...tlsEndpoint(url) });
      request.agent = agent;
    } else if (socket) {
      const agent = new http.Agent({ keepAlive: false });
      agent.createConnection = () => socket;
      request.agent = agent;
      request.path = url.pathname + url.search;
    } else if (proxy) {
      destination = proxy;
      request.path = url.href;
      request.headers = { ...request.headers, host: url.host };
      if (proxy.protocol === "https:") request.servername = tlsEndpoint(proxy).servername;
    }
    return await new Promise<Response>((resolve, reject) => {
      const req = transport(destination).request(destination, request, message => {
        if (socket) message.once("close", () => socket.destroy());
        try { resolve(cloudResponse(message, method)); }
        catch (error) { message.destroy(); reject(error); }
      });
      if (proxy && !socket) trackProxyConnect(req, reject, signal);
      else req.once("error", reject);
      req.end(body);
    });
  } catch (error) {
    socket?.destroy();
    throw error;
  }
}

export function createNodeCloudFetch(options: { resolveProxy?: ResolveProxy } = {}): CloudFetch {
  return async (input, init = {}) => {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("Invalid cloud request URL");
    }
    url.hash = "";
    const signal = init.signal ?? undefined;
    signal?.throwIfAborted();
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers);
    for (const name of ["origin", "sec-fetch-site", "referer", "cookie", "proxy-authorization", "host"]) headers.delete(name);
    headers.set("accept-encoding", "identity");
    const body = init.body instanceof ArrayBuffer ? new Uint8Array(init.body) : init.body ?? undefined;
    if (body !== undefined && typeof body !== "string" && !(body instanceof Uint8Array)) {
      throw new TypeError("Unsupported cloud request body");
    }
    const routes: ProxyRoute[] = options.resolveProxy
      ? await resolveRoutes(url, options.resolveProxy, signal)
      : [{ kind: "direct" }];
    const requestHeaders = Object.fromEntries(headers);
    for (let i = 0; i < routes.length; i++) {
      try {
        return await sendOverRoute(url, method, requestHeaders, body, routes[i]!, signal);
      } catch (error) {
        if (error instanceof ProxyConnectError) {
          if (!signal?.aborted && i + 1 < routes.length) continue;
          throw error.cause;
        }
        throw error;
      }
    }
    throw new Error("No cloud proxy route available");
  };
}
