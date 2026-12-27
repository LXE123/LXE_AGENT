import { afterEach, describe, expect, test } from "bun:test";
import { once } from "node:events";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveWorkspaceContext } from "@lxe/core";
import type { AgentJob } from "@lxe/protocol";
import { AgentProtocolError, type AgentEvent } from "@lxe/desktop-protocol";
import { ProcessAgentRuntime } from "../../src/orchestration/process-runtime";
import { terminateWindowsProcessTree } from "../../src/orchestration/windows-process-tree";
import { RunHandle } from "../../src/orchestration/scheduler";
import { testWorkspace, workspaceFor } from "../workspace";
import { legacyReply, type WireMessage } from "../../../../packages/agent/runtime/test/tooling/protocol-mcp-server.fixture";

const runtimes: ProcessAgentRuntime[] = [];
const temporaryRoots: string[] = [];
const waitFor = async (
  predicate: () => boolean,
  label: string,
  details: () => string,
  timeoutMs = 8_000,
): Promise<void> => {
  const deadline = performance.now() + timeoutMs;
  while (!predicate() && performance.now() < deadline) await Bun.sleep(10);
  if (!predicate()) throw new Error(`timed out waiting for ${label}: ${details()}`);
};
const removeTemporaryRoot = async (root: string): Promise<void> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      rmSync(root, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!["EBUSY", "ENOTEMPTY", "EPERM"].includes(code) || attempt >= 19) throw error;
      await Bun.sleep(50);
    }
  }
};
const resourcePaths = (root: string) => ({
  skillsRoot: join(root, "skills"),
  userSkillsRoot: join(root, "user-skills"),
  llmConfigRoot: join(root, "config", "llm"),
});
const agentJob = (): AgentJob => ({
  job_id: "job-1",
  session_id: "session-1",
  session_key: "session-1",
  response_route_id: "route-1",
  user_id: "user-1",
  conversation_id: "conversation-1",
  is_group: false,
  message_id: "message-1",
  user_input: "hello",
  job_kind: "turn",
  sender_nick: "tester",
  source: {},
  raw_data: {},
  user_content_blocks: [],
  diagnostics: [],
  workspace: testWorkspace,
});

afterEach(async () => {
  await Promise.allSettled(runtimes.splice(0).map((runtime) => runtime.stop()));
  for (const root of temporaryRoots.splice(0)) await removeTemporaryRoot(root);
});

