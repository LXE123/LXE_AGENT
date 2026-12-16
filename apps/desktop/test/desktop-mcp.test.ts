import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { DatabaseSync } from "node:sqlite";
import type { AgentJob } from "@lxe/protocol";
import { resolveWorkspaceContext } from "@lxe/core";
import { DesktopAutomations } from "../src/main/gateway/automations";
import { NodeAutomationStore } from "../src/main/gateway/automation-store";
import { startDesktopPipe } from "@lxe/desktop-protocol/local-pipe-server";
import { requestDesktopPipe, encodePipeFrame } from "@lxe/desktop-protocol/local-pipe";
import { takeDesktopMcpConfig } from "../../agent-cli/src/managed-mcps";
import { McpManager, OfficialMcpConnector } from "../../../packages/agent/runtime/src/tooling/mcp";
import { ToolRegistry } from "../../../packages/agent/runtime/src/tooling/registry";
import { TypeScriptAgentRuntime } from "../../../packages/agent/runtime/src/engine/runtime";
import { SqliteRuntimeStore } from "../../../packages/agent/runtime/src/state/storage";
import { PermissionPolicyService } from "../../../packages/agent/runtime/src/permissions/policy";
import { messageFixture } from "../../../packages/agent/runtime/test/message-fixtures";

const eventually = async (test: () => boolean) => { const end = Date.now()+3000; while (!test() && Date.now()<end) await Bun.sleep(10); expect(test()).toBe(true); };

