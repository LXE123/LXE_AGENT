import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, spyOn, test } from "bun:test";
import { NativeTeamCatalog } from "../src/main/app-shell/native-team-catalog";
import type { CloudFetch } from "../src/main/cloud/account-cloud-client";
import type { TeamInstallTicket } from "@lxe/desktop-protocol/team-skills";

const id = "61b74691-3e26-42d7-a679-4bbd8487e311", version = "1.0.0";
const query = { q: "", department: null, page: 1, tags: [], section: "all" as const, sort: "smart" as const };
const item = { id, name: "test", version, displayName: null, description: "Example", size: 123,
  departments: [], tags: [], icon: "layers", iconColor: "neutral", downloadUsers: 2, updatedAt: "2026-10-01T00:00:00Z" };
const ticket = { skillId: id, version, size: 123, sha256: "b".repeat(64), expiresAt: "2099-01-01T00:00:00Z",
  downloadUrl: "https://dataloom-rdqueaxi.feishucdn.com/4577945282/bucket_aadk3bkqatkfw/example?sign=temporary" };
const page = { page: 1, items: [item], total: 1, departments: [], tags: [] };
const noLocal = async () => ({});

function fixture(fetch: CloudFetch, preview = true) {
  let notify = () => {}, notifyProfile = () => {};
  let route: "web" | "native" | undefined = "web";
  let refreshed: "web" | "native" | undefined;
  function changeRoute(next: "web" | "native" | undefined) { route = next; notifyProfile(); }
  let mode: "account" | "device" = "account", expired = false;
  const catalog = new NativeTeamCatalog({
    serverOrigin: "https://lxe.test", sessionMode: () => mode, isExpired: () => expired, activeToken: () => "test-token",
    markSessionExpired: () => { expired = true; notify(); },
    onDidChange(callback) { notify = callback; return () => { notify = () => {}; }; },
    teamSkillCatalog: () => route,
    async refreshProfile() { changeRoute(refreshed); },
    onProfileDidChange(callback) { notifyProfile = callback; return () => { notifyProfile = () => {}; }; },
  }, fetch, preview);
  const stop = catalog.watch(() => {});
  return { catalog, stop, changeRoute, refreshWith(next: "web" | "native") { refreshed = next; },
    switchTo(next: typeof mode) { mode = next; notify(); } };
}

test("ordinary desktop sessions preserve the web guest for primary and device, but isolate partner catalogs", async () => {
  const actions: string[] = [];
  const { catalog, switchTo, changeRoute } = fixture(async (_, init) => {
    const { action } = JSON.parse(String(init?.body));
    actions.push(action);
    return Response.json(action === "list" ? page : ticket);
  }, false);
  expect(await catalog.resolveSession()).toEqual({ epoch: 0, mode: "web" });
  switchTo("device");
  switchTo("account");
  expect(catalog.session()).toEqual({ epoch: 0, mode: "web" });
  await expect(catalog.list(0, query, { versions: noLocal })).rejects.toThrow("session changed");
  changeRoute("native");
  changeRoute("native");
  expect(catalog.session()).toEqual({ epoch: 1, mode: "account", partner: true });
  await catalog.list(1, query, { versions: noLocal });
  await expect(catalog.archive(1, id, version, async () => { throw Error("unexpected save dialog"); })).rejects.toThrow("403");
  expect(await catalog.install(1, id, version, {
    install: async () => version, confirmOverwrite: async () => false, versions: noLocal,
  })).toBeTrue();
  switchTo("account");
  await expect(catalog.list(1, query, { versions: noLocal })).rejects.toThrow("session changed");
  switchTo("device");
  expect(catalog.session()).toEqual({ epoch: 3, mode: "web" });
  expect(actions).toEqual(["list", "ticket"]);
});

