import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveWorkspaceContext } from "@lxe/core";
import type { AgentJob } from "@lxe/protocol";
import { ProcessAgentRuntime } from "@lxe/gateway/desktop";
import { RunHandle } from "../../gateway/src/orchestration/scheduler";
import { desktopHostMcp } from "../src/main/gateway/host-mcp";

// Only model output is scripted. Use the real CLI process, codemode worker, SDKs and desktop tool adapter.
test("desktop serves two Host MCPs over the agent process stream across turns, cancellation and restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-host-mcp-"));
  const workspace = resolveWorkspaceContext(root);
  const llmConfigRoot = join(root, "config/llm");
  cpSync(resolve("config/llm"), llmConfigRoot, { recursive: true });
  mkdirSync(join(root, "skills"));
  const modelResults: string[] = [];
  let code = "return await Promise.all([tools.mcp__first__echo({}), tools.mcp__second__echo({})])";
  const model = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const body = await request.json() as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
    const last = body.messages.at(-1);
    if (last?.role === "tool") modelResults.push(JSON.stringify(last.content));
    const useTool = body.tools?.length && last?.role === "user";
    const chunk = { id: "test", choices: [useTool ? { index: 0, delta: { tool_calls: [{
      index: 0, id: "call_" + crypto.randomUUID(), type: "function", function: { name: "codemode", arguments: JSON.stringify({ code }) },
    }] }, finish_reason: "tool_calls" } : { index: 0, delta: { content: "ok" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  } });
  const provider = join(llmConfigRoot, "providers/zhipuai.json");
  writeFileSync(provider, JSON.stringify({ ...JSON.parse(readFileSync(provider, "utf8")), base_url: model.url.origin }));
  writeFileSync(join(root, "config/auth.json"), JSON.stringify({ zhipuai: { type: "api_key", key: "fixture" } }));
  const configPath = join(root, "config/mcp_servers.local.json");
  const switches = { imagegen: false, videogen: false };
  writeFileSync(configPath, JSON.stringify({ managed_enabled: switches }));

  const active = new Map<string, RunHandle>();
  const opened: string[] = [], calls: string[] = [];
  const started = Promise.withResolvers<void>(), aborted = Promise.withResolvers<void>();
  const interrupted = Promise.withResolvers<void>(), disconnected = Promise.withResolvers<void>();
  const unblockEvents = Promise.withResolvers<void>();
  const services = ["first", "second"].map(name => {
    const register = desktopHostMcp({ name, title: name, description: "Test echo.", enabled: true },
      [{ name: "echo", inputSchema: { type: "object" } }], async ({ caller, signal, assertCurrent }) => {
        calls.push(`${name}/${caller.session_id}/${caller.turn_id}`);
        if (caller.session_id === "wait" || caller.session_id === "exit") {
          const crash = caller.session_id === "exit";
          (crash ? interrupted : started).resolve();
          await new Promise<void>(resolve => signal.addEventListener("abort", () => {
            (crash ? disconnected : aborted).resolve();
            resolve();
          }, { once: true }));
          assertCurrent();
        }
        if (caller.session_id === "fail") throw new Error('fixture denied token=private-value {"api_key":"private-value"}');
        // This would deadlock if the bridge were serialized behind run_turn or onEvent.
        await runtime.dashboardCall({ operation: "sessions.workspaces", input: {} });
        assertCurrent();
        return { content: [{ type: "text", text: name + "/" + caller.session_id }] };
      });
    const server = register(caller => active.get(caller.session_id)?.jobId === caller.turn_id);
    return { manifest: server.manifest, connect(channel: Parameters<typeof server.connect>[0]) {
      opened.push(name);
      server.connect(channel);
    } };
  });
  const runtime = new ProcessAgentRuntime({
    command: process.execPath, arguments: [resolve("apps/agent-cli/src/main.ts")], cwd: process.cwd(),
    environment: { PATH: process.env.PATH, LOG_LEVEL: "ERROR", LOCAL_LOGS_ENABLED: "0", LXE_DATA_SERVER_ENABLED: "0", AGENT_LLM_PROVIDER: "zhipuai" },
    dataRoot: root, legacyWorkspace: workspace, llmConfigRoot, skillsRoot: join(root, "skills"), userSkillsRoot: join(root, "user-skills"),
    hostMcpServers: services, onEvent: event => event.type === "turn.started" ? unblockEvents.promise : undefined,
  });
  const run = async (session: string, turn = session + "-job") => {
    const job: AgentJob = { job_id: turn, session_id: session, session_key: session, response_route_id: turn,
      user_id: "user", conversation_id: session, is_group: false, message_id: turn, job_kind: "turn", sender_nick: "test",
      source: { platform: "desktop" }, user_input: "hello", raw_data: {}, user_content_blocks: [], diagnostics: [], workspace };
    await runtime.ensureSession({ session_id: session, source: job.source, workspace });
    const handle = new RunHandle(job);
    if (session !== "stale") active.set(session, handle);
    try { return await runtime.runTurn(job, handle); }
    finally { active.delete(session); }
  };
  const toggle = (enabled: boolean) => runtime.dashboardCall({ operation: "mcp.servers.update", input: { name: "second", enabled } });
  try {
    await runtime.start();
    const list = await runtime.dashboardCall({ operation: "mcp.servers.list", input: {} });
    expect(list.items.filter(item => item.transport === "host").map(item => item.name)).toEqual(["first", "second"]);
    expect(opened).toEqual([]);
    await expect(runtime.dashboardCall({ operation: "mcp.servers.add", input: { name: "first", transport: "stdio", command: "fake" } })).rejects.toThrow("reserved");
    const result = await Promise.all([run("one"), run("two")]);
    unblockEvents.resolve();
    expect(result.map(turn => turn.reply)).toEqual(["ok", "ok"]);
    expect(opened.sort()).toEqual(["first", "second"]);
    expect(calls.sort()).toEqual(["first/one/one-job", "first/two/two-job", "second/one/one-job", "second/two/two-job"]);
    for (const id of ["one", "two"]) {
      expect(modelResults.some(text => text.includes("first/" + id) && text.includes("second/" + id))).toBe(true);
    }

    code = "return await tools.mcp__first__echo({})";
    const waiting = run("wait");
    await Promise.race([started.promise, waiting.then(result => { throw new Error(JSON.stringify(result)); })]);
    await runtime.cancelTurn(active.get("wait")!, "user_stop");
    expect((await waiting).status).toBe("cancelled");
    await aborted.promise;
    await run("stale");
    expect(modelResults.at(-1)).toContain("not an active desktop turn");
    await run("fail");
    expect(modelResults.at(-1)).toContain("fixture denied");
    expect(modelResults.at(-1)).not.toContain("private-value");

    await toggle(false);
    code = 'return ["mcp__second__echo" in tools, await tools.mcp__first__echo({})]';
    await run("single");
    expect(modelResults.at(-1)).toContain("false");
    expect(modelResults.at(-1)).toContain("first/single");
    expect(opened).toHaveLength(2);
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({ managed_enabled: { ...switches, second: false } });
    await toggle(true);
    code = "return await tools.mcp__second__echo({})";
    // The idle session missed the off/on cycle. Its original shared lease has been revoked.
    await run("one", "again");
    expect(modelResults.at(-1)).toContain("second/one");
    expect(opened).toEqual(["first", "second", "second"]);

    const pending = run("exit");
    await Promise.race([interrupted.promise, pending.then(result => { throw new Error(JSON.stringify(result)); })]);
    const pid = runtime.status().pid;
    expect(pid).toBeGreaterThan(0);
    process.kill(pid, "SIGKILL");
    await expect(pending).rejects.toThrow("agent-cli exited");
    await disconnected.promise;
    await runtime.start();
    expect(runtime.status().pid).not.toBe(pid);
    await run("restart");
    expect(modelResults.at(-1)).toContain("second/restart");
    expect(opened).toHaveLength(5);
  } finally {
    unblockEvents.resolve();
    await runtime.stop();
    await model.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
