import { randomUUID } from "node:crypto";
import { redactCredentialText } from "@lxe/desktop-protocol/rpc-error";

interface Frame { id: string; loaderId: string; url: string; parentId?: string }
interface ResponseInfo { url: string; status: number; statusText: string }
interface NetworkEvent {
  frame?: Frame;
  frameId?: string;
  loaderId?: string;
  type?: string;
  requestId?: string;
  request?: { url: string; method: string };
  response?: ResponseInfo;
  redirectResponse?: ResponseInfo;
  errorText?: string;
}

interface Entry {
  rawId: string;
  loader: string;
  owner: string;
  target: string;
  summary: {
    requestId: string;
    method: string;
    url: string;
    resourceType: string;
    status?: number;
    statusText?: string;
    finished: boolean;
    errorText?: string;
    redirected?: boolean;
  };
  responseOrigin?: string | undefined;
}

const http = (value: string) => {
  const url = URL.parse(value);
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url : undefined;
};

function displayUrl(url: URL) {
  let path: string;
  try { path = decodeURIComponent(url.pathname); } catch { return; }
  if (/\/(?:auth|login|logout|sign[-_]?in|oauth2?|authorize|token|sso|callback|sessions?|password)(?:[/.;]|$)/i.test(path)) return;
  const safe = url.pathname.replace(/[a-z0-9_.~%-]{32,}/gi, "[redacted]");
  const value = redactCredentialText(url.origin + safe + (url.search ? "?[redacted]" : ""));
  return value.length > 2048 ? value.slice(0, 2048) + "… [truncated]" : value;
}

// Only summaries live here. Chromium retains response bytes in its own bounded buffer.
export class BrowserNetwork {
  private frame?: Pick<Frame, "id" | "loaderId">;
  private origin: string | undefined;
  private readonly records = new Map<string, Entry>();
  private readonly current = new Map<string, Entry>();
  private dropped = 0;

  // The initial Document request can identify the main frame before Page.enable replies.
  get mainDocument() {
    return this.frame && this.origin ? { ...this.frame, origin: this.origin } : undefined;
  }

  isPageRequest(rawId: string) {
    const entry = this.current.get(rawId);
    return !!entry && entry.loader === this.frame?.loaderId && entry.owner === this.origin && entry.target === this.origin;
  }

  clear() {
    this.records.clear();
    this.current.clear();
    this.dropped = 0;
  }

  private remove(entry: Entry) {
    this.records.delete(entry.summary.requestId);
    if (this.current.get(entry.rawId) === entry) this.current.delete(entry.rawId);
  }

  navigate(frame: Frame) {
    if (frame.parentId) return;
    const origin = http(frame.url)?.origin;
    const changed = !origin || origin !== this.origin || frame.id !== this.frame?.id;
    if (changed) this.dropped = 0;
    // The main Document arrives before frameNavigated. Keep it across the commit.
    for (const entry of this.records.values()) {
      if (entry.owner !== origin || (entry.loader !== frame.loaderId && (changed || entry.target !== origin))) this.remove(entry);
    }
    this.frame = { id: frame.id, loaderId: frame.loaderId };
    this.origin = origin;
  }

  event(method: string, params: NetworkEvent) {
    if (method === "Page.frameNavigated" && params.frame) return this.navigate(params.frame);
    const id = params.requestId;
    if (!id) return;
    const entry = this.current.get(id);
    if (method === "Network.requestWillBeSent") {
      // Chromium reuses requestId across redirects. Never resolve a previous hop to the final body.
      if (entry) {
        this.current.delete(id);
        entry.summary.finished = true;
        entry.summary.redirected = true;
        if (params.redirectResponse) entry.summary.status = params.redirectResponse.status;
      }
      const { request, frameId, loaderId, type } = params;
      if (!request || !frameId || !loaderId) return;
      const target = http(request.url);
      if (!target) return;
      const document = type === "Document";
      // A fresh guest can emit early fetches before Page.enable replies. The
      // initial getFrameTree confirms this provisional loader before any reads.
      if (!this.frame && document) this.navigate({ id: frameId, loaderId, url: request.url });
      if (frameId !== this.frame?.id) return;
      const owner = document ? target.origin : this.origin;
      if (!owner || (!document && loaderId !== this.frame.loaderId)) return;
      const url = displayUrl(target);
      if (!url) return;
      const requestId = randomUUID();
      const next: Entry = {
        rawId: id, loader: loaderId, owner, target: target.origin,
        summary: { requestId, method: request.method.slice(0, 32), url, resourceType: type ?? "Other", finished: false },
      };
      this.records.set(requestId, next);
      this.current.set(id, next);
      if (this.records.size > 500) {
        this.remove(this.records.values().next().value!);
        this.dropped++;
      }
    } else if (entry) {
      if (method === "Network.responseReceived" && params.response) {
        const response = params.response;
        entry.responseOrigin = http(response.url)?.origin;
        entry.summary.status = response.status;
        entry.summary.statusText = redactCredentialText(response.statusText).slice(0, 128);
      } else if (method === "Network.loadingFinished") entry.summary.finished = true;
      else if (method === "Network.loadingFailed") {
        entry.summary.finished = true;
        entry.summary.errorText = redactCredentialText(params.errorText ?? "").slice(0, 512);
      }
    }
  }

  private visible(entry: Entry, origin: string) {
    return entry.owner === origin && (entry.loader === this.frame?.loaderId || entry.target === origin);
  }

  private page(pageUrl: string) {
    const origin = http(pageUrl)?.origin;
    if (!origin || origin !== this.origin) throw new Error("Network recording does not match the current page.");
    return origin;
  }

  list(pageUrl: string, { urlPattern = "", limit = 50 }: { urlPattern?: string; limit?: number }) {
    const origin = this.page(pageUrl);
    const matches = [...this.records.values()].filter(e => this.visible(e, origin) && e.summary.url.includes(urlPattern));
    const requests = matches.slice(-limit).map(e => ({
      ...e.summary, crossOrigin: e.target !== origin, earlierLoad: e.loader !== this.frame?.loaderId,
    }));
    return { requests, total: matches.length, dropped: this.dropped };
  }

  responseId(pageUrl: string, requestId: string) {
    const origin = this.page(pageUrl);
    const entry = this.records.get(requestId);
    if (!entry || !this.visible(entry, origin)) throw new Error("Unknown or expired requestId on this tab.");
    if (entry.target !== origin) throw new Error("Cross-origin requests have summaries only.");
    if (this.current.get(entry.rawId) !== entry) throw new Error("No response body for a redirected request.");
    if (!entry.summary.finished) throw new Error("Request has not finished yet.");
    if (entry.summary.errorText !== undefined) throw new Error("Request failed: " + entry.summary.errorText);
    if (entry.responseOrigin !== origin) throw new Error("No verified same-origin response for this request.");
    return entry.rawId;
  }
}

export function formatResponse({ body, base64Encoded }: { body: string; base64Encoded: boolean }) {
  if (base64Encoded) return { binary: true, byteLength: Buffer.byteLength(body, "base64") };
  const text = redactCredentialText(body);
  return { body: text.slice(0, 10000), truncated: text.length > 10000 };
}
