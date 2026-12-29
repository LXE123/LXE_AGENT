import { expect, test } from "bun:test";
import { mkdir, writeFile, rm, rename, symlink } from "node:fs/promises";
import { join } from "node:path";
import { WorkspaceFileSearch, DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES } from "../../src/tooling/file-references";
import { invokedSkillNames } from "../../src/tooling/skill-invocations";
import { searchTestTimeout, withSearchFixture } from "./search-fixture";

function referenceTest(
  name: string,
  check: (search: WorkspaceFileSearch, signal: AbortSignal, root: string) => Promise<void>,
  { maxEntries = 50000, extraFiles = 0 } = {},
) {
  test(name, () => withSearchFixture("lxe-references-", async (root, signal) => {
    for (const directory of ["报表", ".hidden", "build", "node_modules"]) {
      signal.throwIfAborted();
      await mkdir(join(root, directory));
    }
    const files = ["报表/销售 统计.xlsx", "销售.txt", ".hidden/secret.txt", ".env", "build/销售.txt", "node_modules/销售.js", ".gitignore"];
    for (const file of files) {
      signal.throwIfAborted();
      await writeFile(join(root, file), file === ".gitignore" ? "报表/\n" : "fixture", { signal });
    }
    for (let i = 0; i < extraFiles; i++) {
      signal.throwIfAborted();
      await writeFile(join(root, `item-${i}.txt`), "x", { signal });
    }
  }, async (root, signal) => {
    const search = new WorkspaceFileSearch(root, { maxResults: 20, maxEntries, excludedDirectories: DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES });
    // A query's signal only cancels that caller. Dispose also stops the shared index scan.
    signal.addEventListener("abort", () => search.dispose(), { once: true });
    try { await check(search, signal, root); } finally { search.dispose(); }
  }), searchTestTimeout);
}

referenceTest("dsh search filters, path completion and hidden files without gitignore exclusion", async (search, signal) => {
  expect((await search.list("", signal)).map(x => x.path)).toEqual(["报表", "销售.txt"]);
  expect((await search.list("销售", signal)).map(x => x.path)).toEqual(["销售.txt", "报表/销售 统计.xlsx"]);
  expect(await search.list("build/", signal)).toEqual([]);
  expect(await search.list("node_modules/", signal)).toEqual([]);
  expect((await search.list(".hidden/", signal)).map(x => x.path)).toEqual([".hidden/secret.txt"]);
  expect((await search.list(".", signal)).map(x => x.path)).toContain(".env");
  expect((await search.list("报表/销售", signal))[0]?.path).toBe("报表/销售 统计.xlsx");
});
referenceTest("bounded index and result count; cancelled requests cannot publish results", async (search, signal) => {
  expect(await search.list("item", signal)).toHaveLength(5);
  expect(await search.list("", signal)).toHaveLength(20);
  const abort = new AbortController(); abort.abort(); await expect(search.list("item", abort.signal)).rejects.toThrow();
  search.dispose(); expect(await search.list("item", signal)).toEqual([]);
}, { maxEntries: 8, extraFiles: 25 });
referenceTest("renames refresh live directory listings and stale fuzzy indexes rebuild", async (search, signal, root) => {
  expect(await search.list("销售", signal)).toHaveLength(2);
  await rename(join(root, "销售.txt"), join(root, "新销售.txt")); search.invalidate();
  expect((await search.list("销售", signal)).map(x => x.path)).toContain("销售.txt");
  for (let i = 0; i < 100; i++) {
    if ((await search.list("新销售", signal)).length) break;
    await Bun.sleep(5);
  }
  expect((await search.list("新销售", signal))[0]?.path).toBe("新销售.txt");
  await rm(join(root, "报表/销售 统计.xlsx")); expect(await search.list("报表/", signal)).toEqual([]);
});
referenceTest("workspace traversal, absolute paths and symlinks never enter candidates", async (search, signal, root) => {
  for (const path of ["../", "/tmp/", "C:\\Users\\", "报表/../../", "报表\0/"]) expect(await search.list(path, signal)).toEqual([]);
  await symlink(join(root, "报表"), join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  expect(await search.list("linked/", signal)).toEqual([]); expect(await search.list("linked", signal)).toEqual([]);
});
test("explicit skill grammar dedupes names and rejects paths and attached punctuation", () => {
  expect(invokedSkillNames("请使用 /office-xlsx 然后 /office-docx /office-xlsx")).toEqual(["office-xlsx", "office-docx"]);
  expect(invokedSkillNames("/abc def")).toEqual(["abc"]);
  expect(invokedSkillNames("/商品精修\n/关键词-分析2 /商品精修 /café")).toEqual(["商品精修", "关键词-分析2", "café"]);
  expect(invokedSkillNames("/office-xlsx/a /office-xlsx。 5/8 x/office-xlsx")).toEqual([]);
});