test("unknown routes wait for profile refresh, never exposing the saved web session", async () => {
  const { catalog, changeRoute, refreshWith } = fixture(async () => new Response(null, { status: 401 }), false);
  changeRoute(undefined);
  expect((await catalog.resolveSession()).mode).toBe("unavailable");
  refreshWith("native");
  const current = await catalog.resolveSession();
  expect(current.partner).toBeTrue();
  await expect(catalog.list(current.epoch, query, { versions: noLocal })).rejects.toThrow("HTTP 401");
  expect((await catalog.resolveSession()).mode).toBe("expired");
});

test("preview override cannot enable exports for a partner", async () => {
  const { catalog, changeRoute } = fixture(async () => { throw Error("unexpected grant"); });
  changeRoute("native");
  expect(catalog.session().partner).toBeTrue();
  await expect(catalog.archive(1, id, version, async () => "file.zip")).rejects.toThrow("403");
});

test("desktop queries only the account endpoint, returns a bounded projection plus actual local versions", async () => {
  const { catalog } = fixture(async (url, init) => {
    expect(url).toBe("https://lxe.test/account/desktop/skills");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({ action: "list", q: "", department: null, page: 1, tags: [], sort: "smart" });
    return Response.json({ ...page, items: [{ ...item, downloadUrl: "secret", visibility: ["member"] }], token: "private" });
  });
  const input = { ...query, action: "ticket", subject: "spoofed" };
  expect(await catalog.list(0, input, { versions: async ids => {
    expect(ids).toEqual([id]); return { [id]: version };
  } })).toEqual({ ...page, installed: { [id]: version } });
});

test("partner sidebar counts the full release index locally without fetching more cards or exposing off-page installations", async () => {
  const releaseIndex = Array.from({ length: 125 }, (_, i) => ({
    id: id.slice(0, -3) + String(i).padStart(3, "0"), version: "1.0.2",
  }));
  const rows = releaseIndex.slice(0, 24).map(release => ({ ...item, ...release }));
  const calls: unknown[] = [];
  const { catalog, changeRoute } = fixture(async (_, init) => {
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({ ...page, items: rows, total: releaseIndex.length, releaseIndex });
  });
  changeRoute("native");
  const batches: number[] = [];
  const host = { versions: async (ids: string[]) => {
    batches.push(ids.length);
    return Object.fromEntries(ids.map(key => [key, key === releaseIndex.at(-1)!.id ? "1.0.1" : "1.0.2"]));
  } };
  const result = await catalog.list(1, query, host);
  expect(result.navigation?.counts).toEqual({ all: 125, installed: 125, updates: 1 });
  expect(Object.keys(result.installed)).toHaveLength(24);
  expect(result).not.toHaveProperty("releaseIndex");
  expect(batches).toEqual([100, 25]);
  expect(calls).toEqual([{ action: "list", q: "", department: null, page: 1, tags: [], sort: "smart" }]);
  releaseIndex[124] = releaseIndex[0]!;
  await expect(catalog.list(1, query, host)).rejects.toThrow("Invalid team catalog data");
});