describe("ProcessAgentRuntime", () => {
  test("settings stay offline; a session renews its saved MCP grant before the first request", async () => {
    const seen: string[] = [];
    let refreshes = 0;
    let modelCalls = 0;
    const mcp = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      if (new URL(req.url).pathname.endsWith("/chat/completions")) {
        modelCalls++;
        const chunk = { id: "fixture", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] };
        return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
      }
      if (new URL(req.url).pathname === "/token") {
        expect(new URLSearchParams(await req.text()).get("refresh_token")).toBe("refresh-1");
        refreshes++;
        return Response.json({ token_type: "Bearer", access_token: "fresh", expires_in: 3600 });
      }
      seen.push(req.headers.get("authorization") ?? "");
      if (seen.at(-1) !== "Bearer fresh") return new Response(null, { status: 401 });
      const reply = legacyReply(await req.json() as WireMessage);
      return reply ? Response.json(reply) : new Response(null, { status: 202 });
    } });
    const root = mkdtempSync(join(tmpdir(), "lxe-mcp-refresh-"));
    const workspace = resolveWorkspaceContext(root);
    temporaryRoots.push(root);
    mkdirSync(join(root, "config"));
    mkdirSync(join(root, "skills"));
    cpSync(resolve("config/llm"), join(root, "config/llm"), { recursive: true });
    const providerPath = join(root, "config/llm/providers/zhipuai.json");
    const provider = JSON.parse(readFileSync(providerPath, "utf8"));
    writeFileSync(providerPath, JSON.stringify({ ...provider, base_url: mcp.url.origin }));
    writeFileSync(join(root, "config/auth.json"), JSON.stringify({ zhipuai: { type: "api_key", key: "fixture" } }));
    writeFileSync(join(root, "config/mcp_servers.local.json"), JSON.stringify({
      // Only the HTTP fixture participates in grant renewal. Don't start two unrelated CLIs.
      managed_enabled: { imagegen: false, videogen: false },
      servers: {
        fixture: { transport: "streamable-http", url: mcp.url.href, enabled: true, protocol_mode: "legacy" },
      },
    }));
    const grant = { name: "fixture", url: mcp.url.href, access_token: "expiring", expires_at: Date.now() + 15_000 };
    writeFileSync(join(root, "config/mcp-auth.json"), JSON.stringify([{ ...grant, renewal: {
      issuer: mcp.url.href, client: { client_id: "test" }, refresh_token: "refresh-1", metadata: { token_endpoint: mcp.url.origin + "/token" },
    } }]), { mode: 0o600 });
    const runtime = new ProcessAgentRuntime({ command: process.execPath, arguments: [resolve("apps/agent-cli/src/main.ts")],
      cwd: process.cwd(), environment: { PATH: process.env.PATH, LOCAL_LOGS_ENABLED: "0", AGENT_LLM_PROVIDER: "zhipuai", LXE_DATA_SERVER_ENABLED: "0" },
      ...resourcePaths(root), dataRoot: root, legacyWorkspace: workspace,
    });
    try {
      await runtime.start();
      const configured = (await runtime.dashboardCall({ operation: "mcp.servers.list", input: {} })).items[0];
      expect(configured).toMatchObject({ name: "fixture", enabled: true, transport: "streamable-http" });
      expect(configured).not.toHaveProperty("status");
      expect(refreshes).toBe(0);
      expect(seen).toHaveLength(0);
      expect(modelCalls).toBe(0);
      const job = { ...agentJob(), source: { platform: "desktop" }, workspace };
      await runtime.ensureSession({ session_id: job.session_id, source: job.source, workspace: job.workspace });
      expect(await runtime.runTurn(job, new RunHandle(job))).toMatchObject({ status: "completed", reply: "ok" });
      expect(modelCalls).toBeGreaterThan(0);
      expect(refreshes).toBe(1);
      expect(seen.length).toBeGreaterThan(1);
      expect(new Set(seen)).toEqual(new Set(["Bearer fresh"]));
      expect((await runtime.dashboardCall({ operation: "mcp.servers.list", input: {} })).items[0]).toEqual(configured);
    } finally { await runtime.stop(); await mcp.stop(true); }
  });
  test.skipIf(process.platform!=="win32")("Windows forced shutdown waits for the runtime and its owned child",async()=>{
    const root=mkdtempSync(join(tmpdir(),"lxe-update-process-tree-"));temporaryRoots.push(root);
    const pidFile=join(root,"owned.pid");
    const runtime=new ProcessAgentRuntime({command:process.execPath,arguments:[resolve(import.meta.dirname,"fixtures/fake-agent-cli.mjs")],cwd:process.cwd(),environment:{...process.env,FAKE_OWNED_CHILD_PID:pidFile,FAKE_IGNORE_SHUTDOWN:"1"},...resourcePaths(process.cwd()),dataRoot:root,legacyWorkspace:testWorkspace,shutdownTimeoutMs:50});
    runtimes.push(runtime);await runtime.start();const pid=Number(readFileSync(pidFile,"utf8"));
    try { expect(()=>process.kill(pid,0)).not.toThrow();await runtime.stop();expect(runtime.hasProcess).toBe(false);expect(()=>process.kill(pid,0)).toThrow(); }
    finally { try { process.kill(pid,"SIGKILL"); } catch {} }
  });
  test.each([false, true])("restart joins a clean exit and an empty tree in either order (exit last=%s)", async exitLast => {
    const environment = { ...process.env, FAKE_SHUTDOWN_WAIT_EOF: "1" };
    const diagnostics: unknown[] = [];
    const runtime = new ProcessAgentRuntime({
      command: process.execPath, arguments: [resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs")],
      cwd: process.cwd(), environment, ...resourcePaths(process.cwd()), dataRoot: process.cwd(), legacyWorkspace: testWorkspace,
      logger: { debug() {}, info() {}, warn(message, fields) {
        if (message === "agent_cli_exit_confirmed_after_taskkill_failure") diagnostics.push(fields?.error);
      }, error() {}, child() { return this; } },
    });
    runtimes.push(runtime);
    await runtime.start();
    const control = runtime as unknown as {
      child: ChildProcessWithoutNullStreams;
      terminateProcessTree: typeof terminateWindowsProcessTree | undefined;
    };
    const first = control.child;
    const original = control.terminateProcessTree;
    let checked = false;
    environment.FAKE_SHUTDOWN_WAIT_EOF = "0";
    control.terminateProcessTree = (pid, acknowledged, signal) =>
      terminateWindowsProcessTree(pid, acknowledged, signal, async file => {
        if (file.endsWith("taskkill.exe")) {
          expect(acknowledged).toBe(true);
          if (!exitLast) {
            const exited = once(first, "exit");
            first.stdin.end();
            await exited;
          }
          return { code: 128, stdout: "", stderr: `ERROR: The process "${pid}" not found.` };
        }
        expect(runtime.hasProcess).toBe(true);
        expect(runtime.isReady).toBe(false);
        if (exitLast) {
          expect(first.exitCode).toBeNull();
          setImmediate(() => first.stdin.end());
        }
        checked = true;
        return { code: 0, stdout: "confirmed", stderr: "" };
      });
    try {
      await runtime.restart();
      expect(checked).toBe(true);
      expect(first.exitCode).toBe(0);
      expect(control.child).not.toBe(first);
      expect(runtime.isReady).toBe(true);
      expect(diagnostics).toHaveLength(1);
      expect((diagnostics[0] as Error).message).toContain(`ERROR: The process "${first.pid}" not found.`);
    } finally {
      if (!first.stdin.destroyed && !first.stdin.writableEnded) first.stdin.end();
      control.terminateProcessTree = original;
    }
  });
  test("an error from a live child preserves ownership until actual exit", async () => {
    const runtime=new ProcessAgentRuntime({command:process.execPath,arguments:[resolve(import.meta.dirname,"fixtures/fake-agent-cli.mjs")],cwd:process.cwd(),environment:process.env,...resourcePaths(process.cwd()),dataRoot:process.cwd(),legacyWorkspace:testWorkspace});
    runtimes.push(runtime);await runtime.start();
    const child=(runtime as any).child;
    child.emit("error",new Error("kill EPERM: fixture signal denied"));
    expect(runtime.hasProcess).toBe(true);expect(runtime.status().pid).toBe(child.pid);
    expect(runtime.status().message).toContain("kill EPERM");
    await runtime.stop();expect(runtime.hasProcess).toBe(false);
  });
  test("forwards Desktop stream batches through their dedicated callback", async () => {
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const batches: Array<Extract<AgentEvent, { type: "conversation.stream.delta" }>["payload"]> = [];
    const events: AgentEvent[] = [];
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: { ...process.env, FAKE_DESKTOP_STREAM_EVENT: "1" },
      ...resourcePaths(process.cwd()),
      dataRoot: process.cwd(),
      legacyWorkspace: testWorkspace,
      onDesktopStream: (batch) => { batches.push(batch); },
      onEvent: (event) => { events.push(event); },
    });
    runtimes.push(runtime);
    await runtime.start();
    const deadline = performance.now() + 2_000;
    while (batches.length === 0 && performance.now() < deadline) await Bun.sleep(10);

    expect(batches).toEqual([expect.objectContaining({
      session_id: "session-1",
      turn_id: "turn-1",
      response_route_id: "route-1",
      emit_id: "emit-1",
      seq: 1,
    })]);
    expect(events.some((event) => event.type === "conversation.stream.delta")).toBe(true);
  });

  test("forwards content-free persisted session change events", async () => {
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const events: AgentEvent[] = [];
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: { ...process.env, FAKE_SESSION_CHANGE_EVENT: "1" },
      ...resourcePaths(process.cwd()),
      dataRoot: process.cwd(),
      legacyWorkspace: testWorkspace,
      onEvent: (event) => { events.push(event); },
    });
    runtimes.push(runtime);
    await runtime.start();
    const deadline = performance.now() + 2_000;
    while (!events.some((event) => event.type === "session.changed") && performance.now() < deadline) {
      await Bun.sleep(10);
    }

    const change = events.find((event): event is Extract<AgentEvent, { type: "session.changed" }> =>
      event.type === "session.changed");
    expect(change).toEqual({

      type: "session.changed",
      thread_id: "session-1",
      payload: { changes: ["messages"] },
    });
    expect(JSON.stringify(change)).not.toContain("content");
  });

  test("uses stream-json stdio and keeps request responses correlated", async () => {
    const states: string[] = [];
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: process.env,
      ...resourcePaths(process.cwd()),
      dataRoot: process.cwd(),
      legacyWorkspace: testWorkspace,
      onStatus: (status) => states.push(status.state),
    });
    runtimes.push(runtime);

    await runtime.start();
    expect(runtime.isReady).toBe(true);
    expect(runtime.status()).toMatchObject({
      logging: {
        local_file_enabled: true,
        file_path: "/tmp/runtime.log",
      },
    });
    expect(await runtime.dashboardCall({ operation: "models.list", input: {} }))
      .toEqual({ items: [], total: 0 });
    expect(await runtime.resolveArtifact("session-1", "artifact-1")).toBe("/tmp/report.xlsx");
    expect(await runtime.resolveArtifact("session-2", "artifact-1")).toBeUndefined();
    expect(await runtime.resolveImagePreview("session-1", "image_view", "v")).toEqual({ source: "history", image: {
      type: "image", source: { type: "base64", media_type: "image/png", data: "YWJj" },
    } });
    expect(await runtime.resolveImagePreview("session-1", "attachment", "file")).toEqual({ source: "current_file", path: "/tmp/source.png" });
    expect(await runtime.resolveImagePreview("other", "image_view", "v")).toBeUndefined();
    // Await pipe I/O before entering Bun's matcher; rejects.toThrow can stall it on Windows.
    const previewError = await runtime.resolveImagePreview("session-1", "attachment", "malformed")
      .catch((error: unknown) => error);
    expect(previewError).toBeInstanceOf(Error);
    expect((previewError as Error).message).toContain("malformed image preview source");
    await runtime.stop();

    expect(runtime.status().state).toBe("stopped");
    expect(states).toContain("starting");
    expect(states).toContain("ready");
  });

  test("starts fail-closed and updates Skill permissions without restarting", async () => {
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const root = mkdtempSync(join(tmpdir(), "lxe-agent-permission-"));
    temporaryRoots.push(root);
    const permissionPath = join(root, "permissions.jsonl");
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: { ...process.env, FAKE_SKILL_PERMISSION_PATH: permissionPath },
      knownSkillTypes: () => ["default", "amazon_fba"],
      ...resourcePaths(process.cwd()),
      dataRoot: root,
      legacyWorkspace: workspaceFor(root),
    });
    runtimes.push(runtime);

    const starting = runtime.start();
    await runtime.updateSkillPermissions([], ["default"]);
    await starting;
    await runtime.updateSkillPermissions(["amazon_fba", "default", "default"], ["default"]);
    await runtime.updateSkillPermissions(["default", "amazon_fba"], [" default ", "default"]);
    await runtime.updateSkillPermissions(["default", "amazon_fba"], []);
    await runtime.updateSkillPermissions(["default", "amazon_fba"]);
    expect(readFileSync(permissionPath, "utf8").trim().split("\n").map(line => JSON.parse(line))).toEqual([
      { allowed_skill_types: [], known_skill_types: ["default", "amazon_fba"] },
      { allowed_skill_types: [], known_skill_types: ["default"] },
      { allowed_skill_types: ["amazon_fba", "default"], known_skill_types: ["default"] },
      { allowed_skill_types: ["default", "amazon_fba"], known_skill_types: [] },
      { allowed_skill_types: ["default", "amazon_fba"] },
    ]);
    await runtime.updateManagedLlmCredential({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      api_key: "managed-secret",
      credential_revision: "f".repeat(64),
      fetched_at: 123,
      invalid_revision: "",
    });
    expect(runtime.isReady).toBe(true);
  });

  test("propagates an agent logging sink failure without changing process health", async () => {
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const statuses: ReturnType<ProcessAgentRuntime["status"]>[] = [];
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: { ...process.env, FAKE_LOGGING_FAILURE_EVENT: "1" },
      ...resourcePaths(process.cwd()),
      dataRoot: process.cwd(),
      legacyWorkspace: testWorkspace,
      onStatus: (status) => statuses.push(status),
    });
    runtimes.push(runtime);

    await runtime.start();
    await runtime.dashboardCall({ operation: "models.list", input: {} });
    await waitFor(
      () => runtime.status().logging?.disabled_reason === "sink_failed",
      "logging sink failure status",
      () => JSON.stringify(runtime.status().logging),
    );

    expect(runtime.status()).toMatchObject({
      state: "ready",
      logging: {
        local_file_enabled: false,
        disabled_reason: "sink_failed",
        last_error: "disk unavailable",
      },
    });
    expect(statuses.some((status) => status.logging?.disabled_reason === "sink_failed")).toBe(true);
  }, 15_000);

  test("recovers an unexpectedly crashed agent process", async () => {
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const root = mkdtempSync(join(tmpdir(), "lxe-agent-process-"));
    temporaryRoots.push(root);
    const crashMarker = join(root, "crashed.once");
    const states: string[] = [];
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: { ...process.env, FAKE_AGENT_CRASH_MARKER: crashMarker },
      ...resourcePaths(process.cwd()),
      dataRoot: root,
      legacyWorkspace: workspaceFor(root),
      requestTimeoutMs: 2_000,
      restartDelaysMs: [10, 20],
      onStatus: (status) => states.push(status.state),
    });
    runtimes.push(runtime);
    await runtime.start();

    await expect(runtime.dashboardCall({ operation: "models.list", input: {} })).rejects.toThrow("exited");
    expect(existsSync(crashMarker)).toBe(true);
    await waitFor(
      () => states.filter((state) => state === "ready").length >= 2,
      "agent process restart",
      () => `observed states: ${states.join(", ")}`,
    );

    expect(states).toContain("error");
    expect(states.filter((state) => state === "ready")).toHaveLength(2);
    expect(runtime.isReady).toBe(true);
    expect(await runtime.dashboardCall({ operation: "models.list", input: {} }))
      .toEqual({ items: [], total: 0 });
  }, 10_000);

  test("rejects incomplete or malformed run_turn results", async () => {
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const cases = [
      ["missing_steering", "remaining_steering must be an array"],
      ["malformed_steering", "message_id must be a string"],
      ["negative_counter", "input_tokens must be a non-negative safe integer"],
    ] as const;

    for (const [resultMode, expectedMessage] of cases) {
      const runtime = new ProcessAgentRuntime({
        command: process.execPath,
        arguments: [fixture],
        cwd: process.cwd(),
        environment: { ...process.env, FAKE_RUN_TURN_RESULT: resultMode },
        ...resourcePaths(process.cwd()),
        dataRoot: process.cwd(),
        legacyWorkspace: testWorkspace,
      });
      runtimes.push(runtime);
      await runtime.start();
      const job = agentJob();
      const error = await runtime.runTurn(job, new RunHandle(job)).catch((cause) => cause);
      expect(error).toBeInstanceOf(AgentProtocolError);
      expect(error).toHaveProperty("code", "AgentProtocolError");
      expect(error).toHaveProperty("message", expect.stringContaining(expectedMessage));
      await runtime.stop();
    }
  });

  test.each([undefined, "user_stop"] as const)("forwards steering and cancellation cause %s once for an active turn", async reason => {
    const fixture = resolve(import.meta.dirname, "fixtures/fake-agent-cli.mjs");
    const runtime = new ProcessAgentRuntime({
      command: process.execPath,
      arguments: [fixture],
      cwd: process.cwd(),
      environment: process.env,
      ...resourcePaths(process.cwd()),
      dataRoot: process.cwd(),
      legacyWorkspace: testWorkspace,
    });
    runtimes.push(runtime);
    await runtime.start();
    const job = agentJob();
    const handle = new RunHandle(job);
    const turn = runtime.runTurn(job, handle);
    await Bun.sleep(10);

    const blocks = [{ type: "image", source: { type: "base64", media_type: "image/png", data: "YWJj" } }];
    await runtime.steerTurn(handle, {
      text: "", user_content_blocks: blocks, client_message_id: "client",
      response_route_id: "route-1",
      message_id: "message-2",
    });
    await runtime.cancelTurn(handle, reason);
    await handle.abort();

    expect(await turn).toMatchObject({
      status: "cancelled",
      // The fixture echoes its cancel-turn request count; 1 proves the
      // handle.abort() kill callback was deduplicated against cancelTurn().
      tool_calls: 1,
      reply: reason ?? "",
      remaining_steering: [
        { text: "", response_route_id: "route-1", message_id: "message-2", client_message_id: "client", user_content_blocks: blocks },
      ],
    });
  });
});

