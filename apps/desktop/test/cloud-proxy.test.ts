import { afterEach, beforeEach, expect, test } from "bun:test";
import { request } from "node:http";
import { DesktopCloudProxy } from "../src/main/cloud/cloud-proxy";
import type { CloudFetch } from "../src/main/cloud/account-cloud-client";

const origin = "https://company.test";
const path = "/api/v1/device-context";
const uuid = "00000000-0000-0000-0000-000000000001";
let mode: "account" | "device", bearer: string | null;
let proxy: DesktopCloudProxy, endpoint: URL, token: string, upstream: CloudFetch;
let expired: string[], calls: string[];

beforeEach(async () => {
  expired = []; calls = []; mode = "account"; bearer = "account-fixture";
  upstream = async () => Response.json({ ok: true });
  proxy = new DesktopCloudProxy({
    serverOrigin: origin, sessionMode: () => mode, activeToken: () => bearer, isExpired: () => !bearer,
    markSessionExpired: expected => { expired.push(expected); if (expected === bearer) bearer = null; },
  }, (url, init) => { calls.push(url); return upstream(url, init); });
  await proxy.start();
  const env = proxy.environment(mode, origin);
  endpoint = new URL(env.LXE_CLOUD_PROXY_URL!); token = env.LXE_CLOUD_PROXY_TOKEN!;
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  expect(endpoint.hostname).toBe("127.0.0.1");
  expect(env).toMatchObject({LXE_DATA_SERVER_ENABLED:"1", LXE_DATA_SERVER_URL:origin, LXE_CLOUD_PROXY_UPSTREAM:origin});
  expect(proxy.environment("device", origin)).toEqual({});
});
afterEach(async () => { await proxy.stop(); });

function send(method = "GET", target = path, headers: Record<string,string> = {}, body?: Buffer) {
  return new Promise<{status: number; bytes: Buffer; headers: Record<string, unknown>}>((resolve, reject) => {
    const req = request({ hostname: endpoint.hostname, port: endpoint.port, method, path: target, agent: false,
      headers: { "X-LXE-Client":"cli", "X-LXE-Proxy-Token":token, ...headers } }, res => {
      const chunks: Buffer[] = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve({status: res.statusCode!, bytes: Buffer.concat(chunks), headers:res.headers}));
    });
    req.on("error", reject); req.end(body);
  });
}

test("guards browser metadata, authority, token and CLI marker before forwarding", async () => {
  for (const headers of [{Origin:""}, {"Sec-Fetch-Site":"none"}, {Host:"localhost"}, {"X-LXE-Proxy-Token":""},
    {"X-LXE-Proxy-Token":"x".repeat(64)}, {"X-LXE-Client":"browser"}]) {
    expect((await send("GET", path, headers)).status).toBe(403);
  }
  expect(calls).toEqual([]);
});

test("admits public APIs only for their declared methods", async () => {
  const get = [path, ...["mabang", "saihu"].flatMap(name => ["/apis", "/apis/getOrder"].map(p => "/api/v1/data-sources/" + name + p)),
    "/api/v1/erp/purchase-batches/by-number/AB-123/artifact-snapshot", "/api/v1/erp/contracts/"+uuid+"/download",
    "/api/v1/erp/reconciliations/"+uuid];
  const post = ["/api/v1/lxeskill/command-calls", "/api/v1/agent-data/turn-usage/batches",
    "/api/v1/agent-data/media-usage/batches",
    ...["purchase-batches/preview", "purchase-batches/import", "customs-declarations/preview", "packing-snapshots/preview",
      "packing-snapshots/confirm"].map(s=>"/api/v1/erp/"+s),
    "/api/v1/data-sources/mabang/shops/list", "/api/v1/data-sources/saihu/orders/list"];
  for (const p of get) expect((await send("GET",p)).status).toBe(200);
  for (const p of post) expect((await send("POST",p)).status).toBe(200);
  for (const p of ["/account/desktop/me","/api/v1/device-access","/api/v1/device-access/llm-credential",
    "/api/v1/desktop-updates/download","/api/v1/agent-data/admin/a","/api/v1/agent-data/identity",
    "/api/v1/agent-data/multi-user/a","/api/v1/data-sources/saihu/gateway/status","/api/v1/data-sources/mabang/gateway/status",
    "/api/v1/data-sources/saihu/mcp","/api/v1/data-sources/saihu/mcp-tools", "/api/v1/data-sources/mabang/a/../b",
    "/api/v1/data-sources/mabang/a%252fstatus","/api/v1/data-sources/mabang/a%5cb","/api/v1/data-sources/saihu//a"]) {
    const r = await send("POST", p); expect(r.status).toBe(403); expect(r.bytes.toString()).toContain("proxy_path_forbidden");
  }
  expect((await send("POST",path)).status).toBe(403);
  expect((await send("DELETE",post[1])).status).toBe(403);
  expect((await send("GET","/api/v1/erp/contracts/not-a-uuid/download")).status).toBe(403);
  const inventory = "/api/v1/agent-data/team-skill-inventory";
  expect((await send("PUT", inventory)).status).toBe(200);
  expect((await send("POST", inventory)).status).toBe(403);
  expect((await send("PUT", post[2])).status).toBe(403);
  expect(calls.length).toBe(get.length+post.length+1);
});

