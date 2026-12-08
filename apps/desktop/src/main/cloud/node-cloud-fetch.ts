import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { CloudFetch } from "./account-cloud-client";

type ResolveProxy = (url: string) => Promise<string>;
const transport = (url: URL) => url.protocol === "https:" ? https : http;

// An explicit SNI name also keeps https.Agent from deriving the proxy's
// certificate identity from the target's HTTP Host header.
function tlsEndpoint(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  return { host, servername: host.includes(":") || /^[\d.]+$/u.test(host) ? "" : host };
}

function parseProxy(pac: string): URL | undefined {
  for (const entry of pac.split(";")) {
    if (entry.trim().toUpperCase() === "DIRECT") return undefined;
    const match = /^(PROXY|HTTP|HTTPS)\s+(\[[\da-f:]+\]|[\w.-]+):(\d+)$/iu.exec(entry.trim());
    if (match) {
      const url = URL.parse(`${match[1]!.toUpperCase() === "HTTPS" ? "https" : "http"}://${match[2]}:${match[3]}`);
      if (url) return url;
    }
  }
  return undefined;
}

async function resolveRoute(url: URL, resolveProxy: ResolveProxy, signal?: AbortSignal): Promise<URL | undefined> {
  // Chromium's resolver has no cancellation parameter. Abort the caller's wait
  // even if system proxy discovery is still pending.
  let abort: (() => void) | undefined;
  try {
    const resolving = Promise.resolve().then(() => resolveProxy(url.href)).then(parseProxy, () => undefined);
    if (!signal) return await resolving;
    return await Promise.race([resolving, new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    })]);
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

function openTunnel(proxy: URL, target: URL, signal?: AbortSignal) {
  const authority = target.hostname + ":" + (target.port || "443");
  return new Promise<http.IncomingMessage["socket"]>((resolve, reject) => {
    // A CONNECT is addressed to the proxy. Origin credentials belong only to the inner request.
    const req = transport(proxy).request(proxy, { ...tlsEndpoint(proxy), method: "CONNECT", path: authority,
      agent: false, signal, setDefaultHeaders: false, headers: { Host: authority } });
    req.once("error", reject);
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
    const body = init.body instanceof ArrayBuffer ? new Uint8Array(init.body) : init.body;
    if (body != null && typeof body !== "string" && !(body instanceof Uint8Array)) {
      throw new TypeError("Unsupported cloud request body");
    }
    const proxy = options.resolveProxy ? await resolveRoute(url, options.resolveProxy, signal) : undefined;
    signal?.throwIfAborted();
    let destination = url;
    const request: https.RequestOptions = { method, signal, agent: false, headers: Object.fromEntries(headers) };
    const socket = proxy && url.protocol === "https:" ? await openTunnel(proxy, url, signal) : undefined;
    try {
      signal?.throwIfAborted();
      if (socket) {
        // A single-use agent must supply the tunnel, otherwise https.request opens a new connection.
        const agent = new https.Agent({ keepAlive: false });
        agent.createConnection = () => tls.connect({ socket, ...tlsEndpoint(url) });
        request.agent = agent;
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
        req.once("error", reject);
        req.end(body);
      });
    } catch (error) {
      socket?.destroy();
      throw error;
    }
  };
}
