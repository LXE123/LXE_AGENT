import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountCredential, FeishuAccount } from "../src/main/feishu-account";

const profile = { name: "测试用户", departments: ["业务部"], department_sync_status: "ok" as const };
const code = "a".repeat(43);
const token = "b".repeat(43);

// A reversible test codec exercises storage without using the developer's keychain.
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(Buffer.from(s).toString("base64")),
  decryptString: (b: Buffer) => Buffer.from(b.toString(), "base64").toString(),
};
let root: string;
let file: string;
let credential: AccountCredential;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lxe-account-test-"));
  file = join(root, "account-session.bin");
  credential = new AccountCredential(file, storage);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a legacy credential picks up only a recognized catalog route and keeps it private across restart", async () => {
  credential.save(token, profile);
  let route = "native";
  const account = new FeishuAccount(credential, async () => {}, async () => Response.json({ ...profile, team_skill_catalog: route }));
  expect(account.teamSkillCatalog()).toBeUndefined();
  let changes = 0;
  account.onProfileDidChange(() => { changes++; });
  expect(await account.current()).toEqual({ ...profile, offline: false });
  expect(new FeishuAccount(new AccountCredential(file, storage), async () => {}).teamSkillCatalog()).toBe("native");
  await account.refreshProfile();
  expect(changes).toBe(1);
  route = "unknown";
  await account.refreshProfile();
  expect(account.teamSkillCatalog()).toBeUndefined();
  route = "web";
  await account.refreshProfile();
  expect(account.teamSkillCatalog()).toBe("web");
  expect(changes).toBe(3);
});

test("system browser hands off to the initiating loopback listener, restart restores, logout revokes", async () => {
  let challenge = "";
  let opens = 0;
  let revoked = false;
  const remote = async (input: string, init: RequestInit) => {
    expect(new URL(input).origin).toBe("https://www.leixiuer.com");
    const path = new URL(input).pathname;
    if (path.endsWith("/exchange")) {
      const body = JSON.parse(String(init.body));
      expect(body.code).toBe(code);
      expect(createHash("sha256").update(body.verifier).digest("base64url")).toBe(challenge);
      return Response.json({ access_token: token, expires_in: 28800 });
    }
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + token);
    if (path.endsWith("/logout")) { revoked = true; return new Response(null, { status: 204 }); }
    expect(path).toBe("/account/desktop/me");
    return revoked ? new Response(null, { status: 401 }) : Response.json(profile);
  };
  const launch = async (url: string) => {
    opens++;
    const start = new URL(url);
    expect(start.origin + start.pathname).toBe("https://www.leixiuer.com/account/desktop/start");
    challenge = start.searchParams.get("challenge")!;
    const back = new URL("http://127.0.0.1:" + start.searchParams.get("port") + "/lxe/account/callback");
    back.searchParams.set("code", code);
    back.searchParams.set("state", "x".repeat(43));
    expect((await fetch(back)).status).toBe(404);
    back.searchParams.set("state", start.searchParams.get("state")!);
    const response = await fetch(back);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    expect(html).toContain("<h1>授权已收到</h1>");
    expect(html).not.toContain(code);
    expect(html).not.toContain(start.searchParams.get("state")!);
  };
  const client = new FeishuAccount(credential, launch, remote);
  expect(await client.current()).toBeNull();
  const first = client.signIn();
  expect(client.signIn()).toBe(first);
  expect(await first).toEqual({ ...profile, offline: false });
  expect(opens).toBe(1);
  expect(readFileSync(file).includes(token)).toBe(false);
  expect(JSON.parse(storage.decryptString(readFileSync(file)))).toEqual({ token, profile });
  const restored = new FeishuAccount(new AccountCredential(file, storage), launch, remote);
  expect(await restored.current()).toEqual({ ...profile, offline: false });
  await restored.signOut();
  expect(revoked).toBe(true);
  expect(existsSync(file)).toBe(false);
  expect(await restored.current()).toBeNull();
});

