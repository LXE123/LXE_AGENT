import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceApplications } from "../src/main/workspace-apps/service";
import { workspaceDirectory } from "../src/main/workspace-directory";

test("opens only actual absolute directories and preserves filesystem and OS errors", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-workspace-open-"));
  try {
    const opened: string[] = [];
    const service = new WorkspaceApplications({
      icon: async () => "",
      openPath: async directory => {
        opened.push(directory);
        return opened.length === 1 ? "OS refused folder" : "";
      },
    });
    await expect(service.open(root)).rejects.toThrow("OS refused folder");
    await service.open(root);
    await expect(service.open("relative")).rejects.toThrow("absolute directory");
    expect(opened).toEqual([realpathSync.native(root), realpathSync.native(root)]);
    expect(() => workspaceDirectory("relative")).toThrow("absolute directory");
    expect(() => workspaceDirectory("https://example.com")).toThrow("absolute directory");
    expect(() => workspaceDirectory(join(root, "missing"))).toThrow("ENOENT");
    writeFileSync(join(root, "file.txt"), "hello");
    expect(() => workspaceDirectory(join(root, "file.txt"))).toThrow("not a directory");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