test("catalog projects only a boolean input form indicator for the current release", async () => {
  let flag: unknown = true;
  const { catalog } = fixture(async () => Response.json({ ...page,
    items: [{ ...item, hasInputForm: flag, files: ["SKILL.md"], ownerId: "other" }],
  }));
  for (flag of [true, false]) {
    const result = await catalog.list(0, query, { versions: noLocal });
    expect(result.items).toEqual([{ ...item, hasInputForm: flag }]);
  }
  flag = "false";
  await expect(catalog.list(0, query, { versions: noLocal })).rejects.toThrow("Invalid team catalog data");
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

test("local sections filter before slicing and never forward device inventory or local state", async () => {
  const rows = Array.from({ length: 26 }, (_, i) => ({ ...item, id: id.slice(0, -2) + String(i).padStart(2, "0"),
    version: "1.0.2", departmentGroup: { openId: "od-sales", count: 26 } }));
  const { catalog } = fixture(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({ action: "list", page: body.page, tags: ["Office", "Sales"], q: "", department: null, sort: "smart" });
    return Response.json({ ...page, page: body.page, total: 26, items: body.page === 1 ? rows.slice(0, 24) : rows.slice(24) });
  });
  const host = { versions: async (ids: string[]) => Object.fromEntries(ids.slice(1).map(key => [key, key === rows[25]!.id ? "1.0.1" : "1.0.2"])) };
  const input = { ...query, tags: ["Office", "Sales"], page: 2 };
  const updates = await catalog.list(0, { ...input, section: "updates" }, host);
  expect(updates.items).toEqual([rows[25]!]);
  expect([updates.total, updates.page]).toEqual([1, 1]);
  expect(updates.installed).toEqual({ [rows[25]!.id]: "1.0.1" });
  const installed = await catalog.list(0, { ...input, section: "installed" }, host);
  expect([installed.total, installed.page]).toEqual([25, 2]);
  expect(installed.items).toEqual([rows[25]!]);
  expect(installed.installed).toEqual({ [rows[25]!.id]: "1.0.1" });
});

test("cached partner scans recount local versions and return only the displayed installations", async () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ ...item, version: "1.0.2",
    id: id.slice(0, -2) + String(i).padStart(2, "0") }));
  const requests: number[] = [];
  const { catalog, changeRoute } = fixture(async (_, init) => {
    const { page: n } = JSON.parse(String(init?.body));
    requests.push(n);
    return Response.json({ ...page, page: n, total: rows.length, items: rows.slice((n - 1) * 24, n * 24),
      releaseIndex: n === 1 ? rows.map(({ id, version }) => ({ id, version })) : null });
  });
  changeRoute("native");
  const local = new Map(rows.map(row => [row.id, row.version]));
  local.set(rows[0]!.id, "1.0.1");
  const host = { versions: async () => Object.fromEntries(local) };
  const second = await catalog.list(1, { ...query, section: "installed", page: 2 }, host);
  expect(second.navigation?.counts).toEqual({ all: 25, installed: 25, updates: 1 });
  expect(second.installed).toEqual({ [rows[24]!.id]: "1.0.2" });
  local.set(rows[0]!.id, "1.0.2");
  local.delete(rows[24]!.id);
  const updates = await catalog.list(1, { ...query, section: "updates" }, host);
  expect(updates.navigation?.counts).toEqual({ all: 25, installed: 24, updates: 0 });
  expect(updates.items).toEqual([]);
  expect(updates.installed).toEqual({});
  expect(requests).toEqual([1, 2]);
});

test("filtered partner refresh keeps the full navigation separate from matching installations", async () => {
  const other = { ...item, id: id.slice(0, -1) + "2", name: "other" };
  const requests: string[] = [];
  const { catalog, changeRoute } = fixture(async (_, init) => {
    const { q } = JSON.parse(String(init?.body));
    requests.push(q);
    return Response.json(q ? page : { ...page, items: [item, other], total: 2 });
  });
  changeRoute("native");
  const host = { versions: async () => ({ [id]: version, [other.id]: version }) };
  const input = { ...query, q: "test", section: "installed" as const };
  const filtered = await catalog.list(1, input, host);
  expect(filtered.navigation).toBeUndefined();
  const refreshed = await catalog.list(1, { ...input, refresh: true }, host);
  expect(refreshed.navigation?.counts).toEqual({ all: 2, installed: 2, updates: 0 });
  expect(refreshed.installed).toEqual({ [id]: version });
  const cached = await catalog.list(1, input, { versions: async () => ({ [other.id]: version }) });
  expect(cached.navigation?.counts).toEqual({ all: 2, installed: 1, updates: 0 });
  expect(cached.installed).toEqual({});
  expect(requests).toEqual(["test", "test", ""]);
});

