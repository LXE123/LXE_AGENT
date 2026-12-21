import { expect, test } from "bun:test";
import { NativeTeamCatalog } from "../src/main/app-shell/native-team-catalog";
import type { CloudFetch } from "../src/main/cloud/account-cloud-client";
import type { TeamInstallTicket } from "@lxe/desktop-protocol/team-skills";

const id = "61b74691-3e26-42d7-a679-4bbd8487e311", version = "1.0.0";
const query = { q: "", department: null, page: 1, tag: null, sort: "smart" as const };
const item = { id, name: "test", version, displayName: null, description: "Example", size: 123,
  departments: [], tags: [], icon: "layers", iconColor: "neutral", downloadUsers: 2, updatedAt: "2026-10-01T00:00:00Z" };
const ticket = { skillId: id, version, size: 123, sha256: "b".repeat(64), expiresAt: "2099-01-01T00:00:00Z",
  downloadUrl: "https://dataloom-rdqueaxi.feishucdn.com/4577945282/bucket_aadk3bkqatkfw/example?sign=temporary" };
const page = { page: 1, items: [item], total: 1, departments: [], tags: [] };
const noLocal = async () => ({});

function fixture(fetch: CloudFetch) {
  let notify = () => {};
  let mode: "account" | "device" = "account", expired = false;
  const catalog = new NativeTeamCatalog({
    serverOrigin: "https://lxe.test", sessionMode: () => mode, isExpired: () => expired, activeToken: () => "test-token",
    markSessionExpired: () => { expired = true; notify(); },
    onDidChange(callback) { notify = callback; return () => { notify = () => {}; }; },
  }, fetch);
  const stop = catalog.watch(() => {});
  return { catalog, stop, switchTo(next: typeof mode) { mode = next; notify(); } };
}

test("desktop queries only the account endpoint, returns a bounded projection plus actual local versions", async () => {
  const { catalog } = fixture(async (url, init) => {
    expect(url).toBe("https://lxe.test/account/desktop/skills");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({ action: "list", ...query });
    return Response.json({ ...page, items: [{ ...item, downloadUrl: "secret", visibility: ["member"] }], token: "private" });
  });
  const input = { ...query, action: "ticket", subject: "spoofed" };
  expect(await catalog.list(0, input, { versions: async ids => {
    expect(ids).toEqual([id]); return { [id]: version };
  } })).toEqual({ ...page, installed: { [id]: version } });
});

test("device-only and expired identities cannot use native distribution", async () => {
  let calls = 0;
  const { catalog, switchTo } = fixture(async () => { calls++; return new Response("private", { status: 401 }); });
  switchTo("device");
  await expect(catalog.list(1, query, { versions: noLocal })).rejects.toThrow("session changed");
  expect(calls).toBe(0);
  switchTo("account");
  await expect(catalog.list(2, query, { versions: noLocal })).rejects.toThrow("HTTP 401");
  expect(catalog.session().mode).toBe("expired");
  await expect(catalog.list(3, query, { versions: noLocal })).rejects.toThrow("session changed");
  expect(calls).toBe(1);
});

test("an in-flight grant cannot start installation under the next account", async () => {
  const session = fixture(async () => { session.switchTo("account"); return Response.json(ticket); });
  let installs = 0;
  const host = { install: async () => { installs++; return version; }, versions: noLocal, confirmOverwrite: async () => true };
  await expect(session.catalog.install(0, id, version, host)).rejects.toThrow();
  expect(installs).toBe(0);
});

test("ticket binds id, version and storage, checks local state and declines downgrades", async () => {
  for (const patch of [{ version: "1.0.1" }, { skillId: "11b74691-3e26-42d7-a679-4bbd8487e311" }, { downloadUrl: "https://other.test/test" }]) {
    const { catalog } = fixture(async () => Response.json({ ...ticket, ...patch }));
    let installs = 0;
    const host = { versions: noLocal, confirmOverwrite: async () => true, install: async () => { installs++; return version; } };
    await expect(catalog.install(0, id, version, host)).rejects.toThrow();
    expect(installs).toBe(0);
  }
  const { catalog } = fixture(async () => Response.json(ticket));
  const host = { versions: async () => ({ [id]: "1.0.2" }), confirmOverwrite: async () => true, install: async () => version };
  await expect(catalog.install(0, id, version, host)).rejects.toThrow();
  await expect(catalog.install(0, id, version, host, "1.0.2")).rejects.toThrow();
});

test("approval obtains a fresh same-digest grant; revocation or replacement during the prompt aborts", async () => {
  for (const next of ["ok", "revoked", "changed"]) {
    let calls = 0;
    const { catalog } = fixture(async (_url, init) => {
      expect(JSON.parse(String(init?.body))).toEqual({ action: "ticket", id, version });
      if (++calls === 1) return Response.json(ticket);
      if (next === "revoked") return new Response("private", { status: 404 });
      return Response.json({ ...ticket, sha256: next === "changed" ? "a".repeat(64) : ticket.sha256 });
    });
    const installs: (string | undefined)[] = [];
    const result = catalog.install(0, id, version, { versions: noLocal, confirmOverwrite: async () => true,
      install: async (value: TeamInstallTicket, localName?: string) => {
        expect(value).toEqual(ticket); installs.push(localName); return localName ? version : { localName: "example" };
      } });
    if (next === "ok") expect(await result).toBe(true);
    else await expect(result).rejects.toThrow();
    expect(installs).toEqual(next === "ok" ? [undefined, "example"] : [undefined]);
    expect(calls).toBe(2);
  }
});
