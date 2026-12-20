import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PermissionApprovalService, PermissionPolicyService, SqliteRuntimeStore, ToolRegistry, registerCodingTools } from "@lxe/runtime";
import { DashboardService } from "../src/dashboard-service";
import { repositoryRoot, resolveWorkspaceContext } from "@lxe/core";
import { CodingProcessManager } from "../../../packages/agent/runtime/src/tooling/coding/process-manager";
import { createAgentRuntimeHost } from "../src/runtime-host";

test("dashboard mode and approval RPCs persist audit data, preserve pending targets and never restore executable approval", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-permission-rpc-")), directory = join(root, "workspace"), db = join(root, "agent.sqlite3");
  mkdirSync(directory);
  let store = new SqliteRuntimeStore(db);
  await store.start();
  const workspace = { directory, worktree: directory };
  const events: string[] = [];
  const approvals = new PermissionApprovalService({ changed: id => { events.push(id); }, audit: (id, event) => store.appendApprovalEvent(id, event) });
  const tools = new ToolRegistry(), processes = registerCodingTools(tools, { approvals });
  const service = new DashboardService({ stateRoot: root, llmConfigRoot: root, skillsRoot: root, userSkillsRoot: root,
    environment: {}, store, tools, approvals, mcpConfig: { servers: [] }, onPermissionChanged: id => { events.push(`mode:${id}`); } });
  try {
    const registration = await service.call({ operation: "workspaces.register", input: { directory } });
    const blank = await service.call({ operation: "sessions.create", input: { workspace_id: registration.workspace_id } });
    expect(blank.permission_mode).toBe("workspace-write");
    const id = blank.session_id;
    await service.call({ operation: "sessions.permission.set", input: { session_id: id, permission_mode: "read-only" } });
    expect((await service.call({ operation: "sessions.create", input: { workspace_id: registration.workspace_id } })).permission_mode).toBe("read-only");
    const context = { session_id: id, turn_id: "turn", tool_call_id: "call", platform: "desktop", workspace,
      executionPolicy: new PermissionPolicyService().resolve((await store.getSession(id))!),
      handle: { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} } };
    const call = tools.execute("write", { file_path: "file", content: "approved", sandbox_permissions: "workspace-write", justification: "Save report" }, context);
    const deadline = Date.now() + 2000;
    while (!approvals.snapshot().length && Date.now() < deadline) await Bun.sleep(1);
    const request = (await service.call({ operation: "sessions.approvals", input: {} })).items[0]!;
    expect(request.target_mode).toBe("workspace-write");
    await service.call({ operation: "sessions.permission.set", input: { session_id: id, permission_mode: "danger-full-access" } });
    expect((await service.call({ operation: "sessions.approvals", input: {} })).items[0]?.request_id).toBe(request.request_id);
    await service.call({ operation: "sessions.approval.decide", input: { session_id: id, request_id: request.request_id, decision: "allow" } });
    await call;
    expect(readFileSync(join(directory, "file"), "utf8")).toBe("approved");
    expect((await service.call({ operation: "sessions.detail", input: { session_id: id } })).session.permission_mode).toBe("danger-full-access");
    const transcript = readFileSync(join(root, "session_transcripts", `${id}.jsonl`), "utf8");
    expect(transcript).toContain('"decision":"requested"'); expect(transcript).toContain('"decision":"allow"');
    expect(await store.loadMessages(id)).toEqual([]);
    await approvals.stop(); await store.stop();
    store = new SqliteRuntimeStore(db); await store.start();
    expect((await store.getSession(id))?.permission_mode).toBe("danger-full-access");
    expect(await store.loadMessages(id)).toEqual([]);
    const restarted = new PermissionApprovalService({ changed() {}, audit: async () => {} });
    expect(restarted.snapshot()).toEqual([]);
    expect(() => restarted.decide({ session_id: id, request_id: request.request_id, decision: "allow" })).toThrow();
    expect(events).toContain(`mode:${id}`);
  } finally { await approvals.stop(); await processes.stop(); await store.stop(); service.dispose(); rmSync(root, { recursive: true, force: true }); }
});