test("partner department counts and pages follow local installations and updates without reloading", async () => {
  const sales = { openId: "od-catalog-sales", name: "Sales" };
  const design = { openId: "od-catalog-design", name: "Design" };
  const rows = Array.from({ length: 27 }, (_, i) => ({ ...item, id: id.slice(0, -2) + String(i).padStart(2, "0"),
    version: "1.0.2", departments: i < 24 ? [sales] : i === 24 ? [sales, design] : [design], tags: [i < 24 ? "Data" : "Photo"] }));
  const requests: unknown[] = [];
  const { catalog, changeRoute } = fixture(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body.department);
    const results = body.department ? rows.filter(card => card.departments.some(d => d.openId === body.department)) : rows;
    return Response.json({ ...page, page: body.page, total: results.length, tags: ["Data", "Photo"],
      departments: [{ ...sales, count: 25 }, { ...design, count: 3 }], items: results.slice((body.page - 1) * 24, body.page * 24) });
  });
  changeRoute("native");
  const host = { versions: async () => Object.fromEntries(rows.slice(0, 26).map((row, i) => [row.id, i === 24 ? "1.0.1" : "1.0.2"])) };
  const input = { ...query, department: sales.openId, section: "installed" as const };
  const second = await catalog.list(1, { ...input, page: 2 }, host);
  expect(second.items).toEqual([rows[24]!]);
  expect(second.departments.map(d => d.count)).toEqual([25, 2]);
  const updates = await catalog.list(1, { ...input, department: design.openId, section: "updates" }, host);
  expect(updates.items).toEqual([rows[24]!]);
  expect(updates.departments.map(d => d.count)).toEqual([1, 1]);
  expect(updates.tags).toEqual(["Photo"]);
  const other = await catalog.list(1, { ...input, department: design.openId }, host);
  expect(other.total).toBe(2);
  expect(other.departments.map(d => d.count)).toEqual([25, 2]);
  expect(other.navigation?.counts).toEqual({ all: 27, installed: 26, updates: 1 });
  const tagged = await catalog.list(1, { ...input, tags: [" pHoTo "] }, host);
  expect(tagged.tags).toEqual(["Data", "Photo"]);
  expect(tagged.items).toEqual([rows[24]!]);
  expect(tagged.installed).toEqual({ [rows[24]!.id]: "1.0.1" });
  const combined = await catalog.list(1, { ...input, tags: ["Photo", "Data"] }, host);
  expect(combined.items).toEqual([]);
  expect(combined.tags).toEqual(["Data", "Photo"]);
  expect(combined.installed).toEqual({});
  expect(requests).toEqual([null, null]);
  expect((await catalog.list(1, { ...query, department: design.openId }, host)).total).toBe(3);
  expect(requests).toEqual([null, null, design.openId]);
});

test("a new search stops obsolete local scans before they read the next page", async () => {
  const requests: number[] = [];
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const { catalog } = fixture(async (_, init) => {
    const req = JSON.parse(String(init?.body));
    requests.push(req.page);
    if (!req.q) await wait;
    return Response.json({ ...page, total: req.q ? 1 : 60 });
  });
  const stale = catalog.list(0, { ...query, section: "updates" }, { versions: noLocal });
  const fresh = await catalog.list(0, { ...query, q: "report" }, { versions: noLocal });
  resume();
  expect(fresh.total).toBe(1);
  await expect(stale).rejects.toThrow();
  expect(requests).toEqual([1, 1]);
});

test("detail and single-file preview bind the release, whitelist fields and reject mismatched paths", async () => {
  const file = { path: "src/task.py", kind: "text", content: "test", size: 4 };
  const info = { id, version, readme: "# Example", files: [file.path], history: [
    { version, publishedAt: item.updatedAt, downloads: 1, releaseNotes: "New report" },
  ] };
  const { catalog } = fixture(async (_, init) => {
    const req = JSON.parse(String(init?.body));
    if (req.action === "detail") return Response.json({ ...info, downloadUrl: "hidden", visibility: ["private"] });
    return Response.json({ id, version, file: { ...file, token: "private" } });
  });
  expect(await catalog.detail(0, id, version)).toEqual(info);
  expect(await catalog.file(0, id, version, file.path)).toEqual(file);
  await expect(catalog.detail(0, id, "1.0.2")).rejects.toThrow();
  await expect(catalog.file(0, id, version, "other")).rejects.toThrow();
});

