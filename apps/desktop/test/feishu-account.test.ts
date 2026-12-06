import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountCredential, FeishuAccount } from "../src/main/feishu-account";

const profile = { name: "测试用户", departments: ["业务部"], department_sync_status: "ok" };
const code = "a".repeat(43);
const token = "b".repeat(43);

test("system browser hands off to the initiating loopback listener, restart restores, logout revokes", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-account-test-"));
  const file = join(root, "session.bin");
  // A reversible test codec exercises storage without using the developer's keychain.
  const credential = new AccountCredential(file, { isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from(Buffer.from(s).toString("base64")), decryptString: b => Buffer.from(b.toString(), "base64").toString() });
  let challenge = "";
  let opens = 0;
  let revoked = false;
  const remote = (async (input: string, init: RequestInit) => {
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
  }) as typeof fetch;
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
    expect((await fetch(back)).status).toBe(200);
  };
  try {
    const client = new FeishuAccount(credential, launch, remote);
    expect(await client.current()).toBeNull();
    const first = client.signIn();
    expect(client.signIn()).toBe(first);
    expect(await first).toEqual(profile);
    expect(opens).toBe(1);
    expect(readFileSync(file).includes(token)).toBe(false);
    const restored = new FeishuAccount(credential, launch, remote);
    expect(await restored.current()).toEqual(profile);
    await restored.signOut();
    expect(revoked).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(await restored.current()).toBeNull();
    credential.save(token);
    expect(await restored.current()).toBeNull();
    expect(existsSync(file)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("cancelling releases the listener and saves no credential", async () => {
  let address = "";
  let opened!: () => void;
  const ready = new Promise<void>(resolve => { opened = resolve; });
  const account = new FeishuAccount({ read: () => null, save: () => { throw new Error("unexpected save"); }, clear() {} },
    async url => { address = "http://127.0.0.1:" + new URL(url).searchParams.get("port"); opened(); });
  const result = account.signIn();
  const reason = result.then(() => "", (error: Error) => error.message);
  await ready;
  await account.cancel();
  expect(await reason).toContain("取消");
  expect(await fetch(address, { signal: AbortSignal.timeout(1000) }).then(() => false, () => true)).toBe(true);
  expect(await account.current()).toBeNull();
});
