import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";
import {
  assertPackagedDesktopResources,
  assertPackagedWindowsIcon,
  createDesktopResourceSizeReport,
  writeDesktopResourceSizeReport,
} from "../../../scripts/report-desktop-resource-sizes";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("desktop resource size report", () => {
  test("checks the packaged LR group and rejects missing, stale or extra images", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-icon-"));
    temporaryRoots.push(root);
    const path = join(root, "LXE Agent.exe");
    const ico = readFileSync("apps/desktop/build/icon-win.ico");
    const frames = Data.IconFile.from(ico).icons.map(icon => icon.data);
    const check = (icons: typeof frames, extra = false) => {
      const exe = NtExecutable.createEmpty(false, false);
      const resources = NtExecutableResource.from(exe);
      Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 1033, icons);
      if (extra) {
        resources.entries.push({ type: 3, id: 99, lang: 1033, codepage: 0, bin: new ArrayBuffer(8) });
      }
      resources.outputResource(exe);
      writeFileSync(path, Buffer.from(exe.generate()));
      assertPackagedWindowsIcon(path);
    };

    expect(() => check(frames)).not.toThrow();
    expect(() => check(frames.slice(-1))).toThrow("one LR group");
    expect(() => check(frames, true)).toThrow("one LR group");
    const stale = Data.RawIconItem.from(new ArrayBuffer(8), 16, 16, 32);
    expect(() => check([stale, ...frames.slice(1)])).toThrow("16px LR icon");
  });

  test("reports Electron and managed runtime sections without double counting", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-resource-sizes-"));
    temporaryRoots.push(root);
    const resources = join(root, "resources");
    const runtime = join(resources, "runtime");
    mkdirSync(join(runtime, "node", "node_modules"), { recursive: true });
    mkdirSync(join(runtime, "python", "Lib", "site-packages", "playwright", "driver"), {
      recursive: true,
    });
    mkdirSync(join(runtime, "playwright"), { recursive: true });
    mkdirSync(join(runtime, "tools"), { recursive: true });
    writeFileSync(join(root, "LXE Agent.exe"), Buffer.alloc(11));
    writeFileSync(join(runtime, "node", "node.exe"), Buffer.alloc(13));
    writeFileSync(join(runtime, "node", "node_modules", "module.js"), Buffer.alloc(17));
    writeFileSync(join(runtime, "python", "python.exe"), Buffer.alloc(19));
    writeFileSync(join(runtime, "tools", "rg.exe"), Buffer.alloc(29));
    writeFileSync(join(runtime, "tools", "fd.exe"), Buffer.alloc(7));

    const reportPath = `${root}.json`;
    temporaryRoots.push(reportPath);
    const report = writeDesktopResourceSizeReport(root, reportPath);

    expect(JSON.parse(readFileSync(reportPath, "utf8"))).toEqual(report);
    expect(report.schema_version).toBe(3);
    expect(report).not.toHaveProperty("budgets");
    expect(report.total.bytes).toBe(96);
    expect(report.electron.bytes).toBe(11);
    expect(report.resources.runtime.total.bytes).toBe(85);
    expect(report.resources.runtime.node.node_modules.bytes).toBe(17);
    expect(report.resources.runtime.node.npm_cache.bytes).toBe(0);
    expect(report.resources.runtime.office.bytes).toBe(0);
    expect(report.resources.runtime.python.playwright_driver_node.bytes).toBe(0);
    expect(report.resources.runtime.uv.bytes).toBe(0);
    expect(report.resources.runtime.tools.total.bytes).toBe(36);
    expect(report.resources.runtime.tools.fd.bytes).toBe(7);
    expect(report.resources.runtime.tools.ripgrep.bytes).toBe(29);
    expect(() => assertPackagedDesktopResources(report)).not.toThrow();
    mkdirSync(join(runtime, "office"));
    writeFileSync(join(runtime, "office", "engine.exe"), Buffer.alloc(41));
    const withOffice = createDesktopResourceSizeReport(root);
    expect(withOffice.resources.runtime.office.bytes).toBe(41);
    expect(withOffice.resources.runtime.total.bytes).toBe(126);
    expect(withOffice.total.bytes).toBe(137);
    writeFileSync(join(runtime, "playwright", "chrome.exe"), Buffer.alloc(23));
    expect(() => assertPackagedDesktopResources(createDesktopResourceSizeReport(root))).toThrow("Standalone Chromium must not be packaged");
  });

  test("rejects a packaged Playwright driver containing its duplicate Node runtime", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-playwright-node-"));
    temporaryRoots.push(root);
    const driver = join(
      root,
      "resources",
      "runtime",
      "python",
      "Lib",
      "site-packages",
      "playwright",
      "driver",
    );
    mkdirSync(driver, { recursive: true });
    writeFileSync(join(root, "LXE Agent.exe"), "desktop", "utf8");
    writeFileSync(join(driver, "node.exe"), Buffer.alloc(1024));

    const report = createDesktopResourceSizeReport(root);

    expect(report.resources.runtime.python.playwright_driver_node).toMatchObject({
      bytes: 1024,
      files: 1,
    });
    const reportPath = `${root}.json`;
    temporaryRoots.push(reportPath);
    expect(() => writeDesktopResourceSizeReport(root, reportPath)).toThrow(
      "Playwright driver contains a duplicate Node runtime",
    );
    expect(JSON.parse(readFileSync(reportPath, "utf8"))).toEqual(report);
  });
});