test("host shutdown still stops processes and releases resources when approval audit cleanup fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-permission-shutdown-"));
  const skills = join(root, "skills");
  mkdirSync(skills);
  const host = createAgentRuntimeHost({
    dataRoot: root, legacyWorkspace: { directory: root, worktree: root },
    skillsRoot: skills, userSkillsRoot: join(root, "user"),
    llmConfigRoot: join(repositoryRoot(import.meta.dir), "config", "llm"),
    environment: { LOCAL_LOGS_ENABLED: "0", LXE_DATA_SERVER_ENABLED: "0" },
    emitter: { emit: async () => {}, typing: async () => {} },
  });
  const audit = spyOn(PermissionApprovalService.prototype, "stop").mockRejectedValueOnce(new Error("ENOSPC: transcript audit"));
  const processes = spyOn(CodingProcessManager.prototype, "stop");
  try {
    await host.start();
    await expect(host.stop()).rejects.toThrow("ENOSPC: transcript audit");
    expect(processes).toHaveBeenCalledTimes(1);
    expect(host.health().ready).toBe(false);
  } finally {
    audit.mockRestore(); processes.mockRestore(); await host.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("workspace snapshots and dashboard visibility follow live Skill type dictionaries", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-host-skill-types-"));
  const workspace = resolveWorkspaceContext(root);
  const skills = join(root, "skills");
  const name = "permission-test-planner";
  mkdirSync(join(skills, name), { recursive: true });
  writeFileSync(join(skills, name, "SKILL.md"), `---\nname: ${name}\ndescription: Planner\ntype: productivity\n---\n`);
  const revisions: number[] = [];
  const host = createAgentRuntimeHost({
    dataRoot: root, legacyWorkspace: workspace, skillsRoot: skills, userSkillsRoot: join(root, "user"),
    allowedSkillTypes: new Set(["default"]), knownSkillTypes: new Set(["default", "amazon_fba"]),
    llmConfigRoot: join(repositoryRoot(import.meta.dir), "config", "llm"),
    environment: { LOCAL_LOGS_ENABLED: "0", LXE_DATA_SERVER_ENABLED: "0" },
    emitter: { emit: async () => {}, typing: async () => {} },
    onSkillsChanged: revision => { revisions.push(revision); },
  });
  try {
    await host.start();
    const input = { session_id: "permission-test" };
    await host.ensureSession({ ...input, workspace, source: {} });
    const checkVisibility = async (visible: boolean) => {
      const { items } = await host.dashboardCall({ operation: "skills.list", input });
      expect(items.some(skill => skill.name === name)).toBe(visible);
      const workspaceSnapshot = await host.dashboardCall({ operation: "sessions.workspace.reload", input });
      expect(workspaceSnapshot.skill_count).toBe(items.length);
    };
    await checkVisibility(true);
    host.updateSkillPermissions(["default"], ["productivity", "default", "amazon_fba"]);
    await checkVisibility(false);
    const afterUpdate = revisions.length;
    host.updateSkillPermissions([" default "], ["default", " amazon_fba ", "productivity", "productivity"]);
    await checkVisibility(false);
    expect(revisions).toHaveLength(afterUpdate);
    host.updateSkillPermissions(["default"], []);
    await checkVisibility(true);
    host.updateSkillPermissions(["default"]);
    await checkVisibility(false);
    expect(revisions).toHaveLength(afterUpdate + 2);
  } finally {
    await host.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([false, true])("Desktop host exec environment with source checkout %p", async (sourceCheckout) => {
  const root = mkdtempSync(join(tmpdir(), "lxe-exec-host-"));
  const workspaceRoot = join(root, "workspace"), skills = join(root, "skills");
  mkdirSync(workspaceRoot); mkdirSync(skills);
  const registration = spyOn(ToolRegistry.prototype, "register");
  const launch = spyOn(CodingProcessManager.prototype, "execute").mockResolvedValue({ status: "completed", output: "" });
  const host = createAgentRuntimeHost({
    dataRoot: root, legacyWorkspace: { directory: workspaceRoot, worktree: workspaceRoot },
    allowedSkillTypes: new Set(["replenishment", "amazon_fba"]),
    skillsRoot: skills, userSkillsRoot: join(root, "user"),
    llmConfigRoot: join(repositoryRoot(import.meta.dir), "config", "llm"),
    environment: { LOCAL_LOGS_ENABLED: "0", LXE_DATA_SERVER_ENABLED: "0", LXE_MANAGED_PYTHON: process.execPath,
      ...(sourceCheckout ? { LXE_SOURCE_ROOT: repositoryRoot(import.meta.dir) } : {}) },
    emitter: { emit: async () => {}, typing: async () => {} },
  });
  try {
    const tools = registration.mock.calls.map(([definition]) => definition);
    expect(tools.some(tool => tool.name === "managed_lxeskill")).toBe(false);
    const exec = tools.find(tool => tool.name === "exec")!;
    host.updateSkillPermissions([]);
    await exec.execute({ command: "lxeskill list" }, {
      session_id: "session", workspace: { directory: workspaceRoot, worktree: workspaceRoot },
      executionPolicy: { mode: "danger-full-access", workspaceRoot, sessionId: "session" },
      handle: { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} },
    });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.lastCall?.[0].env).toEqual(sourceCheckout ? { LXE_AGENT_CLI_BUN: process.execPath } : undefined);
  } finally {
    launch.mockRestore(); registration.mockRestore(); await host.stop(); rmSync(root, { recursive: true, force: true });
  }
});