test("termination waits for exit even when the child already reports killed", async () => {
  const { EventEmitter } = await import("node:events");
  const signals: string[] = [];
  const child = Object.assign(new EventEmitter(), {
    exitCode: null, signalCode: null, killed: true,
    kill(signal: string) { signals.push(signal); return true; },
  });
  const runtime = new ProcessAgentRuntime({
    command: "unused", cwd: process.cwd(), environment: {}, ...resourcePaths(process.cwd()),
    dataRoot: process.cwd(), legacyWorkspace: testWorkspace,
  });
  (runtime as any).child = child;
  let completed = false;
  const termination = (runtime as any).terminateChild().then(() => { completed = true; });

  // Let pending callbacks run, but only this test decides when the child exits.
  await new Promise<void>(resolve => setImmediate(resolve));
  const beforeExit = { completed, owned: runtime.hasProcess };
  child.emit("exit", null, "SIGTERM");
  await termination;

  expect(signals[0]).toBe("SIGTERM");
  expect(beforeExit).toEqual({ completed: false, owned: true });
  expect(runtime.hasProcess).toBe(false);
});
test("unconfirmed exit rejects and retains ownership after forced termination",async()=>{
 const {EventEmitter}=await import("node:events");
 const child=Object.assign(new EventEmitter(),{exitCode:null,signalCode:null,killed:true,kill:()=>true});
 const runtime=new ProcessAgentRuntime({command:"unused",cwd:process.cwd(),environment:{},...resourcePaths(process.cwd()),dataRoot:process.cwd(),legacyWorkspace:testWorkspace});
 (runtime as any).child=child;
 await expect((runtime as any).terminateChild()).rejects.toThrow("did not exit");expect(runtime.hasProcess).toBe(true);
},6000);

