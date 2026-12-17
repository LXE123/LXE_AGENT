import { expect, test } from "bun:test";
import { BrowserNetwork, formatResponse } from "../src/main/manual-tools/browser-network";
import { safeErrorText } from "@lxe/desktop-protocol/rpc-error";

const page = "https://www.example.com";
const frame = { id: "main", loaderId: "first", url: page };
function fixture() {
  const network = new BrowserNetwork();
  network.navigate(frame);
  const send = (requestId: string, url: string, frameId = "main") => network.event("Network.requestWillBeSent", {
    requestId, frameId, loaderId: frame.loaderId, type: "Fetch", request: { method: "GET", url },
  });
  const finish = (requestId: string, url: string) => {
    network.event("Network.responseReceived", { requestId, response: { url, status: 200, statusText: "OK" } });
    network.event("Network.loadingFinished", { requestId });
  };
  const latest = () => network.list(page, { limit: 1 }).requests[0]!.requestId;
  return { network, send, finish, latest };
}

test("network summaries are bounded per tab, filter before taking the last N, and never expose CDP ids", () => {
  const { network, send, finish, latest } = fixture();
  send("raw", page + "/first");
  const old = latest();
  finish("raw", page + "/first");
  for (let i = 1; i <= 502; i++) send("raw-" + i, page + "/query/" + i);
  const result = network.list(page, {});
  expect(result.requests).toHaveLength(50);
  expect(result.total).toBe(500);
  expect(result.dropped).toBe(3);
  expect(result.requests[0]?.url).toEndWith("/453");
  expect(JSON.stringify(result)).not.toContain("raw-");
  expect(network.list(page, { urlPattern: "/query/12", limit: 2 }).requests.map(r => r.url)).toEqual([
    page + "/query/128", page + "/query/129",
  ]);
  expect(network.list(page, { urlPattern: ".*" }).total).toBe(0);
  expect(() => network.responseId(page, old)).toThrow(/expired/);
});

test("a sibling domain, a changed scheme or port, and a mismatched response cannot yield a body", () => {
  const { network, send, finish, latest } = fixture();
  for (const target of ["https://api.example.com", "http://www.example.com", page + ":8443"]) {
    send(target, target);
    finish(target, target);
    expect(() => network.responseId(page, latest())).toThrow(/Cross-origin/);
    expect(() => network.responseId(target, latest())).toThrow(/current page/);
  }
  send("different", page + "/api");
  finish("different", "https://api.example.com");
  expect(() => network.responseId(page, latest())).toThrow(/verified/);
  send("normal", page + ":443/path");
  const id = latest();
  expect(() => network.responseId(page, id)).toThrow(/not finished/);
  finish("normal", page + "/path");
  expect(network.responseId(page, id)).toBe("normal");
  network.navigate({ ...frame, loaderId: "new" });
  expect(network.list(page, {}).requests.every(r => r.earlierLoad && !r.crossOrigin)).toBe(true);
  network.navigate({ ...frame, url: "https://api.example.com", loaderId: "third" });
  network.navigate(frame);
  expect(() => network.responseId(page, id)).toThrow(/expired/);
});

test("omit subframes and login flows, redact URLs, invalidate reused IDs even on filtered redirects", () => {
  const { network, send, latest } = fixture();
  send("sub", page, "child");
  send("unsupported", "data:text/plain,private");
  send("filtered", page + "/%6Cogin");
  send("filtered", page + "/oauth2/token");
  send("raw", "https://user:secret@www.example.com/order/" + "a".repeat(35) + "?q=hidden#private");
  const listing = network.list(page, {});
  expect(listing.total).toBe(1);
  expect(listing.requests[0]?.url).toBe(page + "/order/[redacted]?[redacted]");
  const id = latest();
  send("raw", page + "/auth");
  expect(() => network.responseId(page, id)).toThrow(/redirected/);
  send("fail", page + "/failure");
  network.event("Network.loadingFailed", { requestId: "fail", errorText: "net::ERR_FAILED token=fixture" });
  expect(() => network.responseId(page, latest())).toThrow(/net::ERR_FAILED token=\[redacted\]/);
});

test("network text is redacted before truncation, with a separate byte limit for RPC errors", () => {
  const body = JSON.stringify({ token: "secret", message: "文".repeat(12000) });
  const value = formatResponse({ body, base64Encoded: false });
  expect(value.truncated).toBe(true);
  expect(value.body?.length).toBe(10000);
  expect(value.body).not.toContain("secret");
  expect(value.body).toContain("[redacted]");
  expect(safeErrorText(body)).toEndWith("[truncated]");
  expect(Buffer.byteLength(safeErrorText(body))).toBeLessThanOrEqual(8192);
  expect(formatResponse({ body: "AA==", base64Encoded: true })).toEqual({ binary: true, byteLength: 1 });
});
