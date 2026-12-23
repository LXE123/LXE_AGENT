import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExecShellAdapter, ExecutionPaths, registerCodingTools, ToolRegistry } from "@lxe/runtime";
import { EXEC_ENV_METHOD, EXEC_ENV_PIPE, EXEC_ENV_TOKEN } from "@lxe/desktop-protocol";
import { startDesktopPipe } from "@lxe/desktop-protocol/local-pipe-server";
import { policyFor, testWorkspace } from "../../../packages/agent/runtime/test/workspace";
import { desktopExecCredentials } from "../src/exec-credentials";
import { AgentRunHandle } from "../src/run-handle";
import { execRuntimeEnvironment, resolveExecRuntimePaths } from "../src/exec-paths";

test("desktop exec resolves a fresh environment over the private pipe and masks captured output", async () => {
  expect(desktopExecCredentials({})).toBeUndefined();
  const root = mkdtempSync(join(tmpdir(), "lxe-exec-secrets-"));
  let granted = true;
  const secret = "fixture-exec-test-only";
  const token = "exec-test-token";
  const pipe = await startDesktopPipe({ token, call: async method => {
    if (method !== EXEC_ENV_METHOD) throw new Error("Unexpected method");
    return granted ? { LINKFOX_AGENT_API_KEY: secret, PATH: "bad", NODE_OPTIONS: "bad", LXE_EXEC_ENV_TOKEN: token } : {};
  } });
  const environment: Record<string, string | undefined> = { ...process.env, [EXEC_ENV_PIPE]: pipe.path, [EXEC_ENV_TOKEN]: token };
  delete environment.LINKFOX_AGENT_API_KEY;
  const warnings: unknown[] = [];
  const resolve = desktopExecCredentials(environment, { warn(message, details) { warnings.push([message, details]); } })!;
  const tools = new ToolRegistry();
  const processes = registerCodingTools(tools, {
    executionPaths: new ExecutionPaths(root), maxOutputBytes: 1000,
    execShell: new ExecShellAdapter({ environment }),
    execCredentials: resolve, execEnv: () => ({ LXE_TEST_STATIC: "kept" }),
  });
  // The two pipes can interleave even in the middle of a line. Exercise each
  // stream separately so both its preview and its spill file can be checked.
  const run = async (stream: "stdout" | "stderr") => String((await tools.execute("exec", {
    command: `python -c "import os, sys; target = sys.${stream}; ` +
      `print('a'*2000, file=target); print('static', os.environ['LXE_TEST_STATIC'], file=target); ` +
      `print('pipe', 'LXE_EXEC_ENV_TOKEN' in os.environ, file=target); ` +
      `print('${stream}', os.environ.get('LINKFOX_AGENT_API_KEY', 'missing'), file=target)"`,
  }, {
    handle: new AgentRunHandle(), workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
    session_id: "s1", turn_id: "turn", tool_call_id: "exec", response_route_id: "route",
  })).content[0]?.text);
  try {
    expect(environment[EXEC_ENV_PIPE]).toBeUndefined();
    expect(environment[EXEC_ENV_TOKEN]).toBeUndefined();
    expect(await resolve(new AbortController().signal)).toEqual({ LINKFOX_AGENT_API_KEY: secret });
    for (const stream of ["stdout", "stderr"] as const) {
      const result = await run(stream);
      expect(result).toContain("status: completed");
      expect(result).toContain("static kept");
      expect(result).toContain("pipe False");
      expect(result).toContain(`${stream} [REDACTED]`);
      const spill = result.match(/^output_path: (.+)$/mu)?.[1];
      expect(spill).toBeDefined();
      const written = readFileSync(spill!, "utf8");
      expect(written).toContain(`${stream} [REDACTED]`);
      expect(JSON.stringify([result, written, processes.snapshots()])).not.toContain(secret);
    }
    granted = false;
    expect(await run("stdout")).toContain("stdout missing");
  } finally {
    await processes.stop();
    await pipe.close();
    rmSync(root, { recursive: true, force: true });
  }
  const cancelled = new AbortController();
  cancelled.abort(new Error("cancelled by caller"));
  await expect(resolve(cancelled.signal)).rejects.toThrow("cancelled by caller");
  expect(warnings).toEqual([]);
  expect(await resolve(new AbortController().signal)).toEqual({});
  expect(warnings).toEqual([["exec_environment_pipe_failed", { reason: "unavailable" }]]);
});

test("generic exec environment works without an installed Python or business CLI", () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-exec-environment-"));
  try {
    const inherited = { ...process.env, LXE_SOURCE_ROOT: root, LXE_RESOURCE_ROOT: root, LXE_DATA_ROOT: root,
      PYTHONHOME: join(root, "missing-home"), PYTHONPATH: join(root, "foreign") };
    const paths = resolveExecRuntimePaths({ environment: inherited, moduleDirectory: root });
    expect(existsSync(paths.managedPythonPath)).toBe(false);
    const environment = execRuntimeEnvironment(paths, join(root, "agent.sqlite3"), inherited);
    expect(environment.LXE_MCP_CONFIG_PATH).toBe(join(root, "config", "mcp_servers.local.json"));
    const explicitMcp = join(root, "custom-mcp.json");
    expect(execRuntimeEnvironment(paths, join(root, "agent.sqlite3"), { ...inherited, LXE_MCP_CONFIG_PATH: explicitMcp }).LXE_MCP_CONFIG_PATH)
      .toBe(explicitMcp);
    const shell = new ExecShellAdapter({ environment });
    const command = "echo fixture";
    expect(shell.normalizeCommand(root, command)).toBe(command);
    const spec = shell.spawnSpec(command);
    const childEnvironment = shell.childEnvironment(root, {
      workspaceDirectory: root, temporaryDirectory: root,
      sessionId: "s", turnId: "t", responseRouteId: "r", execSessionId: "e",
    });
    expect(childEnvironment.PYTHONHOME).toBeUndefined();
    expect(childEnvironment.PYTHONPATH).toBeUndefined();
    const result = spawnSync(spec.argv[0]!, spec.argv.slice(1), { cwd: root, env: childEnvironment, encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("fixture");
    expect(inherited.PYTHONHOME).toContain("missing-home");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
