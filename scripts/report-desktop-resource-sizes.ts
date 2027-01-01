import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";

const MIB = 1024 ** 2;

export interface SizeSummary {
  bytes: number;
  mib: number;
  files: number;
}

export interface DesktopResourceSizeReport {
  schema_version: 3;
  platform: "win32-x64";
  root: string;
  total: SizeSummary;
  electron: SizeSummary;
  resources: {
    total: SizeSummary;
    runtime: {
      total: SizeSummary;
      office: SizeSummary;
      node: {
        total: SizeSummary;
        node_modules: SizeSummary;
        npm_cache: SizeSummary;
      };
      python: {
        total: SizeSummary;
        playwright: SizeSummary;
        playwright_driver_node: SizeSummary;
      };
      playwright: SizeSummary;
      agent_cli: SizeSummary;
      uv: SizeSummary;
      tools: {
        total: SizeSummary;
        ripgrep: SizeSummary;
        fd: SizeSummary;
      };
    };
    dashboard: SizeSummary;
    agent: SizeSummary;
    skills: SizeSummary;
    lxeskill: SizeSummary;
    config: SizeSummary;
    branding: SizeSummary;
    wireguard: SizeSummary;
    legal: SizeSummary;
  };
}

const emptySummary = (): SizeSummary => ({ bytes: 0, mib: 0, files: 0 });

const finishSummary = (bytes: number, files: number): SizeSummary => ({
  bytes,
  mib: Number((bytes / MIB).toFixed(2)),
  files,
});

const addSummary = (target: SizeSummary, source: SizeSummary): void => {
  target.bytes += source.bytes;
  target.files += source.files;
  target.mib = Number((target.bytes / MIB).toFixed(2));
};

export const summarizePath = (path: string): SizeSummary => {
  if (!existsSync(path)) return emptySummary();
  const metadata = statSync(path);
  if (metadata.isFile()) return finishSummary(metadata.size, 1);
  if (!metadata.isDirectory()) return emptySummary();

  const summary = emptySummary();
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    addSummary(summary, summarizePath(join(path, entry.name)));
  }
  return summary;
};

const summarizeChildrenExcept = (root: string, excludedNames: ReadonlySet<string>): SizeSummary => {
  if (!existsSync(root)) return emptySummary();
  const summary = emptySummary();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (excludedNames.has(entry.name)) continue;
    addSummary(summary, summarizePath(join(root, entry.name)));
  }
  return summary;
};

export const createDesktopResourceSizeReport = (unpackedRoot: string): DesktopResourceSizeReport => {
  const root = resolve(unpackedRoot);
  if (!existsSync(join(root, "LXE Agent.exe"))) {
    throw new Error(`Windows unpacked desktop executable is missing: ${join(root, "LXE Agent.exe")}`);
  }

  const resourcesRoot = join(root, "resources");
  const runtimeRoot = join(resourcesRoot, "runtime");
  const total = summarizePath(root);
  const runtime = summarizePath(runtimeRoot);
  return {
    schema_version: 3,
    platform: "win32-x64",
    root,
    total,
    electron: summarizeChildrenExcept(root, new Set(["resources"])),
    resources: {
      total: summarizePath(resourcesRoot),
      runtime: {
        total: runtime,
        office: summarizePath(join(runtimeRoot, "office")),
        node: {
          total: summarizePath(join(runtimeRoot, "node")),
          node_modules: summarizePath(join(runtimeRoot, "node", "node_modules")),
          npm_cache: summarizePath(join(runtimeRoot, "node", "npm-cache")),
        },
        python: {
          total: summarizePath(join(runtimeRoot, "python")),
          playwright: summarizePath(join(runtimeRoot, "python", "Lib", "site-packages", "playwright")),
          playwright_driver_node: summarizePath(join(
            runtimeRoot,
            "python",
            "Lib",
            "site-packages",
            "playwright",
            "driver",
            "node.exe",
          )),
        },
        playwright: summarizePath(join(runtimeRoot, "playwright")),
        agent_cli: summarizePath(join(runtimeRoot, "agent-cli")),
        uv: summarizePath(join(runtimeRoot, "uv")),
        tools: {
          total: summarizePath(join(runtimeRoot, "tools")),
          fd: summarizePath(join(runtimeRoot, "tools", "fd.exe")),
          ripgrep: summarizePath(join(runtimeRoot, "tools", "rg.exe")),
        },
      },
      dashboard: summarizePath(join(resourcesRoot, "dashboard")),
      agent: summarizePath(join(resourcesRoot, "agent")),
      skills: summarizePath(join(resourcesRoot, "skills")),
      lxeskill: summarizePath(join(resourcesRoot, "lxeskill")),
      config: summarizePath(join(resourcesRoot, "config")),
      branding: summarizePath(join(resourcesRoot, "branding")),
      wireguard: summarizePath(join(resourcesRoot, "wireguard")),
      legal: summarizePath(join(resourcesRoot, "legal")),
    },
  };
};

