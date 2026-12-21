import { app, BrowserWindow, session, type WebContents } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { BrowserStorageAction, BrowserStorageMode } from "@lxe/desktop-protocol";
import { ManualToolsService } from "../../src/main/manual-tools/service";

const [root, port, phase] = process.argv.slice(2) as [string, string, string];
const url = `http://127.0.0.1:${port}/`;
app.setPath("userData", root);
app.setPath("sessionData", root);
if (process.platform === "win32") app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});

void app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  const directory = join(root, "工作区");
  const removable = join(root, "removable");
  mkdirSync(directory, { recursive: true });
  const lookup = Promise.withResolvers<string>();
  const pending = Promise.withResolvers<string>();
  const service = new ManualToolsService(() => win, root, async id => {
    if (id === "missing") return undefined;
    if (id === "offline") return removable;
    if (id === "delayed") return lookup.promise;
    if (id.startsWith("pending")) await pending.promise;
    return id === "other" || id === "pending-b" ? root : directory;
  });
  const input = (sessionId: string) => ({ sessionId, id: "tab-" + sessionId });
  const current = () => service.browsers.storage.mode;
  const change = (action: BrowserStorageAction, owner = "a", mode: BrowserStorageMode = current()) =>
    service.call({ operation: "browser.changeStorage", input: { ...input(owner), current: mode, action } });
  async function open(owner: string) {
    await service.call({ operation: "browser.create", input: input(owner) });
    const wc = service.browsers.tabs(owner)[0]!.contents!;
    await wc.loadURL(url);
    return wc;
  }
  async function write(wc: WebContents, value: string) {
    await wc.executeJavaScript(`localStorage.fixture = '${value}'; document.cookie = 'fixture=${value}; Max-Age=3600'`);
  }
  async function check(wc: WebContents, value?: string) {
    assert.equal(await wc.executeJavaScript("localStorage.fixture"), value);
    assert.deepEqual((await wc.session.cookies.get({ name: "fixture" })).map(cookie => cookie.value), value ? [value] : []);
  }

  if (phase === "initial") {
    assert.equal(current(), "workspace");
    const a = await open("a");
    assert(a.session.isPersistent());
    if (process.platform !== "win32") assert.equal(statSync(join(root, "sidebar-browser")).mode & 0o077, 0);
    mkdirSync(removable);
    await write(await open("offline"), "offline");
    rmdirSync(removable);
    await write(a, "one");
    await service.closeSession("a");
    await service.forgetSession("a");
    await check(await open("b"), "one");
    const other = await open("other");
    await check(other);
    await write(other, "two");
  } else if (phase === "workspace") {
    assert.equal(current(), "workspace");
    await assert.rejects(change("clear", "missing", "session"), /storage changed/);
    await assert.rejects(change("clear", "missing"), /workspace not found/);
    await assert.rejects(open("offline"), /ENOENT/);
    await change("clear", "offline");
    mkdirSync(removable);
    await check(await open("offline"));
    const a = await open("a"), b = await open("b"), other = await open("other");
    await check(a, "one");
    await check(b, "one");
    await check(other, "two");
    const old = a.session;
    const same = service.call({ operation: "browser.create", input: input("pending-a") });
    const separate = service.call({ operation: "browser.create", input: input("pending-b") });
    await change("clear");
    assert(a.isDestroyed() && b.isDestroyed());
    pending.resolve(directory);
    await Promise.all([assert.rejects(same, /storage changed/), separate]);
    assert.equal(service.browsers.tabs("pending-b")[0]?.contents?.session, other.session);
    assert.deepEqual(await old.cookies.get({ name: "fixture" }), []);
    await check(await open("a"));
    await check(other, "two");
    const late = service.call({ operation: "browser.create", input: input("delayed") });
    const staleClear = change("clear", "delayed");
    await change("session");
    lookup.resolve(directory);
    await Promise.all([assert.rejects(late, /storage changed/), assert.rejects(staleClear, /storage changed/)]);
    assert.equal(service.browsers.tabs("delayed").length, 0);
    assert(other.isDestroyed());
    await assert.rejects(change("clearAll", "a", "workspace"), /storage changed/);
    const first = await open("a"), second = await open("b");
    await check(first);
    await write(first, "private");
    await check(second);
    await write(second, "another");
    await write(await open("other"), "unopened");
  } else if (phase === "session") {
    assert.equal(current(), "session");
    await service.forgetSession("other");
    await check(await open("other"));
    const a = await open("a"), b = await open("b");
    await check(a, "private");
    await check(b, "another");
    await service.closeSession("a");
    await service.forgetSession("a");
    await check(await open("a"));
    await check(b, "another");
    await change("clear", "a");
    await check(b, "another");
    await session.defaultSession.cookies.set({ url, name: "separate", value: "yes" });
    await change("clearAll");
    assert(b.isDestroyed());
    await check(await open("b"));
    assert.equal((await session.defaultSession.cookies.get({ name: "separate" })).length, 1);
    // Simulate a Chromium cleanup failure after the new mapping has been committed.
    const retiring = await open("failure");
    await write(retiring, "retired");
    retiring.session.clearData = async () => { throw new Error("fixture cleanup failed"); };
    await assert.rejects(change("temporary"), /fixture cleanup failed/);
    assert(retiring.isDestroyed());
    assert.equal(current(), "temporary");
    const temp = await open("a");
    assert(!temp.session.isPersistent());
    await check(temp);
    await write(temp, "short");
    await check(await open("b"), "short");
    await check(await open("other"));
  } else {
    assert.equal(phase, "temporary");
    assert.equal(current(), "temporary");
    await check(await open("a"));
    await service.browsers.storage.flush();
    assert.deepEqual(readdirSync(join(root, "sidebar-browser")), ["index.json"]);
    await change("workspace");
    const a = await open("a"), other = await open("other");
    await check(a);
    await check(other);
    const first = a.session.cookies, second = other.session.cookies;
    const flushFirst = first.flushStore, flushSecond = second.flushStore;
    let finished = false;
    try {
      first.flushStore = async () => { throw new Error("fixture flush failed"); };
      second.flushStore = async () => {
        await new Promise(resolve => setImmediate(resolve));
        await flushSecond.call(second);
        finished = true;
      };
      await assert.rejects(service.browsers.storage.flush(), /fixture flush failed/);
      assert(finished, "flush must wait for the other profile even when one write fails");
    } finally {
      first.flushStore = flushFirst;
      second.flushStore = flushSecond;
    }
  }
  await service.stop();
  win.destroy();
  console.log("STORAGE_OK " + phase);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