const avatarUrl = "https://s1-imfile.feishucdn.com/static-resource/v1/example.png?signature=private";
const avatarResponse = () => new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } });

test("avatars are optional, loaded separately without credentials, and scoped to the current profile", async () => {
  credential.save(token, profile);
  let avatar_url: string | undefined = avatarUrl;
  const downloads: [string, RequestInit][] = [];
  const account = new FeishuAccount(credential, async () => {}, async (url, options) => {
    if (url.endsWith("/me")) return Response.json({ ...profile, avatar_url });
    downloads.push([url, options]);
    return avatarResponse();
  });
  const changes: Array<string | undefined> = [];
  account.onProfileDidChange(() => changes.push(account.cloudProfile().avatar_id));
  const first = await account.current();
  expect(first?.avatar_id).toBeString();
  await account.refreshProfile();
  expect(changes).toEqual([first?.avatar_id]);
  expect(first).not.toHaveProperty("avatar_url");
  expect(readFileSync(file).includes(avatarUrl)).toBe(false);
  expect(await account.avatar(avatarUrl)).toBeNull();
  expect(downloads).toHaveLength(0);
  expect(await account.avatar(first!.avatar_id)).toBe("data:image/png;base64,AQID");
  expect(downloads).toHaveLength(1);
  const [url, init] = downloads[0]!;
  expect(url).toBe(avatarUrl);
  expect(init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store" });
  expect(new Headers(init.headers).has("authorization")).toBe(false);
  expect(new Headers(init.headers).has("cookie")).toBe(false);
  avatar_url = "https://s3-imfile.feishucdn.com/static-resource/updated.jpg";
  const updated = await account.current();
  expect(updated?.avatar_id).not.toBe(first?.avatar_id);
  expect(await account.avatar(first!.avatar_id)).toBeNull();
  avatar_url = undefined;
  expect(await account.current()).toEqual({ ...profile, offline: false });
  expect(await account.avatar(updated!.avatar_id)).toBeNull();
  expect(changes).toEqual([first?.avatar_id, updated?.avatar_id, undefined]);
  expect(downloads).toHaveLength(1);
});

test("untrusted avatar sources and invalid or oversized responses leave sign-in intact", async () => {
  credential.save(token, profile);
  let avatar_url = avatarUrl;
  let downloads = 0;
  const account = new FeishuAccount(credential, async () => {}, async url => {
    if (url.endsWith("/me")) return Response.json({ ...profile, avatar_url });
    downloads++;
    if (downloads === 1) return new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } });
    if (downloads === 2) return new Response(new Uint8Array(1024 * 1024 + 1), { headers: { "Content-Type": "image/png" } });
    throw new Error("offline");
  });
  for (avatar_url of ["", "http://s1.feishucdn.com/avatar", "https://feishucdn.com.example.org/image",
    "https://examplefeishucdn.com/img", "https://user@s1.feishucdn.com/img", "https://127.0.0.1/image"]) {
    const current = await account.current();
    expect(current?.name).toBe(profile.name);
    expect(current).not.toHaveProperty("avatar_id");
    expect(await account.avatar(current?.avatar_id)).toBeNull();
  }
  expect(downloads).toBe(0);
  avatar_url = avatarUrl;
  const id = (await account.current())!.avatar_id;
  for (let i = 0; i < 3; i++) expect(await account.avatar(id)).toBeNull();
  expect(downloads).toBe(3);
  expect(account.activeToken()).toBe(token);
});

test("late avatar results are discarded when the session expires or changes", async () => {
  credential.save(token, profile);
  const account = new FeishuAccount(credential, async () => {}, async url => {
    if (url.endsWith("/me")) return Response.json({ ...profile, avatar_url: avatarUrl });
    credential.save("x".repeat(43), { ...profile, avatar_url: avatarUrl });
    return avatarResponse();
  });
  const id = (await account.current())!.avatar_id;
  expect(await account.avatar(id)).toBeNull();
  account.markSessionExpired();
  expect(await account.avatar(id)).toBeNull();
  const expired = await account.current();
  expect(expired?.expired).toBe(true);
  expect(expired).not.toHaveProperty("avatar_id");
  expect(expired).not.toHaveProperty("avatar_url");
});

