import { describe, expect, test } from "bun:test";
import { buildSystemPrompt, SYSTEM_PROMPT_CACHE_BREAKPOINT } from "../../src/engine/system-prompt";

describe("system prompt builder", () => {
  test.each(["desktop", "cli", "feishu"])("keeps task continuity in the stable prompt for %s", (platform) => {
    const prompt = buildSystemPrompt({
      platform, provider: "test", model: "test", skillPrompt: "",
      workspace: { directory: "/workspace", worktree: "/workspace" },
    });
    const [stable = "", volatile] = prompt.split(SYSTEM_PROMPT_CACHE_BREAKPOINT);
    const continuity = stable.split(/^## /m).find(section => section.startsWith("Task Continuity\n"));
    expect(continuity).toBeDefined();
    expect(continuity).toContain("preserving the original objective");
    expect(continuity).toContain("continue unfinished work without waiting for another user message");
    expect(continuity).toContain("pause, stop, report only, or change the objective");
    expect(volatile).not.toContain("## Task Continuity");
  });

  test("changes only volatile context when Lark availability changes", () => {
    const options = {
      platform: "desktop", provider: "test", model: "test", skillPrompt: "",
      workspace: { directory: "/workspace", worktree: "/workspace" },
    };
    const unavailable = buildSystemPrompt({ ...options, larkCliAvailable: false });
    expect(unavailable).not.toMatch(/\p{Script=Han}/u);
    expect(buildSystemPrompt(options)).toBe(unavailable);
    const [stable, volatile] = unavailable.split(SYSTEM_PROMPT_CACHE_BREAKPOINT);
    const [availableStable, availableVolatile] = buildSystemPrompt({ ...options, larkCliAvailable: true })
      .split(SYSTEM_PROMPT_CACHE_BREAKPOINT);
    expect(availableStable).toBe(stable);
    expect(availableVolatile).not.toBe(volatile);
  });

  test("places supplied skills and workspace instructions after the cache boundary", () => {
    const prompt = buildSystemPrompt({
      platform: "feishu",
      provider: "anthropic",
      model: "claude-test",
      skillPrompt: "## Available Skills\n- one",
      workspaceInstructions: "## Workspace Instructions\nFollow the project rules.",
      workspace: {
        directory: "/workspace/project",
        worktree: "/workspace",
      },
    });
    const [stable, volatile] = prompt.split(SYSTEM_PROMPT_CACHE_BREAKPOINT);
    for (const supplied of ["## Available Skills\n- one", "## Workspace Instructions\nFollow the project rules."]) {
      expect(stable).not.toContain(supplied);
      expect(volatile).toContain(supplied);
      expect(prompt.split(supplied)).toHaveLength(2);
    }
  });

  test.each(["desktop", "cli", "feishu"])("places file, inline image and line link examples in Communication for %s", (platform) => {
    const prompt = buildSystemPrompt({
      platform, provider: "test", model: "test", skillPrompt: "",
      workspace: { directory: "/workspace", worktree: "/workspace" },
    });
    const communication = prompt.split(/^## /m).find(section => section.startsWith("Communication\n"));
    expect(communication).toContain("[README.md](./README.md)");
    expect(communication).toContain("![First frame](./frame.png)");
    expect(communication).toContain("[frame.png](./frame.png)");
    expect(communication).toContain("[prepare-desktop-source.ts:42](./scripts/prepare-desktop-source.ts:42)");
    expect(communication).toContain("[prepare-desktop-source.ts:42-50](./scripts/prepare-desktop-source.ts:42-50)");
  });
});