test("uses current account, forwards bytes and safe headers, and rejects stale credentials", async () => {
  const binary = Buffer.from([0, 255, 13, 10, 128]);
  const route = "/api/v1/data-sources/mabang/shops/list";
  upstream = async (url, init) => {
    expect(url).toBe(origin + route);
    expect(init).toMatchObject({method:"POST", redirect:"error", cache:"no-store", credentials:"omit"});
    const h = new Headers(init.headers);
    expect(h.get("authorization")).toBe("Bearer replacement"); expect(h.get("X-LXE-Client")).toBe("cli");
    for (const name of ["x-lxe-proxy-token","cookie","proxy-authorization","host"]) expect(h.has(name)).toBe(false);
    expect(Buffer.from(init.body as Buffer)).toEqual(binary);
    return new Response(binary, {status:201, headers:{"Content-Type":"application/octet-stream",
      "Content-Disposition":"attachment; filename=a.bin","Retry-After":"5","Set-Cookie":"private=secret"}});
  };
  bearer = "replacement";
  const result = await send("POST", route, {Authorization:"junk", Cookie:"junk", "Proxy-Authorization":"junk"}, binary);
  expect(result.status).toBe(201); expect(result.bytes).toEqual(binary);
  expect(result.headers).toMatchObject({"cache-control":"no-store","content-disposition":"attachment; filename=a.bin","retry-after":"5"});
  expect(result.headers["set-cookie"]).toBeUndefined();
  mode = "device"; expect((await send()).status).toBe(401);
  mode = "account"; proxy.rotateToken(); expect((await send()).status).toBe(403);
  expect(calls.length).toBe(1);
});

test("limits request bodies, scrubs error diagnostics, and locks only the token used", async () => {
  const tooLarge = await send("POST","/api/v1/lxeskill/command-calls", {"Content-Length":String(8*1024**2+1)});
  expect(tooLarge.status).toBe(413);
  const chunked = await send("POST", "/api/v1/lxeskill/command-calls", {"Transfer-Encoding":"chunked"}, Buffer.alloc(8*1024**2+1));
  expect(chunked.status).toBe(413);
  upstream = async () => { throw new Error("connection failed " + token + " " + bearer); };
  const error = await send(); expect(error.status).toBe(502);
  expect(error.bytes.toString()).toContain("connection failed"); expect(error.bytes.toString()).not.toContain(token);
  expect(error.bytes.toString()).not.toContain(bearer!);
  upstream = async () => Response.json({detail:{message:"rejected " + bearer}},{status:401});
  const denied = await send(); expect(denied.status).toBe(401); expect(denied.bytes.toString()).not.toContain("account-fixture");
  expect(expired).toEqual(["account-fixture"]);
  expect((await send()).bytes.toString()).toContain("account_session_required");
  expect(calls.length).toBe(2);
});

test("late 401 preserves a replacement account and scrubs credentials split across response chunks", async () => {
  const previous = bearer!;
  upstream = async () => {
    bearer = "new-account";
    const body = new ReadableStream({
      start(controller) {
        for (const chunk of [Buffer.from([255,0]), Buffer.from(previous.slice(0,3)),
          Buffer.from(previous.slice(3) + token.slice(0,32)), Buffer.from(token.slice(32))]) controller.enqueue(chunk);
        controller.close();
      },
    });
    return new Response(body,{status:401});
  };
  const response = await send();
  expect(expired).toEqual([previous]); expect(bearer).toBe("new-account");
  expect(response.bytes).toEqual(Buffer.concat([Buffer.from([255,0]), Buffer.from("[redacted][redacted]")]));
});