test("role refreshes update the encrypted profile and notify only profile listeners", async () => {
  credential.save(token, profile);
  let role: string | undefined;
  let requests = 0;
  const account = new FeishuAccount(credential, async () => {}, async url => {
    expect(new URL(url).pathname).toBe("/account/desktop/me");
    requests++;
    return Response.json({ ...profile, role });
  });
  const roles: string[] = [];
  let sessionChanges = 0;
  account.onDidChange(() => { sessionChanges++; });
  const unsubscribe = account.onProfileDidChange(() => roles.push(account.cloudProfile().role));
  expect(account.cloudProfile().role).toBe("member");
  expect(await account.current()).not.toHaveProperty("role");
  role = "admin";
  const [updated] = await Promise.all([account.current(), account.refreshProfile()]);
  expect(updated?.role).toBe("admin");
  expect(requests).toBe(2);
  expect(readFileSync(file).includes("admin")).toBe(false);
  expect(new AccountCredential(file, storage).readState()).toEqual({ token, profile: { ...profile, role } });
  await account.refreshProfile();
  expect(roles).toEqual(["admin"]);
  role = "member";
  expect((await account.current())?.role).toBe("member");
  expect(roles).toEqual(["admin", "member"]);
  unsubscribe();
  role = "admin";
  await account.refreshProfile();
  role = "unknown";
  expect(await account.current()).not.toHaveProperty("role");
  expect(account.cloudProfile().role).toBe("member");
  expect(roles).toEqual(["admin", "member"]);
  expect(sessionChanges).toBe(0);
});

test("destination refreshes persist canonical lists and notify only on changed profile access", async () => {
  credential.save(token, profile);
  let destinations: unknown[] | undefined;
  const account = new FeishuAccount(credential, async () => {}, async () =>
    Response.json({ ...profile, web_destinations: destinations }));
  const changes: (string[] | undefined)[] = [];
  let sessionChanges = 0;
  account.onProfileDidChange(() => changes.push(account.cloudProfile().web_destinations));
  account.onDidChange(() => { sessionChanges++; });
  expect(account.cloudProfile().web_destinations).toBeUndefined();
  expect(await account.current()).not.toHaveProperty("web_destinations");

  const canonical = ["agent_dashboard", "erp_dashboard", "admin_dashboard"];
  destinations = ["admin_dashboard", "erp_dashboard", "unknown", 1, "agent_dashboard", "erp_dashboard"];
  expect((await account.current())?.web_destinations).toEqual(canonical);
  expect(JSON.parse(storage.decryptString(readFileSync(file))).profile.web_destinations).toEqual(canonical);
  account.cloudProfile().web_destinations!.pop();
  expect(account.cloudProfile().web_destinations).toEqual(canonical);
  destinations = canonical;
  await account.refreshProfile();

  destinations = ["erp_dashboard"];
  await account.refreshProfile();
  destinations = [];
  await account.refreshProfile();
  expect(new AccountCredential(file, storage).readState()?.profile?.web_destinations).toEqual([]);
  destinations = undefined;
  await account.refreshProfile();
  expect(credential.readState()?.profile).not.toHaveProperty("web_destinations");
  expect(changes).toEqual([canonical, ["erp_dashboard"], [], undefined]);
  expect(sessionChanges).toBe(0);
});