export const assertPackagedDesktopResources = (report: DesktopResourceSizeReport): void => {
  const failures: string[] = [];
  if (report.resources.runtime.playwright.files > 0) {
    failures.push("Standalone Chromium must not be packaged; desktop authentication uses Electron");
  }
  const playwrightDriverNode = report.resources.runtime.python.playwright_driver_node;
  if (playwrightDriverNode.files > 0) {
    failures.push(
      `Playwright driver contains a duplicate Node runtime (${playwrightDriverNode.mib} MiB)`,
    );
  }
  if (failures.length > 0) {
    throw new Error(`Packaged desktop resource validation failed: ${failures.join("; ")}`);
  }
};

// Check the finished executable read-only. A correct default icon can still
// leave unreferenced Electron images in the Windows resource table.
export function assertPackagedWindowsIcon(executable: string): void {
  const ico = readFileSync(join(import.meta.dirname, "../apps/desktop/build/icon-win.ico"));
  const expected = Data.IconFile.from(ico).icons;
  const exe = NtExecutable.from(readFileSync(executable), { ignoreCert: true });
  const { entries } = NtExecutableResource.from(exe);
  const groups = Resource.IconGroupEntry.fromEntries(entries);
  const group = groups[0];
  const images = entries.filter(entry => entry.type === 3); // RT_ICON
  if (!group || groups.length !== 1 || group.icons.length !== expected.length || images.length !== expected.length) {
    throw new Error(
      `${executable}: expected one LR group with ${expected.length} icons, ` +
      `found ${groups.length} groups, ${group?.icons.length ?? 0} default icons and ${images.length} images`,
    );
  }
  for (const { width, height, data } of expected) {
    const frame = group.icons.find(icon => icon.width === width && icon.height === height);
    const image = images.find(entry => entry.id === frame?.iconID && entry.lang === group.lang);
    if (!image || !data.isRaw() || !Buffer.from(image.bin).equals(Buffer.from(data.bin))) {
      throw new Error(`${executable}: missing or incorrect ${width || 256}px LR icon`);
    }
  }
}

export const writeDesktopResourceSizeReport = (
  unpackedRoot: string,
  outputPath: string,
): DesktopResourceSizeReport => {
  const report = createDesktopResourceSizeReport(unpackedRoot);
  const destination = resolve(outputPath);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  assertPackagedDesktopResources(report);
  return report;
};

if (import.meta.main) {
  const repositoryRoot = resolve(import.meta.dirname, "..");
  const unpackedRoot = resolve(process.argv[2] ?? join(repositoryRoot, "dist", "desktop", "win-unpacked"));
  const outputPath = resolve(
    process.argv[3] ?? join(repositoryRoot, "dist", "desktop", "desktop-resource-sizes.json"),
  );
  const report = writeDesktopResourceSizeReport(unpackedRoot, outputPath);
  assertPackagedWindowsIcon(join(unpackedRoot, "LXE Agent.exe"));
  console.log(
    `Desktop unpacked size: ${report.total.mib} MiB; runtime: ${report.resources.runtime.total.mib} MiB`,
  );
  console.log(`Desktop resource size report: ${outputPath}`);
}
