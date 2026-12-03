import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSkillTasks } from "../src/skill-tasks";

const repositorySkills = join(import.meta.dir, "../../../skills");

describe("readSkillTasks", () => {
  test("reports unreadable YAML and oversized files without failing the skill", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-tasks-read-"));
    try {
      expect(readSkillTasks(root)).toEqual({});
      mkdirSync(join(root, "agents"));
      writeFileSync(join(root, "agents", "lxe.yaml"), "version: 1\ntasks: [\n");
      expect(readSkillTasks(root).tasks_error).toStartWith("agents/lxe.yaml: ");
      writeFileSync(join(root, "agents", "lxe.yaml"), `# ${"x".repeat(70_000)}\nversion: 1\ntasks: []\n`);
      expect(readSkillTasks(root)).toEqual({ tasks_error: "agents/lxe.yaml is larger than 65536 bytes" });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("built-in skills declare valid tasks that their SKILL.md explains", () => {
    const withTasks = readdirSync(repositorySkills).filter(name => existsSync(join(repositorySkills, name, "agents", "lxe.yaml")));
    expect(withTasks.length).toBeGreaterThan(0);
    for (const name of withTasks) {
      const result = readSkillTasks(join(repositorySkills, name));
      expect({ name, error: result.tasks_error }).toEqual({ name, error: undefined });
      const guide = readFileSync(join(repositorySkills, name, "SKILL.md"), "utf8");
      expect(guide).toContain("## 工作台任务");
      for (const task of result.tasks ?? []) expect({ name, task: task.id, mentioned: guide.includes(`\`${task.id}\``) }).toEqual({ name, task: task.id, mentioned: true });
    }
  });
});