test.each([false,true])("parent exit cannot release ownership before tree termination (failure=%s)",async fail=>{
 const {EventEmitter}=await import("node:events");
 const child=Object.assign(new EventEmitter(),{pid:424242,exitCode:null as number|null,signalCode:null});
 const runtime=new ProcessAgentRuntime({command:"must-not-start",cwd:process.cwd(),environment:{},...resourcePaths(process.cwd()),dataRoot:process.cwd(),legacyWorkspace:testWorkspace});
 (runtime as any).child=child;
 let finish!:()=>void,failTree!:(error:Error)=>void;
 (runtime as any).terminateProcessTree=()=>new Promise<void>((resolve,reject)=>{finish=resolve;failTree=reject;});
 child.once("exit",()=>{(runtime as any).handleExit(new Error("parent exited"));});
 const termination=(runtime as any).terminateChild();
 child.exitCode=0;child.emit("exit",0,null);
 expect(runtime.hasProcess).toBe(true);expect(runtime.status().pid).toBe(child.pid);
 await expect(runtime.start()).rejects.toThrow("has not confirmed exit");
 if(fail){
  const failure=new Error("taskkill fixture: descendant access denied");
  failTree(failure);
  await expect(termination).rejects.toThrow(failure.message);
  expect(runtime.hasProcess).toBe(true);expect(runtime.status().message).toBe(failure.message);
  await expect(runtime.start()).rejects.toThrow(failure.message);
  await expect(runtime.stop()).rejects.toThrow(failure.message);
 }else{
  finish();await termination;expect(runtime.hasProcess).toBe(false);
 }
});

