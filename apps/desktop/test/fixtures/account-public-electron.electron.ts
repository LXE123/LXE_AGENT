import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { app, net, session } from "electron";
import { createLogger } from "@lxe/core";
import { AccountCredential, FeishuAccount } from "../../src/main/feishu-account";
import { DesktopCloudProxy } from "../../src/main/cloud/cloud-proxy";
import { DesktopCloudService } from "../../src/main/cloud/desktop-cloud";
import { createNodeCloudFetch } from "../../src/main/cloud/node-cloud-fetch";
import { DesktopCloudEnrollmentManager } from "../../src/main/cloud/rules/cloud-enrollment";
import { DesktopConfigStore } from "../../src/main/config-store";
import { DesktopUpdateApi } from "../../src/main/updates/update-api";

const root = process.argv.at(-1)!;
const token = "a".repeat(43);
const profile = { name: "Test user", departments: [], department_sync_status: "ok", role: "admin" };
const device = { kind: "feishu_user", id: "user-1", display_name: "Test user", wireguard_ip: "" };
const target = { provider: "deepseek", model: "deepseek-v4-flash" }, revision = "1".repeat(64);
const shops = "/api/v1/data-sources/mabang/shops/list";
const routes = new Map<string, unknown>([
  ["GET /account/desktop/me", profile],
  ["GET /api/v1/device-context", { response_schema: "lxe.device-context.v1", device, permission: {
    assignment_version: 1, profile: { id: "test", revision: 1, labels: { "en-US": "Test", "zh-CN": "测试" } },
    grants: { skill_types: ["default"], desktop_features: [], erp_actions: [], server_capabilities: [] },
  } }],
  ["GET /api/v1/device-access", { response_schema: "lxe.device-access.v1", device, management_role: "member",
    management_version: 1, managed_llm_v2: { revision: 1, default_target: target,
      models: [{ ...target, available: true, credential_revision: revision }] } }],
  ["GET /api/v1/device-access/llm-credential", { device, credential: { ...target, credential_revision: revision, api_key: "test-key" } }],
  ["POST " + shops, { shops: ["test-shop"] }],
  ["GET /api/v1/desktop-updates/latest", { state: "up_to_date" }],
]);

async function verify() {
  assert.equal(process.versions.electron.split(".")[0], "44");
  const accepted: string[] = [], rejected: string[] = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    const business = path.startsWith("/api/v1/");
    const route = req.method + " " + path;
    res.setHeader("Content-Type", "application/json");
    if (business && ("origin" in req.headers || "sec-fetch-site" in req.headers)) {
      rejected.push(String(req.headers["sec-fetch-site"]));
      res.writeHead(403).end(JSON.stringify({ detail: { code: "business_browser_denied" } }));
    } else if (req.headers.authorization !== "Bearer " + token || (business && req.headers["x-lxe-client"] !== "cli")) {
      res.writeHead(401).end();
    } else if (!routes.has(route) || req.headers["x-lxe-proxy-token"]) {
      res.writeHead(400).end();
    } else {
      accepted.push(route);
      res.end(JSON.stringify(routes.get(route)));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const storage = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString() };
  const credential = new AccountCredential(join(root, "account.bin"), storage);
  credential.save(token);
  const cloudFetch = createNodeCloudFetch({ resolveProxy: url => session.defaultSession.resolveProxy(url) });
  const account = new FeishuAccount(credential, async () => {}, cloudFetch, origin);
  const proxy = new DesktopCloudProxy(account, cloudFetch);
  const cloud = new DesktopCloudService({ account, accountFetch: cloudFetch, dataRoot: root, supported: false,
    config: new DesktopConfigStore(root, join(root, "workspace"), storage),
    enrollments: new DesktopCloudEnrollmentManager(), provisioner: { provision: async () => {} },
    logger: createLogger("account-public-test"), onConfigured: async () => {} });
  try {
    const baseline = await net.fetch(origin + "/api/v1/device-context", {
      headers: { Authorization: "Bearer " + token, "X-LXE-Client": "cli" },
    });
    assert.equal(baseline.status, 403);
    assert.deepEqual(await baseline.json(), { detail: { code: "business_browser_denied" } });
    assert.deepEqual(rejected, ["none"]);
    const state = await cloud.start();
    assert.deepEqual(credential.readState()?.profile, profile);
    assert.equal(state.account_role, "admin");
    assert.equal(state.native_access?.is_admin, false);
    assert.equal(state.permission_status, "verified", state.permission_error);
    assert.equal(state.native_access?.model_status, "ready", state.native_access?.last_error);
    assert.equal(cloud.usageOwner(), "account:user-1");
    await proxy.start();
    const env = proxy.environment("account", origin);
    const response = await fetch(env.LXE_CLOUD_PROXY_URL + shops, { method: "POST", body: "{}",
      headers: { "X-LXE-Client": "cli", "X-LXE-Proxy-Token": env.LXE_CLOUD_PROXY_TOKEN! } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { shops: ["test-shop"] });
    const api = new DesktopUpdateApi(() => cloud.state(), "1.0.0", "fixture", (url, init) => cloudFetch(url.href, init),
      { origin, mode: account.sessionMode(), token: account.activeToken() });
    assert.deepEqual(await api.latest(), { state: "up_to_date", release: null });
    assert.deepEqual(accepted.sort(), [...routes.keys()].sort());
    assert.deepEqual(rejected, ["none"]);
  } finally {
    await cloud.stop();
    await proxy.stop();
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  }
}

app.disableHardwareAcceleration();
app.setPath("userData", join(root, "profile"));
app.whenReady().then(verify).then(() => {
  console.log("account-public-electron-passed");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
