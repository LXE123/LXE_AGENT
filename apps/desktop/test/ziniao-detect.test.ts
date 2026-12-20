import { describe, expect, mock, test } from "bun:test";
import { detectZiniaoApps } from "../src/main/config-store/ziniao-detect";

describe("detectZiniaoApps", () => {
  const v5 = "D:\\SuperBrowser\\5.286.1.26\\SuperBrowser.exe";
  const v6 = "D:\\RPA\\紫鸟 客户端\\ziniao.exe";
  const systemApp = "/Applications/ziniao.app";
  const home = "/Users/test";
  const userApp = home + "/Applications/ziniao.app";
  const customApp = "/Volumes/工具/紫鸟 客户端.app";

  test("identifies installed Windows executables by filename and prefers v6 across uninstall records", async () => {
    const records = [
      { displayName: "紫鸟浏览器专业版", displayIcon: v5 },
      { displayName: "renamed", displayIcon: `"${v6}",0` },
      { displayName: "duplicate", displayIcon: v6.toUpperCase() + ",-1" },
      { displayName: "stale", displayIcon: "E:\\old\\ziniao.exe,0" },
      { displayName: "紫鸟", displayIcon: "E:\\other.exe,0" },
    ];
    const installed = [v5, v6, "E:\\other.exe"].map(path => path.toLowerCase());
    const apps = await detectZiniaoApps({
      platform: "win32", registry: async () => ({ records }),
      exists: async (path, kind) => kind === "file" && installed.includes(path.toLowerCase()),
    });
    expect(apps).toEqual([{ path: v6, version: "v6" }, { path: v5, version: "v5" }]);
  });

  test("falls back to InstallLocation for missing and unusable icons", async () => {
    const records = [
      { displayName: "v5", installLocation: "D:\\SuperBrowser\\5.286.1.26" },
      { displayName: "v6", displayIcon: "C:\\stale\\ziniao.exe,0", installLocation: '"D:\\RPA\\紫鸟 客户端"' },
    ];
    const apps = await detectZiniaoApps({
      platform: "win32", registry: async () => ({ records }),
      exists: async path => [v5.toLowerCase(), v6.toLowerCase()].includes(path.toLowerCase()),
    });
    expect(apps).toEqual([{ path: v6, version: "v6" }, { path: "D:\\SuperBrowser\\5.286.1.26\\superbrowser.exe", version: "v5" }]);
  });

  test("logs the actual registry failure and returns no matches", async () => {
    const logError = mock();
    const apps = await detectZiniaoApps({
      platform: "win32", registry: async () => { throw new Error("OpenSubKey: Access denied (0x80070005)"); }, logError,
    });
    expect(apps).toEqual([]);
    expect(logError).toHaveBeenCalledWith("OpenSubKey: Access denied (0x80070005)");
  });

  test("checks system and user Applications before verified Spotlight matches", async () => {
    const apps = await detectZiniaoApps({
      platform: "darwin", home,
      exists: async (path, kind) => kind === "directory" && [systemApp, userApp, customApp].includes(path),
      mdfind: async () => [customApp, systemApp, "/missing.app", ""].join("\0"),
    });
    expect(apps).toEqual([systemApp, userApp, customApp].map(path => ({ path, version: "v6" })));
  });

  test("retains Applications matches and logs the error if mdfind is unavailable", async () => {
    const logError = mock();
    const apps = await detectZiniaoApps({
      platform: "darwin", home, exists: async path => path === systemApp,
      mdfind: async () => { throw new Error("spawn /usr/bin/mdfind ENOENT"); }, logError,
    });
    expect(apps).toEqual([{ path: systemApp, version: "v6" }]);
    expect(logError).toHaveBeenCalledWith("spawn /usr/bin/mdfind ENOENT");
  });

  test("skips detection sources on Linux", async () => {
    const registry = mock(async () => ({ records: [] }));
    const mdfind = mock(async () => "");
    expect(await detectZiniaoApps({ platform: "linux", registry, mdfind })).toEqual([]);
    expect(registry).not.toHaveBeenCalled();
    expect(mdfind).not.toHaveBeenCalled();
  });
});