test.each([{ code: 1, signal: null }, { code: null, signal: "SIGTERM" }])("an abnormal exit cannot clear a failed taskkill ($code, $signal)", async exit => {
  const { EventEmitter } = await import("node:events");
  const child = Object.assign(new EventEmitter(), { pid: 424242, exitCode: null, signalCode: null });
  const runtime = new ProcessAgentRuntime({
    command: "must-not-start", cwd: process.cwd(), environment: {}, ...resourcePaths(process.cwd()),
    dataRoot: process.cwd(), legacyWorkspace: testWorkspace,
  });
  const failure = new Error("taskkill fixture failure");
  (runtime as any).child = child;
  (runtime as any).terminateProcessTree = async () => ({ taskkillError: failure });
  const termination = (runtime as any).terminateChild(child);
  child.emit("exit", exit.code, exit.signal);
  await expect(termination).rejects.toThrow(failure.message);
  expect(runtime.hasProcess).toBe(true);
  await expect(runtime.start()).rejects.toThrow(failure.message);
});

test.each([false, true])("concurrent protocol failures and stop share tree termination (failure=%s)", async fail => {
  const { EventEmitter } = await import("node:events");
  const child = Object.assign(new EventEmitter(), { pid: 424242, exitCode: null as number | null, signalCode: null });
  const diagnostics: unknown[] = [];
  const runtime = new ProcessAgentRuntime({
    command: "must-not-start", cwd: process.cwd(), environment: {}, ...resourcePaths(process.cwd()),
    dataRoot: process.cwd(), legacyWorkspace: testWorkspace,
    logger: { debug() {}, info() {}, warn() {}, error(_message, fields) { diagnostics.push(fields); }, child() { return this; } },
  });
  (runtime as any).child = child;
  let finish!: () => void, failTree!: (error: Error) => void, treeCalls = 0;
  (runtime as any).terminateProcessTree = () => {
    treeCalls += 1;
    return new Promise<void>((resolve, reject) => { finish = resolve; failTree = reject; });
  };
  child.once("exit", () => { (runtime as any).handleExit(new Error("parent exited")); });
  const first = (runtime as any).failConnection(new Error("first invalid response"));
  const second = (runtime as any).failConnection(new Error("second invalid response"));
  child.exitCode = 0;
  child.emit("exit", 0, null);
  let stopSettled = false;
  const stopped = runtime.stop();
  void stopped.then(() => { stopSettled = true; }, () => { stopSettled = true; });
  const outcomes = Promise.allSettled([first, second, stopped]);
  await Bun.sleep(10);
  const stoppedBeforeTreeExit = stopSettled;
  const failure = new Error("taskkill fixture: descendant access denied");
  if (fail) failTree(failure); else finish();
  const results = await outcomes;
  expect(treeCalls).toBe(1);
  expect(stoppedBeforeTreeExit).toBe(false);
  expect(results.map(result => result.status)).toEqual(["fulfilled", "fulfilled", fail ? "rejected" : "fulfilled"]);
  expect(runtime.hasProcess).toBe(fail);
  if (fail) {
    expect(results[2]).toMatchObject({ reason: failure });
    expect(runtime.status().message).toBe(failure.message);
    expect(diagnostics).toContainEqual({ error: failure });
    const restartError = await runtime.start().catch(error => error);
    expect(restartError).toBe(failure);
  } else {
    expect(runtime.status().state).toBe("stopped");
    expect(diagnostics).toEqual([]);
  }
});