test("background refresh preserves an offline admin and drops web access on expiry", async () => {
  const admin = { ...profile, role: "admin" as const, web_destinations: ["admin_dashboard" as const] };
  let status = 503;
  const account = new FeishuAccount(credential, async () => {}, async () => new Response(null, { status }));
  credential.save(token);
  await account.refreshProfile();
  expect(account.cloudProfile().role).toBe("member");
  credential.save(token, admin);
  await account.refreshProfile();
  expect(account.cloudProfile().role).toBe("admin");
  expect(account.cloudProfile().web_destinations).toEqual(["admin_dashboard"]);
  status = 401;
  await account.refreshProfile();
  expect(account.isExpired()).toBe(true);
  expect(account.cloudProfile().role).toBe("member");
  expect(account.cloudProfile().web_destinations).toEqual([]);
  expect(await account.current()).toMatchObject({ role: "member", expired: true, web_destinations: [] });
});

test("HTTP 401 atomically locks the session until explicit sign out", async () => {
  credential.save(token, profile);
  const account = new FeishuAccount(credential, async () => {}, async () => new Response(null, { status: 401 }));
  let changes = 0;
  account.onDidChange(() => { changes++; });
  expect(await account.current()).toEqual({ ...profile, expired: true, offline: false });
  expect(changes).toBe(1);
  expect(credential.read()).toBeNull();
  expect(credential.readState()).toBeNull();
  expect(JSON.parse(storage.decryptString(readFileSync(file)))).toEqual({ expired: true, profile });
  expect(account.isExpired()).toBe(true);
  expect(account.sessionMode()).toBe("account");
  expect((await account.current())?.expired).toBe(true);
  expect(changes).toBe(1);
  const signedOut = account.signOut();
  expect(existsSync(file)).toBe(false);
  expect(account.sessionMode()).toBe("device");
  await signedOut;
  expect(changes).toBe(2);
});

test.each([
  ["network failure", async () => { throw new Error("network unavailable"); }],
  ["request timeout", async () => { throw new DOMException("Timed out", "TimeoutError"); }],
  ["HTTP 503", async () => new Response(null, { status: 503 })],
] as const)("%s returns the cached profile and preserves the encrypted session", async (_, transport) => {
  credential.save(token, { ...profile, offline: false });
  const before = readFileSync(file);
  expect(JSON.parse(storage.decryptString(before))).toEqual({ token, profile });
  const account = new FeishuAccount(credential, async () => {}, transport);
  expect(await account.current()).toEqual({ ...profile, offline: true });
  expect(readFileSync(file)).toEqual(before);
});

test.each([
  ["missing route", () => new Response(null, { status: 404 }), "HTTP 404"],
  ["invalid JSON", () => new Response("<html></html>"), "不是有效的 JSON"],
  ["invalid profile", () => Response.json({ ...profile, departments: null }), "无效的账号资料"],
] as const)("%s reports the API error even with a cached profile", async (_, response, message) => {
  credential.save(token, profile);
  const account = new FeishuAccount(credential, async () => {}, async () => response());
  await expect(account.current()).rejects.toThrow(message);
  expect(credential.readState()).toEqual({ token, profile });
});

test("a live profile check upgrades a legacy bare token to a cached JSON session", async () => {
  writeFileSync(file, storage.encryptString(token));
  expect(credential.readState()).toEqual({ token, profile: null });
  const account = new FeishuAccount(credential, async () => {}, async (url, init) => {
    expect(url).toBe("http://localhost:8080/account/desktop/me");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + token);
    return Response.json({ ...profile, offline: true, extra: 1 });
  }, "http://localhost:8080/");
  expect(await account.current()).toEqual({ ...profile, offline: false });
  expect(JSON.parse(storage.decryptString(readFileSync(file)))).toEqual({ token, profile });
});

test("a malformed cached profile preserves the token and surfaces a failed live check", async () => {
  writeFileSync(file, storage.encryptString(JSON.stringify({ token, profile: { ...profile, departments: [1] } })));
  expect(credential.readState()).toEqual({ token, profile: null });
  const account = new FeishuAccount(credential, async () => {}, async () => new Response(null, { status: 503 }));
  await expect(account.current()).rejects.toThrow("HTTP 503");
  expect(credential.read()).toBe(token);
});

