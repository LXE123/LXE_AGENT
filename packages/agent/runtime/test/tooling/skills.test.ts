import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_SKILL_MANIFEST_BYTES,
  SkillCatalog,
  buildSkillIndexPrompt,
  safeSkillReference,
} from "../../src/tooling/skills";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("skill context", () => {
  test("every bundled Skill supplies a server-compatible Chinese display name", () => {
    const root = join(import.meta.dir, "../../../../..");
    const catalog = new SkillCatalog(root, join(root, "missing-user-skills"), { sharedSkillsRoot: false });
    catalog.forceRefresh();
    const entries = catalog.entries().filter(entry => entry.source === "repository");
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      const label = entry.manifest?.name_zh ?? "";
      expect(label, entry.location).toMatch(/^(?![=+@-])(?:[^\p{C}\p{Z}]| ){1,80}$/u);
    }
  });

  test("only bundled metadata supplies display labels and catalog refresh updates them", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-labels-"));
    roots.push(root);
    const write = (folder: string, name: string, label: string) => {
      const dir = join(root, folder, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), [
        "---", "name: " + name, "description: Test", "metadata:", "  name_zh: " + label, "---", "",
      ].join("\n"));
    };
    write("skills", "demo", "预置中文名");
    write("user", "personal", "个人中文名");
    write("shared", "community", "共享中文名");
    const catalog = new SkillCatalog(root, join(root, "user"), { sharedSkillsRoot: join(root, "shared") });
    catalog.forceRefresh();
    expect(catalog.list()).toHaveLength(3);
    expect(Object.fromEntries(catalog.bundledSkillLabels())).toEqual({ demo: "预置中文名" });
    expect(catalog.buildPrompt()).not.toContain("中文名");
    write("skills", "demo", "新的中文名");
    catalog.forceRefresh();
    expect(Object.fromEntries(catalog.bundledSkillLabels())).toEqual({ demo: "新的中文名" });
  });

  test("cached readers never touch disk; concurrent uses share a scan and failed refreshes can retry", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-use-")); roots.push(root);
    const directory = join(root, "skills", "demo"); mkdirSync(directory, { recursive: true });
    const path = join(directory, "SKILL.md");
    writeFileSync(path, "---\nname: demo\ndescription: First\n---\n", "utf8");
    const catalog = new SkillCatalog(root, join(root, "user"), { sharedSkillsRoot: false });
    const scan = spyOn(catalog, "forceRefresh");
    try {
      const first = catalog.refreshForUse();
      expect(catalog.refreshForUse()).toBe(first);
      await first;
      expect(scan).toHaveBeenCalledTimes(1);
      const snapshot = catalog.snapshot();
      rmSync(directory, { recursive: true });
      expect(catalog.list()).toHaveLength(1);
      expect(catalog.entries()).toHaveLength(1);
      expect(catalog.diagnostics()).toEqual([]);
      expect(catalog.get("demo")?.description).toBe("First");
      expect(catalog.snapshot()).toBe(snapshot);
      expect(scan).toHaveBeenCalledTimes(1);
      await catalog.refreshForUse();
      expect(catalog.list()).toEqual([]);
      expect(snapshot.names).toEqual(["demo"]);
      mkdirSync(directory); writeFileSync(path, "broken", "utf8");
      await expect(catalog.refreshForUse()).rejects.toThrow("missing YAML frontmatter");
      expect(catalog.list()).toEqual([]);
      writeFileSync(path, "---\nname: renamed\ndescription: Second\n---\n", "utf8");
      await catalog.refreshForUse();
      expect(catalog.snapshot().names).toEqual(["renamed"]);
      expect(scan).toHaveBeenCalledTimes(4);
    } finally { scan.mockRestore(); }
  });
  test("indexes allowed skill manifests and points the agent to their source", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-"));
    roots.push(root);
    mkdirSync(join(root, "skills", "demo"), { recursive: true });
    writeFileSync(join(root, "skills", "demo", "SKILL.md"), [
      "---", "name: demo", "type: default", "description: Demo workflow",
      "commands:", "  - lxeskill demo run", "---", "# Demo", "",
    ].join("\n"), "utf8");
    mkdirSync(join(root, "skills", "blocked"), { recursive: true });
    writeFileSync(join(root, "skills", "blocked", "SKILL.md"), [
      "---", "name: blocked", "type: internal", "description: Hidden",
      "commands:", "  - lxeskill hidden run", "---", "",
    ].join("\n"), "utf8");
    const prompt = buildSkillIndexPrompt(root, { allowedTypes: new Set(["default"]) });
    expect(prompt).toContain("- demo (default): Demo workflow");
    expect(prompt).toContain(`Instructions: ${join(root, "skills", "demo", "SKILL.md").replaceAll("\\", "/")}`);
    expect(prompt).not.toContain("Commands:");
    expect(prompt).not.toContain("lxeskill demo run");
    expect(prompt).not.toContain("blocked");
    expect(prompt).not.toContain("lxeskill hidden run");
  });

  test("filters unregistered types as default across all sources only with a dictionary", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-types-")); roots.push(root);
    for (const [directory, name, type] of [
      ["skills", "repo-planner", "productivity"], ["user", "user-planner", "productivity"],
      ["shared", "shared-planner", "productivity"], ["skills", "orders", "amazon_fba"],
    ] as const) {
      const path = join(root, directory, name);
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, "SKILL.md"), `---\nname: ${name}\ndescription: Planner\nmetadata:\n  type: ${type}\n---\n`);
    }
    const catalog = new SkillCatalog(root, join(root, "user"), { sharedSkillsRoot: join(root, "shared") });
    catalog.forceRefresh();
    const allowedTypes = new Set(["default"]);
    expect(catalog.snapshot({ allowedTypes }).names).toEqual([]);
    const knownTypes = new Set(["default", "amazon_fba"]);
    const options = { allowedTypes, knownTypes };
    const snapshot = catalog.snapshot(options);
    expect(snapshot.names).toEqual(["repo-planner", "shared-planner", "user-planner"]);
    expect(catalog.get("user-planner", options)?.type).toBe("productivity");
    expect(catalog.snapshot({ knownTypes, allowedTypes: new Set(["productivity", "amazon_fba"]) }).names).toEqual(["orders"]);
    expect(catalog.snapshot({ ...options, knownTypes: new Set() }).names).toContain("orders");
    knownTypes.add("productivity");
    expect(catalog.snapshot(options).names).toEqual([]);
    expect(snapshot.names).toHaveLength(3);
    expect(catalog.get("user-planner", options)).toBeUndefined();
    expect(catalog.snapshot({ ...options, allowedTypes: new Set(["*"]), disabledNames: new Set(["orders"]) }).names)
      .toEqual(snapshot.names);
  });

  test("treats SKILL.md as a package boundary while discovering nested skill groups", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-boundary-"));
    roots.push(root);
    mkdirSync(join(root, "skills", "demo", "references", "nested"), { recursive: true });
    mkdirSync(join(root, "skills", "group", "nested"), { recursive: true });
    writeFileSync(
      join(root, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: Demo workflow\n---\n",
      "utf8",
    );
    writeFileSync(join(root, "skills", "demo", "references", "skill.md"), "# Reference only\n", "utf8");
    writeFileSync(join(root, "skills", "demo", "references", "nested", "SKILL.md"), "# Not a skill\n", "utf8");
    writeFileSync(
      join(root, "skills", "group", "nested", "SKILL.md"),
      "---\nname: nested\ndescription: Nested workflow\n---\n",
      "utf8",
    );

    const catalog = new SkillCatalog(root, join(root, "missing-user"), { sharedSkillsRoot: false });
    catalog.forceRefresh();
    expect(catalog.list().map((skill) => skill.name)).toEqual(["demo", "nested"]);
  });

  test("uses absolute repository instructions when skills live outside the workspace", () => {
    const resourceRoot = mkdtempSync(join(tmpdir(), "lxe-skill-resource-"));
    const workspaceRoot = mkdtempSync(join(tmpdir(), "lxe-skill-workspace-"));
    roots.push(resourceRoot, workspaceRoot);
    const skillPath = join(resourceRoot, "skills", "demo", "SKILL.md");
    mkdirSync(join(resourceRoot, "skills", "demo"), { recursive: true });
    mkdirSync(join(workspaceRoot, "skills", "demo"), { recursive: true });
    writeFileSync(skillPath, "---\nname: demo\ndescription: Bundled workflow\n---\n# Bundled\n", "utf8");
    writeFileSync(
      join(workspaceRoot, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: Workspace shadow\n---\n# Shadow\n",
      "utf8",
    );

    const catalog = new SkillCatalog(resourceRoot, join(resourceRoot, "missing-user"), { sharedSkillsRoot: false });
    catalog.forceRefresh();
    const normalizedSkillPath = skillPath.replaceAll("\\", "/");
    expect(catalog.buildPrompt({}, workspaceRoot)).toContain(`Instructions: ${normalizedSkillPath}`);
    expect(catalog.buildPrompt({}, workspaceRoot)).not.toContain("Instructions: skills/demo/SKILL.md");
  });

  test("keeps repository and user skill paths absolute across session working directories", () => {
    const worktree = mkdtempSync(join(tmpdir(), "lxe-skill-worktree-"));
    roots.push(worktree);
    const directory = join(worktree, "packages", "app");
    mkdirSync(directory, { recursive: true });
    mkdirSync(join(worktree, "skills", "demo"), { recursive: true });
    writeFileSync(
      join(worktree, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: Worktree skill\n---\n# Demo\n",
      "utf8",
    );
    const userRoot = join(worktree, "var", "skills");
    mkdirSync(join(userRoot, "personal"), { recursive: true });
    writeFileSync(join(userRoot, "personal", "SKILL.md"), "---\nname: personal\ndescription: User skill\n---\n", "utf8");
    const catalog = new SkillCatalog(worktree, userRoot, { sharedSkillsRoot: false });
    catalog.forceRefresh();
    const prompt = catalog.buildPrompt({}, {
      directory,
      worktree,
    });
    expect(prompt).toContain(`Instructions: ${join(worktree, "skills", "demo", "SKILL.md").replaceAll("\\", "/")}`);
    expect(prompt).toContain(`Instructions: ${join(userRoot, "personal", "SKILL.md").replaceAll("\\", "/")}`);
    expect(prompt).toBe(catalog.buildPrompt({}, worktree));
  });

  test("prefers repository skills, refreshes by signature, and validates references", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-catalog-"));
    roots.push(root);
    const userRoot = join(root, "user-skills");
    mkdirSync(join(root, "skills", "demo", "references"), { recursive: true });
    mkdirSync(join(userRoot, "demo"), { recursive: true });
    writeFileSync(join(root, "skills", "demo", "references", "help.md"), "help", "utf8");
    writeFileSync(join(root, "skills", "demo", "SKILL.md"), [
      "---", "name: demo", "type: default", "description: Repository version", "---", "# Demo", "",
    ].join("\n"), "utf8");
    writeFileSync(join(userRoot, "demo", "SKILL.md"), "---\nname: demo\ndescription: User version\n---\n", "utf8");
    const catalog = new SkillCatalog(root, userRoot, { sharedSkillsRoot: false });
    catalog.forceRefresh();
    expect(catalog.get("demo")?.description).toBe("Repository version");
    expect(catalog.get("demo")?.references).toEqual([{ path: "references/help.md", description: "" }]);
    expect(catalog.diagnostics()).toEqual([expect.objectContaining({
      code: "user_skill_shadowed",
      skill_name: "demo",
      repository_path: join(root, "skills", "demo", "SKILL.md"),
      user_path: join(userRoot, "demo", "SKILL.md"),
    })]);

    writeFileSync(join(root, "skills", "demo", "SKILL.md"), [
      "---", "name: demo", "type: default", "description: Repository version updated", "---", "# Demo", "",
    ].join("\n"), "utf8");
    catalog.forceRefresh();
    expect(catalog.get("demo")?.description).toBe("Repository version updated");

    mkdirSync(join(root, "skills", "legacy"), { recursive: true });
    writeFileSync(join(root, "skills", "legacy", "SKILL.md"), [
      "---", "name: legacy", "references:", "  - path: ../outside.md", "---", "Body", "",
    ].join("\n"), "utf8");
    catalog.forceRefresh();
    expect(catalog.get("legacy")?.references).toEqual([]);
  });

  test("auto-discovers nested references directory and skips hidden or escaped entries", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-refs-"));
    roots.push(root);
    const skillRoot = join(root, "skills", "demo");
    mkdirSync(join(skillRoot, "references", "nested"), { recursive: true });
    mkdirSync(join(skillRoot, "references", ".hidden-dir"), { recursive: true });
    mkdirSync(join(skillRoot, "references", "node_modules"), { recursive: true });
    mkdirSync(join(skillRoot, "assets"), { recursive: true });
    writeFileSync(join(skillRoot, "references", "b-guide.md"), "guide", "utf8");
    writeFileSync(join(skillRoot, "references", "nested", "a-spec.md"), "spec", "utf8");
    writeFileSync(join(skillRoot, "references", ".hidden.md"), "hidden", "utf8");
    writeFileSync(join(skillRoot, "references", ".hidden-dir", "ignored.md"), "ignored", "utf8");
    writeFileSync(join(skillRoot, "references", "node_modules", "ignored.md"), "ignored", "utf8");
    writeFileSync(join(skillRoot, "assets", "template.txt"), "template", "utf8");
    writeFileSync(join(root, "outside.md"), "secret", "utf8");
    symlinkSync(join(root, "outside.md"), join(skillRoot, "references", "escaped.md"));
    writeFileSync(join(skillRoot, "SKILL.md"), "---\nname: demo\ndescription: Demo\n---\n# Demo\n", "utf8");

    const catalog = new SkillCatalog(root, join(root, "user-skills"), { sharedSkillsRoot: false });
    catalog.forceRefresh();
    expect(catalog.get("demo")?.references).toEqual([
      { path: "references/b-guide.md", description: "" },
      { path: "references/nested/a-spec.md", description: "" },
    ]);
    expect(() => safeSkillReference(skillRoot, "../outside.md")).toThrow("skill reference escapes its root");
  });

  test("ignores legacy command and commands fields even when skills share a command", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-commands-"));
    roots.push(root);
    mkdirSync(join(root, "skills", "plural"), { recursive: true });
    mkdirSync(join(root, "skills", "legacy"), { recursive: true });
    writeFileSync(join(root, "skills", "plural", "SKILL.md"), [
      "---", "name: plural", "commands:", "  - scripts.one", "  - scripts.two", "---", "",
    ].join("\n"), "utf8");
    writeFileSync(join(root, "skills", "legacy", "SKILL.md"), [
      "---", "name: legacy", "command: scripts.two", "---", "",
    ].join("\n"), "utf8");
    const catalog = new SkillCatalog(root, join(root, "missing-user"), { sharedSkillsRoot: false });
    catalog.forceRefresh();
    const manifests = catalog.list();
    expect(manifests.map(manifest => manifest.name)).toEqual(["legacy", "plural"]);
    for (const manifest of manifests) expect(manifest).not.toHaveProperty("commands");
    expect(catalog.diagnostics()).toEqual([]);
  });

  test("reuses immutable filtered snapshots until an explicit refresh", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-snapshot-"));
    roots.push(root);
    const skillPath = join(root, "skills", "demo", "SKILL.md");
    mkdirSync(join(root, "skills", "demo"), { recursive: true });
    writeFileSync(skillPath, [
      "---", "name: demo", "type: default", "description: Original", "---", "# Demo", "",
    ].join("\n"), "utf8");
    const catalog = new SkillCatalog(root, join(root, "missing-user"), {
      sharedSkillsRoot: false,
    });
    catalog.forceRefresh();

    const original = catalog.snapshot();
    expect(original.names).toEqual(["demo"]);
    expect(original.modules).toEqual({ demo: "default" });
    expect(original.prompt).toContain("Original");
    expect(Object.isFrozen(original)).toBe(true);
    expect(Object.isFrozen(original.names)).toBe(true);
    expect(Object.isFrozen(original.modules)).toBe(true);

    writeFileSync(skillPath, [
      "---", "name: demo", "type: updated", "description: Updated and longer", "---", "# Demo", "",
    ].join("\n"), "utf8");
    expect(catalog.snapshot()).toBe(original);
    expect(catalog.get("demo")?.description).toBe("Original");

    catalog.forceRefresh();
    const updated = catalog.snapshot();
    expect(updated).not.toBe(original);
    expect(updated.modules).toEqual({ demo: "updated" });
    expect(updated.prompt).toContain("Updated and longer");
  });

  test("applies option changes immediately and keeps returned manifests isolated", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-filter-"));
    roots.push(root);
    mkdirSync(join(root, "skills", "first"), { recursive: true });
    mkdirSync(join(root, "skills", "second"), { recursive: true });
    writeFileSync(join(root, "skills", "first", "SKILL.md"), [
      "---", "name: first", "type: default", "description: First", "---", "",
    ].join("\n"), "utf8");
    writeFileSync(join(root, "skills", "second", "SKILL.md"), [
      "---", "name: second", "type: internal", "description: Second", "---", "",
    ].join("\n"), "utf8");
    const catalog = new SkillCatalog(root, join(root, "missing-user"), { sharedSkillsRoot: false });
    catalog.forceRefresh();

    const allowed = catalog.snapshot({ allowedTypes: new Set(["default"]) });
    const disabled = catalog.snapshot({
      allowedTypes: new Set(["default"]),
      disabledNames: new Set(["first"]),
    });
    expect(allowed.names).toEqual(["first"]);
    expect(disabled.names).toEqual([]);
    expect(catalog.snapshot({ allowedTypes: new Set(["default"]) })).toBe(allowed);

    const listed = catalog.list({ allowedTypes: new Set(["default"]) });
    listed[0]!.description = "mutated";
    const selected = catalog.get("first", { allowedTypes: new Set(["default"]) })!;
    expect(selected.description).toBe("First");
    selected.description = "mutated again";
    expect(catalog.get("first")?.description).toBe("First");
  });

  test("does not publish a failed refresh and retries it on the next request", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-refresh-failure-"));
    roots.push(root);
    const skillPath = join(root, "skills", "demo", "SKILL.md");
    mkdirSync(join(root, "skills", "demo"), { recursive: true });
    writeFileSync(skillPath, "---\nname: demo\ndescription: Valid\n---\n", "utf8");
    const catalog = new SkillCatalog(root, join(root, "missing-user"), {
      sharedSkillsRoot: false,
    });
    catalog.forceRefresh();
    const valid = catalog.snapshot();

    writeFileSync(skillPath, "# missing frontmatter and deliberately longer\n", "utf8");
    expect(() => catalog.forceRefresh()).toThrow("skill is missing YAML frontmatter");
    expect(valid.names).toEqual(["demo"]);
    expect(valid.prompt).toContain("Valid");

    writeFileSync(skillPath, "---\nname: demo\ndescription: Recovered\n---\n", "utf8");
    expect(catalog.snapshot()).toBe(valid);
    catalog.forceRefresh();
    expect(catalog.snapshot().prompt).toContain("Recovered");
  });

  test("bounds filtered snapshot variants and evicts the oldest entry", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-cache-bound-"));
    roots.push(root);
    mkdirSync(join(root, "skills", "demo"), { recursive: true });
    writeFileSync(join(root, "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: Demo\n---\n", "utf8");
    const catalog = new SkillCatalog(root, join(root, "missing-user"), { sharedSkillsRoot: false });
    catalog.forceRefresh();
    const firstOptions = { disabledNames: new Set(["unused-0"]) };
    const first = catalog.snapshot(firstOptions);
    for (let index = 1; index <= 32; index += 1) {
      catalog.snapshot({ disabledNames: new Set([`unused-${index}`]) });
    }
    expect(catalog.snapshot(firstOptions)).not.toBe(first);
  });

  test("rejects oversized and malformed user Skill manifests with the exact path", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-user-skill-validation-"));
    roots.push(root);
    const userRoot = join(root, "user-skills");
    const userSkillPath = join(userRoot, "broken", "SKILL.md");
    mkdirSync(join(root, "skills", "official"), { recursive: true });
    mkdirSync(join(userRoot, "broken"), { recursive: true });
    writeFileSync(join(root, "skills", "official", "SKILL.md"), "---\nname: official\n---\n", "utf8");
    writeFileSync(userSkillPath, "x".repeat(MAX_SKILL_MANIFEST_BYTES + 1), "utf8");
    const catalog = new SkillCatalog(root, userRoot, { sharedSkillsRoot: false });
    catalog.forceRefresh();

    expect(catalog.list().map(item => item.name)).toEqual(["official"]);
    expect(catalog.diagnostics()[0]?.message).toBe(`skill manifest exceeds ${MAX_SKILL_MANIFEST_BYTES} bytes: ${userSkillPath}`);

    writeFileSync(userSkillPath, "---\nname: [\n---\n", "utf8");
    expect(catalog.list().map(item => item.name)).toEqual(["official"]);
    catalog.forceRefresh();
    expect(catalog.diagnostics()[0]?.message).toContain(`skill YAML is invalid: ${userSkillPath}`);
  });

  test("prefers metadata.type over top-level type and falls back to default", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-metadata-type-"));
    roots.push(root);
    const addSkill = (name: string, frontmatter: string) => {
      mkdirSync(join(root, "skills", name), { recursive: true });
      writeFileSync(join(root, "skills", name, "SKILL.md"), `---\n${frontmatter}\n---\n`, "utf8");
    };
    addSkill("nested-only", "name: nested-only\ndescription: Nested\nmetadata:\n  type: amazon_fba");
    addSkill("nested-wins", "name: nested-wins\ndescription: Precedence\ntype: legacy_type\nmetadata:\n  type: shopee_operations");
    addSkill("top-level", "name: top-level\ndescription: Legacy\ntype: ziniao_browser");
    addSkill("blank-type", "name: blank-type\ndescription: Default\nmetadata:\n  type: \"   \"");

    const catalog = new SkillCatalog(root, join(root, "missing-user"), { sharedSkillsRoot: false });
    catalog.forceRefresh();
    expect(Object.fromEntries(catalog.list().map((skill) => [skill.name, skill.type]))).toEqual({
      "blank-type": "default",
      "nested-only": "amazon_fba",
      "nested-wins": "shopee_operations",
      "top-level": "ziniao_browser",
    });
    expect(catalog.list({ allowedTypes: new Set(["amazon_fba"]) }).map((skill) => skill.name)).toEqual(["nested-only"]);
  });
});