test("export validates the signed bytes, writes only the chosen ZIP and omits account credentials", async () => {
  const temp = await mkdtemp(join(tmpdir(), "team-export-"));
  const path = join(temp, "skill.zip");
  const bytes = Buffer.from("mock zip");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let grants = 0, downloads = 0, bad = false;
  const session = fixture(async (url, init) => {
    if (url === ticket.downloadUrl) {
      downloads++;
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      expect(init?.redirect).toBe("error");
      expect(init?.credentials).toBe("omit");
      return new Response(bytes);
    }
    expect(JSON.parse(String(init?.body))).toEqual({ action: "archive", id, version });
    grants++;
    return Response.json({ ...ticket, size: bytes.length, sha256: bad ? ticket.sha256 : sha256 });
  });
  try {
    const { catalog } = session;
    expect(await catalog.archive(0, id, version, async () => undefined)).toBe(false);
    for (const path of ["report", "wrong.exe"]) {
      await expect(catalog.archive(0, id, version, async () => path)).rejects.toThrow("ZIP extension required");
    }
    expect(grants).toBe(0);
    expect(await catalog.archive(0, id, version, async name => {
      expect(name).toBe("report-v1.0.0.zip"); return path;
    }, "report")).toBe(true);
    expect(await readFile(path)).toEqual(bytes);
    bad = true;
    await expect(catalog.archive(0, id, version, async () => path)).rejects.toThrow("archive failed");
    expect(await readFile(path)).toEqual(bytes);
    expect(await readdir(temp)).toEqual(["skill.zip"]);
    await expect(catalog.archive(0, id, version, async () => { session.switchTo("device"); return path; })).rejects.toThrow();
    expect([grants, downloads]).toEqual([2, 2]);
  } finally {
    session.stop();
    await rm(temp, { recursive: true, force: true });
  }
});

test("local pages and updates share one scan, rechecking installations without sending them", async () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ ...item, version: "1.0.1",
    id: id.slice(0, -3) + String(i).padStart(3, "0") }));
  const requests: number[] = [];
  const { catalog } = fixture(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({ action: "list", q: "", tags: [], sort: "smart", department: null, page: body.page });
    requests.push(body.page);
    return Response.json({ ...page, page: body.page, total: rows.length, items: rows.slice((body.page - 1) * 24, body.page * 24) });
  });
  let local = "1.0.0";
  const host = { versions: async (ids: string[]) => Object.fromEntries(ids.map(key => [key, local])) };
  const installed = { ...query, section: "installed" as const };
  expect((await catalog.list(0, installed, host)).total).toBe(300);
  expect((await catalog.list(0, { ...installed, page: 2 }, host)).items[0]?.id).toBe(rows[24]!.id);
  local = "1.0.1";
  expect((await catalog.list(0, { ...query, section: "updates" }, host)).total).toBe(0);
  expect(requests).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
  await catalog.list(0, { ...installed, refresh: true }, host);
  expect(requests).toHaveLength(26);
});

test("local scans expire, isolate filters and accounts and never cache authorization for an action", async () => {
  const clock = spyOn(Date, "now").mockReturnValue(10_000);
  const requests: string[] = [];
  const { catalog, switchTo, stop } = fixture(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body.action);
    if (body.action === "list") return Response.json(page);
    return new Response("denied", { status: 403 });
  });
  const host = { versions: noLocal };
  const input = { ...query, section: "installed" as const };
  try {
    await catalog.list(0, input, host);
    await catalog.list(0, input, host);
    const filtered = { ...input, tags: ["Sales"] };
    await catalog.list(0, filtered, host);
    clock.mockReturnValue(40_001);
    await catalog.list(0, filtered, host);
    await expect(catalog.detail(0, id, version)).rejects.toThrow("HTTP 403");
    await catalog.list(0, filtered, host);
    switchTo("account");
    await catalog.list(1, filtered, host);
    expect(requests).toEqual(["list", "list", "list", "detail", "list", "list"]);
  } finally { stop(); clock.mockRestore(); }
});