test("a cached profile cannot restore a session with an invalid token", () => {
  writeFileSync(file, storage.encryptString(JSON.stringify({ token: "invalid", profile })));
  expect(() => credential.readState()).toThrow("无效的桌面会话");
});

test("only a clean HTTP or HTTPS origin can override the account service", async () => {
  credential.save(token);
  expect(JSON.parse(storage.decryptString(readFileSync(file)))).toEqual({ token });
  for (const origin of ["invalid", "ftp://local.test", "http://user:pass@local.test", "https://local.test/path",
    "https://local.test/?query", "https://local.test/#fragment"]) {
    const account = new FeishuAccount(credential, async () => {}, async url => {
      expect(url).toBe("https://www.leixiuer.com/account/desktop/me");
      return Response.json(profile);
    }, origin);
    expect(await account.current()).toEqual({ ...profile, offline: false });
  }
});

test.each([200, 401])("a late HTTP %i response leaves a replacement session intact", async status => {
  credential.save(token, profile);
  const replacement = { token: "c".repeat(43), profile: { ...profile, name: "另一位用户" } };
  const account = new FeishuAccount(credential, async () => {}, async () => {
    credential.save(replacement.token, replacement.profile);
    return Response.json(profile, { status });
  });
  expect(await account.current()).toBeNull();
  expect(credential.readState()).toEqual(replacement);
});

test("account_disabled callback explains how to restore access", async () => {
  const account = new FeishuAccount(credential, async url => {
    const start = new URL(url);
    expect(start.origin).toBe("http://localhost:8080");
    const back = new URL("http://127.0.0.1:" + start.searchParams.get("port") + "/lxe/account/callback");
    back.searchParams.set("state", start.searchParams.get("state")!);
    back.searchParams.set("error", "account_disabled");
    const response = await fetch(back);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<h1>授权未完成</h1>");
  }, async () => { throw new Error("unexpected account request"); }, "http://localhost:8080/");
  await expect(account.signIn()).rejects.toThrow("该账号已被管理员停用，请联系管理员。");
  expect(credential.readState()).toBeNull();
});

test("cancelling releases the listener and saves no credential", async () => {
  let address = "";
  let opened!: () => void;
  const ready = new Promise<void>(resolve => { opened = resolve; });
  const account = new FeishuAccount(credential,
    async url => { address = "http://127.0.0.1:" + new URL(url).searchParams.get("port"); opened(); });
  const result = account.signIn();
  const reason = result.then(() => "", (error: Error) => error.message);
  await ready;
  await account.cancel();
  expect(await reason).toContain("取消");
  expect(await fetch(address, { signal: AbortSignal.timeout(1000) }).then(() => false, () => true)).toBe(true);
  expect(await account.current()).toBeNull();
});

test("only the expected active token can transition to a persistent lock", async () => {
  credential.save(token);
  expect(credential.markExpired("c".repeat(43))).toBe(false);
  expect(credential.read()).toBe(token);
  expect(credential.markExpired()).toBe(true);
  expect(credential.markExpired()).toBe(false);
  const restored = new FeishuAccount(new AccountCredential(file,storage),async()=>{}, async()=>{throw Error("no request expected");});
  expect(await restored.current()).toEqual({name:"",departments:[],department_sync_status:"ok",offline:false,expired:true});
  expect(restored.activeToken()).toBeNull(); expect(restored.sessionMode()).toBe("account");
});

test("sign out restores device mode and notifies before a failed remote revocation", async () => {
  credential.save(token,profile);
  let reject!: (error: Error) => void;
  const remote = new Promise<Response>((_, fail)=>{reject=fail;});
  const account = new FeishuAccount(credential, async()=>{}, async()=>remote);
  let mode = "";
  account.onDidChange(()=>{mode=account.sessionMode();});
  const signedOut = account.signOut();
  expect(existsSync(file)).toBe(false); expect(mode).toBe("device");
  reject(Error("network offline"));
  await expect(signedOut).rejects.toThrow("本机已退出，服务端撤销未确认：network offline");
});
