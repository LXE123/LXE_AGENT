import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { createLogger } from "@lxe/core";
import type { DesktopZiniaoApp, DesktopZiniaoVersion } from "@lxe/desktop-protocol";
import { diagnostic, missing, run } from "../workspace-apps/process";
import { readRegistry, type RegistryRecord } from "../workspace-apps/registry";

const logger = createLogger("desktop.ziniao");
const windowsApps = [
  { name: "ziniao.exe", version: "v6" },
  { name: "superbrowser.exe", version: "v5" },
] as const;

interface DetectionOptions {
  platform?: NodeJS.Platform;
  registry?: () => Promise<{ records: RegistryRecord[] }>;
  exists?: (path: string, kind: "file" | "directory") => Promise<boolean>;
  mdfind?: () => Promise<string>;
  home?: string;
  logError?: (message: string) => void;
}

async function exists(path: string, kind: "file" | "directory"): Promise<boolean> {
  const info = await stat(path);
  return kind === "file" ? info.isFile() : info.isDirectory();
}

const findMacBundles = () => run("/usr/bin/mdfind", ["-0", "kMDItemCFBundleIdentifier == 'com.ziniao.fzzixun'"]);

export async function detectZiniaoApps(options: DetectionOptions = {}): Promise<DesktopZiniaoApp[]> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32" && platform !== "darwin") return [];

  const matches = new Map<string, DesktopZiniaoApp>();
  const logError = options.logError ?? (message => logger.warn("ziniao_app_detection_failed", { observed_error: message }));
  const check = options.exists ?? exists;
  async function add(path: string, version: DesktopZiniaoVersion): Promise<boolean> {
    const key = platform === "win32" ? win32.normalize(path).toLowerCase() : posix.normalize(path);
    if (matches.has(key)) return true;
    try {
      if (!await check(path, platform === "win32" ? "file" : "directory")) return false;
      matches.set(key, { path, version });
      return true;
    } catch (error) {
      if (!missing(error)) logError(diagnostic(error));
      return false;
    }
  }

  try {
    if (platform === "win32") {
      const { records } = await (options.registry ?? readRegistry)();
      for (const { displayIcon, installLocation } of records) {
        const icon = typeof displayIcon === "string"
          ? displayIcon.trim().replace(/,\s*-?\d+\s*"?$/u, "").trim().replace(/^"|"$/gu, "")
          : "";
        const app = windowsApps.find(({ name }) => name === win32.basename(icon).toLowerCase());
        if (app && win32.isAbsolute(icon) && await add(icon, app.version)) continue;
        const directory = typeof installLocation === "string" ? installLocation.trim().replace(/^"|"$/gu, "") : "";
        if (win32.isAbsolute(directory)) {
          for (const { name, version } of windowsApps) await add(win32.join(directory, name), version);
        }
      }
    } else {
      await add("/Applications/ziniao.app", "v6");
      await add(posix.join(options.home ?? homedir(), "Applications", "ziniao.app"), "v6");
      const locations = await (options.mdfind ?? findMacBundles)();
      for (const path of locations.split("\0")) {
        if (posix.isAbsolute(path) && posix.extname(path).toLowerCase() === ".app") await add(path, "v6");
      }
    }
  } catch (error) {
    logError(diagnostic(error));
  }
  return [...matches.values()].sort((a, b) => b.version.localeCompare(a.version));
}