test("real Runtime -> managed MCP stdio -> authenticated desktop pipe -> persisted schedule, with caller isolation", async () => {
  const root = mkdtempSync(join(tmpdir(),"lxe-desktop-mcp-")), workspace = resolveWorkspaceContext(root);
  const db = new Database(join(root,"gateway.sqlite3"));
  const environment: Record<string,string|undefined> = {};
  let active = true;
  let callerMode = "workspace-write";
  const app = new DesktopAutomations({ store: new NodeAutomationStore(db as unknown as DatabaseSync), environment,
    node: process.execPath, script: join(import.meta.dir,"../src/mcp/server.ts"), changed() {}, onError(error) { throw error; },
    runtime: { isReady:true, dashboardCall: async (call: {operation:string; input: {session_id?: string}}) => {
      if (call.operation === "sessions.workspaces") return {items:[{workspace_id:"ws",directory:root}]};
      if (call.operation === "sessions.detail") return {session:{source_summary:{platform:call.input.session_id === "remote" ? "feishu" : "desktop"},permission_mode:callerMode}};
      throw new Error(`unexpected RPC ${call.operation}`);
    } } as unknown as ConstructorParameters<typeof DesktopAutomations>[0]["runtime"],
    composition: { parts: { scheduler: {
      isSessionDeletionFenced: () => false,
      activeRun: (sessionId: string) => active ? { jobId: "t1", cancelled: false,
        originJob: { source: { platform: sessionId === "remote" ? "feishu" : "desktop" } } } : undefined,
    } } } as unknown as ConstructorParameters<typeof DesktopAutomations>[0]["composition"],
  });
  await app.openPipe();
  const pipe = environment.LXE_DESKTOP_MCP_PIPE!, token = environment.LXE_DESKTOP_MCP_TOKEN!;
  const config = takeDesktopMcpConfig(environment)!; config.exposure="direct";
  expect(Object.keys(environment)).toEqual([]); expect(JSON.stringify(config.args)).not.toContain(token);
  const manager = new McpManager({servers:[config]}), tools = new ToolRegistry();
  const store = new SqliteRuntimeStore(join(root,"agent.sqlite3")); let calls = 0;
  const runtime = new TypeScriptAgentRuntime({permissionPolicy:new PermissionPolicyService(), store, tools, systemPrompt:"test", provider:{summarize:async()=>{throw new Error("unexpected summary");},turn:async request=>{
    if (++calls===1) return messageFixture({stopReason:"toolUse",content:[{type:"tool_call",id:"create",name:"mcp__lxe_desktop__automation_update",arguments:{mode:"create",definition:{name:"check",prompt:"report",timezone:"Asia/Shanghai",target:{mode:"reuse",session_id:"current"},schedule:{kind:"interval",minutes:60}}}}]});
    expect(JSON.stringify(request.messages)).not.toContain('"is_error":true');
    return messageFixture({content:[{type:"text",text:"scheduled"}]});
  }},emitter:{emit:async()=>{},typing:async()=>{}}});
  const job: AgentJob = {job_id:"t1",session_id:"s1",session_key:"s1",response_route_id:"r",user_id:"u",conversation_id:"s1",is_group:false,message_id:"t1",user_input:"schedule a check",job_kind:"turn",sender_nick:"test",source:{platform:"desktop"},raw_data:{},user_content_blocks:[],diagnostics:[],workspace};
  const handle={signal:new AbortController().signal,cancelled:false,drainSteering:()=>[],registerProcess:()=>()=>{}};
  try {
    await manager.start(tools); expect(manager.status(config.name).connected).toBe(true);
    await runtime.start(); await store.ensureSession({session_id:"s1",source:{platform:"desktop"},workspace});
    expect((await runtime.runTurn(job,handle)).status).toBe("completed"); expect(calls).toBe(2);
    expect(app.service.list()).toHaveLength(1); expect(app.service.list()[0]!.target).toEqual({mode:"reuse",session_id:"s1"});
    const connection = await new OfficialMcpConnector().connect(config);
    try {
      expect(connection.protocolVersion).toBe("2026-07-28");
      expect((await connection.callTool("automation_list",{})).isError).toBe(true);
      expect((await connection.callTool("automation_list",{},undefined,{"lxe.desktop/caller":{session_id:"s1",turn_id:"t1",tool_call_id:"foreign",platform:"feishu"}})).isError).toBe(true);
      const schema = connection.tools.find(tool => tool.name === "automation_update")?.inputSchema;
      expect(schema).toBeDefined();
      expect(JSON.stringify(schema)).not.toContain("permission_mode");
      const caller = { "lxe.desktop/caller": { session_id: "s1", turn_id: "t1", tool_call_id: "edit", platform: "desktop" } };
      const target = { mode: "new", workspace_id: "ws" } as const;
      const definition = { name: "check", prompt: "report", timezone: "UTC", schedule: { kind: "interval", minutes: 60 } as const, target };
      const task = app.service.list()[0]!;
      const feishu = { "lxe.desktop/caller": { session_id: "remote", turn_id: "t1", tool_call_id: "schedule", platform: "feishu" } };
      const list = await connection.callTool("automation_list", {}, undefined, feishu);
      expect(list.isError).not.toBe(true);
      expect(list.content[0]?.text).toContain(task.id);
      const reuse = await connection.callTool("automation_update", { mode: "create",
        definition: { ...definition, target: { mode: "reuse", session_id: "current" } } }, undefined, feishu);
      expect(reuse.isError).toBe(true);
      expect(reuse.content[0]?.text).toContain("定时任务只能绑定桌面对话");
      const created = await connection.callTool("automation_update", { mode: "create", definition }, undefined, feishu);
      expect(created.isError).not.toBe(true);
      const remoteTask = app.service.list().find(item => item.id !== task.id)!;
      expect(remoteTask.target).toEqual(target);
      const deleted = await connection.callTool("automation_update", {
        mode: "delete", id: remoteTask.id, version: remoteTask.version,
      }, undefined, feishu);
      expect(deleted.isError).not.toBe(true);
      expect(app.service.list()).toEqual([task]);
      const configured = await app.service.save({ id: task.id, version: task.version,
        definition: { ...definition, target: { ...target, permission_mode: "read-only" } } });
      const update = { mode: "update", id: configured.id, version: configured.version };
      for (const args of [{ mode: "create" }, update]) {
        const rejected = await connection.callTool("automation_update", { ...args,
          definition: { ...definition, target: { ...target, permission_mode: "danger-full-access" } } }, undefined, caller);
        expect(rejected.isError).toBe(true);
        expect(rejected.content[0]?.text).toContain("Only the user can set target.permission_mode");
      }
      const edit = await connection.callTool("automation_update", { ...update, definition: { ...definition, prompt: "updated report" } }, undefined, caller);
      expect(edit.isError).not.toBe(true);
      expect(app.service.get(task.id)).toMatchObject({ prompt: "updated report", target: { ...target, permission_mode: "read-only" } });
      // A chat may not rewrite a task that runs with more access than the chat itself has.
      const elevated = await app.service.save({ id: task.id, version: app.service.get(task.id).version,
        definition: { ...definition, target: { ...target, permission_mode: "danger-full-access" } } });
      const elevatedUpdate = { mode: "update", id: elevated.id, version: elevated.version };
      const escalation = await connection.callTool("automation_update", { ...elevatedUpdate, definition: { ...definition, prompt: "anything" } }, undefined, caller);
      expect(escalation.isError).toBe(true);
      expect(escalation.content[0]?.text).toContain("above this chat's workspace-write");
      expect(app.service.get(task.id)).toMatchObject({ prompt: "report", target: { permission_mode: "danger-full-access" } });
      callerMode = "danger-full-access";
      const trusted = await connection.callTool("automation_update", { ...elevatedUpdate, definition: { ...definition, prompt: "full report" } }, undefined, caller);
      expect(trusted.isError).not.toBe(true);
      expect(app.service.get(task.id)).toMatchObject({ prompt: "full report", target: { ...target, permission_mode: "danger-full-access" } });
      active=false;
      expect((await connection.callTool("automation_list",{},undefined,{"lxe.desktop/caller":{session_id:"s1",turn_id:"t1",tool_call_id:"stale",platform:"desktop"}})).isError).toBe(true);
    } finally { await connection.close(); }
    await expect(requestDesktopPipe(pipe,"wrong-token","tools/list",{})).rejects.toThrow("authentication failed");
    await manager.setEnabled(config.name,false); expect(manager.status(config.name).connected).toBe(false);
    expect(app.service.list()).toHaveLength(1);
  } finally {
    await runtime.stop(); await manager.stop(); await app.close();
    // Finalize Bun's prepared statements on close, matching production node:sqlite on Windows.
    db.close(true); rmSync(root,{recursive:true,force:true});
  }
  if (process.platform!=="win32") expect(existsSync(pipe)).toBe(false);
}, 20_000);

test("pipe cancellation reaches the host, bounded framing rejects overflow, and close fails pending requests", async () => {
  let aborted=false, entered=false;
  const pipe=await startDesktopPipe({token:"secret",call:async(_method,_params,signal)=>{
    entered=true; await new Promise<void>(resolve=>signal.addEventListener("abort",()=>{aborted=true;resolve();},{once:true})); return {};
  }});
  const controller=new AbortController();
  const result=requestDesktopPipe(pipe.path,"secret","hang",{},controller.signal).catch(error=>error);
  await eventually(()=>entered); controller.abort(new Error("user cancelled")); expect(String(await result)).toContain("user cancelled");
  await eventually(()=>aborted); entered=false;
  const closed=requestDesktopPipe(pipe.path,"secret","hang",{}).catch(error=>error); await eventually(()=>entered); await pipe.close();
  expect(String(await closed)).toContain("closed");
  expect(()=>encodePipeFrame("x".repeat(1_048_576))).toThrow("1 MiB");
});
