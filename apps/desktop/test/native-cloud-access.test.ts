import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Logger } from "@lxe/core";
import { DesktopCloudService } from "../src/main/cloud/desktop-cloud";
import { DesktopCloudEnrollmentManager } from "../src/main/cloud/rules/cloud-enrollment";
import { DesktopConfigStore } from "../src/main/config-store";
import { AccountCloudClient } from "../src/main/cloud/account-cloud-client";
import { CloudContextError } from "../src/main/cloud/cloud-context";
import { CloudHttpError, parseCloudError } from "../src/main/cloud/cloud-errors";
import { DirectNativeCloudClient } from "../src/main/cloud/native-cloud-client";
import { DesktopUpdateApi, updateConnectionReady } from "../src/main/updates/update-api";
import { DesktopUpdateService } from "../src/main/updates/update-service";
const roots: string[] = [];
const safe = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() };
const logs: unknown[] = [];
const logger: Logger = { debug() {}, info() {}, warn(m, f) { logs.push([m,f]); }, error() {}, child() { return logger; } };
afterEach(() => { roots.splice(0).forEach(r => rmSync(r,{ recursive:true, force:true })); logs.length=0; });
function fixture() {
  const root = mkdtempSync(join(tmpdir(),"native-cloud-")); roots.push(root); mkdirSync(join(root,"workspace"));
  let config = new DesktopConfigStore(root, join(root,"workspace"), safe, {platform:"win32"});
  const device = { kind:"managed_device", id:"pc", display_name:"PC", wireguard_ip:"10.88.0.28" };
  let role = "administrator", revision = "a".repeat(64), offline = false, denied = false, available = true;
  let pause: Promise<void> | null = null;
  const requests: string[] = [];
  const context = () => ({response_schema:"lxe.device-context.v1",device:{...device}, permission: {
    assignment_version:1, profile:{id:"fba",revision:1,labels:{"zh-CN":"FBA","en-US":"FBA"}},
    grants:{skill_types:["default"],desktop_features:["erp_dashboard"],server_capabilities:["erp"],erp_actions:["purchase_import"]}}});
  const make = (overrides: Partial<ConstructorParameters<typeof DesktopCloudService>[0]> = {}) => new DesktopCloudService({ dataRoot:root, supported:false, config, logger,
    enrollments:new DesktopCloudEnrollmentManager(), provisioner:{provision:async()=>{throw Error("no provisioning");}},
    onConfigured:async()=>{}, fetch:async()=>{throw Error("must not request old identity");},
    contextClient:{query:async()=>{if(offline)throw new CloudContextError("offline","cloud_connection_failed");
      if(denied)throw new CloudContextError("denied","business_device_denied",403);return context();}},
    accessClient:{request:async(_server,path,_signal,body)=>{
      requests.push(path);
      if(path==="/api/v1/device-access")return {response_schema:"lxe.device-access.v1",device:{...device},
        management_role:role,management_version:1,managed_llm_v2:{revision:1,default_target:available?{provider:"deepseek",model:"deepseek-v4-flash"}:null,
          models:available?[{provider:"deepseek",model:"deepseek-v4-flash",available:true,credential_revision:revision}]:[]}};
      const observed={...device}; if(pause)await pause;
      if(path.includes("browser-handoff"))return {device:observed,code: ((body as any).target==="erp"?"lxe_erp_handoff_":"lxe_handoff_")+"x".repeat(43),expires_at:4000000000};
      return {device:observed,credential:{provider:"deepseek",model:"deepseek-v4-flash",api_key:"fixture-key-"+revision[0],credential_revision:revision}};
    }}, ...overrides });
  return {root,get config(){return config;},device,requests,make,setRole:(v:string)=>role=v,setRevision:(v:string)=>revision=v.repeat(64),
    setOffline:(v:boolean)=>offline=v,setDenied:(v:boolean)=>denied=v,setAvailable:(v:boolean)=>available=v,setPause:(v:Promise<void>)=>pause=v,
    restart:()=>config=new DesktopConfigStore(root,join(root,"workspace"),safe,{platform:"win32"})};
}
test("two independent unbound Windows directories fetch models and open scoped browser destinations",async()=>{
  const a=fixture(),b=fixture(); const x=a.make(),y=b.make();
  await x.start();await y.start();
  for(const f of [a,b]) {
    expect(f.config.cloudConfiguration().managed).toBe(false);
    expect(f.config.cloudIdentityCredential()).toBe("");
    expect(f.config.state().credential_source).toBe("cloud");
    expect(f.config.managedLlmOwner()?.id).toBe("pc");
  }
  expect(x.state().native_access).toMatchObject({status:"connected",model_status:"ready",is_admin:true});
  expect(await x.adminDashboardUrl()).toContain("/workbench?open=admin#handoff=lxe_handoff_");
  expect(await x.erpDashboardUrl()).toContain("/workbench?open=erp#handoff=lxe_erp_handoff_");
  await x.clearModelCache();expect(a.config.managedLlmState().credentials).toHaveLength(0);
  expect(b.config.managedLlmState().credentials).toHaveLength(1);
  await x.check();expect(a.config.managedLlmState().credentials).toHaveLength(1);
  await x.stop();await y.stop();
});
test("fresh Windows installation checks updates automatically through native discovery without enrollment",async()=>{
  const f=fixture(),cloud=f.make();
  const requests:string[]=[];
  const updates=new DesktopUpdateService({supported:true,configured:()=>updateConnectionReady(cloud.state()),
    api:new DesktopUpdateApi(()=>cloud.state(),"0.3.1",undefined,async url=>{
      requests.push(url.href);return Response.json({state:"up_to_date"});
    }),
    installer:{download:async()=>{throw Error("must not download automatically");},verify:async()=>{},install:()=>{throw Error("must not install automatically");}},
    prepareInstall:async()=>undefined,cleanup:async()=>{},
  });
  try {
    await cloud.start();
    expect(f.config.cloudConfiguration()).toMatchObject({managed:false,data_server_url:""});
    expect(cloud.state().connection).not.toBe("connected");
    expect(updateConnectionReady(cloud.state())).toBe(true);
    updates.start();updates.wake();
    const deadline=Date.now()+4000;
    while(!requests.length&&Date.now()<deadline)await Bun.sleep(20);
    expect(requests).toEqual(["http://10.88.0.1:8000/api/v1/desktop-updates/latest?platform=windows-x64&current_version=0.3.1"]);
    expect(updates.state()).toMatchObject({phase:"idle"});
    f.setOffline(true);await cloud.check();expect(updateConnectionReady(cloud.state())).toBe(false);
    f.setOffline(false);await cloud.check();expect(updateConnectionReady(cloud.state())).toBe(true);
  } finally {updates.stop();await cloud.stop();}
});
test("offline restart retains owned cache; denial removes it; local credentials and preferences survive",async()=>{
  const f=fixture();f.config.saveLocalModelCredential({provider:"deepseek",api_key:"personal"});
  let s=f.make();await s.start();expect(f.config.state().credential_source).toBe("local");await s.stop();
  f.restart();f.setOffline(true);s=f.make();await s.start();
  expect(s.state().native_access).toMatchObject({status:"offline",model_status:"cached"});
  expect(s.state().native_access!.verified_at).toBeGreaterThan(0);
  expect(f.config.managedLlmState().credentials).toHaveLength(1);
  await expect(s.erpDashboardUrl()).rejects.toThrow();
  f.setOffline(false);f.setDenied(true);await s.check();
  expect(f.config.managedLlmState().credentials).toHaveLength(0);
  expect(f.config.state().credential_source).toBe("local");
  await s.stop();
});
test("identity changes require confirmation; role changes disable admin; publication removes keys",async()=>{
  const f=fixture(),s=f.make();await s.start();
  f.device.id="second";await s.check();expect(s.state().device_context?.pending_device?.id).toBe("second");
  expect(f.config.managedLlmState().credentials).toHaveLength(0);
  await expect(s.adminDashboardUrl()).rejects.toThrow();
  await s.confirmDevice();expect(f.config.managedLlmOwner()?.id).toBe("second");
  f.setRole("member");await s.check();await expect(s.adminDashboardUrl()).rejects.toThrow();
  expect(await s.erpDashboardUrl()).toContain("erp_handoff");
  f.setAvailable(false);await s.check();expect(f.config.managedLlmState().credentials).toHaveLength(0);
  await s.stop();
});
test("late model responses after cache clear cannot repopulate credentials",async()=>{
  const f=fixture(),s=f.make();await s.start();f.setRevision("b");
  let resume!:()=>void;f.setPause(new Promise<void>(r=>resume=r));
  const pending=s.check();while(f.requests.filter(p=>p.includes("llm-credential")).length<2)await Bun.sleep(1);
  await s.clearModelCache();resume();await pending;
  expect(f.config.managedLlmState().credentials).toHaveLength(0);await s.stop();
});
test("direct transport ignores proxies, never sends credentials/cookies, and never follows redirects",async()=>{
  // Bun 1.4.2 on Windows retains proxy state after process.env is restored.
  // Keep the deliberately broken proxies out of the shared test process.
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "fixtures/native-cloud-transport.ts")], {
    env: { ...process.env, HTTP_PROXY: "http://127.0.0.1:1", http_proxy: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1", https_proxy: "http://127.0.0.1:1",
      ALL_PROXY: "http://127.0.0.1:1", all_proxy: "http://127.0.0.1:1", NO_PROXY: "", no_proxy: "" },
    stdout: "pipe", stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(code, `Native cloud transport fixture\n${stdout}\n${stderr}`).toBe(0);
  expect(JSON.parse(stdout)).toEqual({ paths: ["/api/v1/device-access", "/api/v1/device-access/redirect"], redirectStatus: 302 });
});
test("HTTP diagnostics parse full long JSON and redact model keys before logging/display",async()=>{
  const upstream=Bun.serve({hostname:"127.0.0.1",port:0,fetch(){return Response.json({padding:"x".repeat(6000),detail:{
    code:"new_code",user_message:"请重试",message:"diagnostic",api_key:"must-not-leak"}},{status:403});}});
  try{await new DirectNativeCloudClient().request("http://127.0.0.1:"+upstream.port,"/api/v1/device-access",new AbortController().signal);
    throw Error("expected failure");}catch(e){expect(e).toBeInstanceOf(CloudHttpError);expect((e as Error).message).toBe("请重试");
    expect(JSON.stringify(e)).not.toContain("must-not-leak");}finally{upstream.stop(true);}
});

test("unknown legacy model cache is removed, while attributable enrollment cache migrates", async () => {
  for (const enrolled of [false, true]) {
    const f=fixture();
    if (enrolled) f.config.saveCloudEnrollment({deviceId:"pc",deviceName:"PC",vpnIp:f.device.wireguard_ip,
      dataServerUrl:"http://10.88.0.1:8000",tunnelName:"",apiKey:"lxe_client_pc.fixture"});
    f.config.saveLocalModelCredential({provider:"deepseek",api_key:"personal"});
    f.config.saveManagedLlmState({revision:1,default_target:{provider:"deepseek",model:"deepseek-v4-flash"},
      models:[{provider:"deepseek",model:"deepseek-v4-flash",available:true,credential_revision:"a".repeat(64)}],
      credentials:[{provider:"deepseek",model:"deepseek-v4-flash",api_key:"fixture",credential_revision:"a".repeat(64),fetched_at:1,invalid_revision:""}]});
    f.restart();
    expect(f.config.managedLlmState().credentials).toHaveLength(enrolled?1:0);
    expect(f.config.managedLlmOwner()?.id ?? null).toBe(enrolled?"pc":null);
    expect(f.config.state().credential_source).toBe("local");
  }
});
test.each(["credential","handoff"] as const)("mismatched %s response clears the old device cache",async stage=>{
  const f=fixture(),normal=f.make();await normal.start();await normal.stop();
  const s=f.make({accessClient:{request:async(_server,path)=>{
    if(path==="/api/v1/device-access") return {response_schema:"lxe.device-access.v1",device:f.device,
      management_role:"administrator",management_version:1,managed_llm_v2:{revision:1,default_target:{provider:"deepseek",model:"deepseek-v4-flash"},
        models:[{provider:"deepseek",model:"deepseek-v4-flash",available:true,credential_revision:(stage==="credential"?"b":"a").repeat(64)}]}};
    return {device:{...f.device,id:"different"},code:"lxe_handoff_"+"x".repeat(43),expires_at:4000000000};
  }}});
  await s.start();
  if(stage==="handoff") await expect(s.adminDashboardUrl()).rejects.toThrow("identity changed");
  expect(f.config.managedLlmState().credentials).toHaveLength(0);
  expect(s.state().native_access?.status).toBe("denied");await s.stop();
});
test("model-specific failure does not prevent another published model or browser login",async()=>{
  const f=fixture();
  const s=f.make({accessClient:{request:async(_server,path)=>{
    if(path==="/api/v1/device-access")return {response_schema:"lxe.device-access.v1",device:f.device,management_role:"member",management_version:1,
      managed_llm_v2:{revision:1,default_target:{provider:"deepseek",model:"deepseek-v4-pro"},
        models:["deepseek-v4-flash","deepseek-v4-pro"].map(model=>({provider:"deepseek",model,available:true,credential_revision:"a".repeat(64)}))}};
    if(path.includes("browser-handoff"))return {device:f.device,code:"lxe_erp_handoff_"+"x".repeat(43),expires_at:4000000000};
    if(path.includes("flash"))throw new CloudHttpError(parseCloudError('{"detail":{"code":"model_unavailable","user_message":"模型已下架","message":"No model"}}'),404,"failed");
    return {device:f.device,credential:{provider:"deepseek",model:"deepseek-v4-pro",credential_revision:"a".repeat(64),api_key:"fixture"}};
  }}});
  await s.start();expect(f.config.managedLlmState().credentials.map(c=>c.model)).toEqual(["deepseek-v4-pro"]);
  expect(s.state().native_access?.last_error).toBe("模型已下架");
  expect(await s.erpDashboardUrl()).toContain("erp_handoff");await s.stop();
});
test("stopping an in-flight handoff discards the late code",async()=>{
  const f=fixture(),s=f.make();await s.start();
  let resume!:()=>void;f.setPause(new Promise<void>(r=>resume=r));
  const pending=s.erpDashboardUrl().catch(error=>error);
  await s.stop();resume();expect((await pending).message).toContain("cancelled");
});
test("a missing native endpoint asks for a server upgrade and never falls back to enrollment",async()=>{
  const upstream=Bun.serve({hostname:"127.0.0.1",port:0,fetch(){return Response.json({detail:"Not Found"},{status:404});}});
  const f=fixture(),client=new DirectNativeCloudClient();
  const s=f.make({accessClient:{request:(_url,path,signal,body)=>client.request("http://127.0.0.1:"+upstream.port,path,signal,body)}});
  try{await s.start();expect(s.state().native_access?.last_error).toContain("升级服务器");
    expect(f.config.managedLlmState().credentials).toHaveLength(0);
    expect(f.config.cloudConfiguration().managed).toBe(false);
  }finally{await s.stop();upstream.stop(true);}
});

test("account context and native access pin the origin, scrub diagnostics and lock the requesting session", async () => {
  const origin = "https://account.test", token = "s".repeat(43);
  let active: string | null = token;
  const revoked: string[] = [], calls: string[] = [];
  let respond = () => Response.json({ok:true});
  const client = new AccountCloudClient({serverOrigin:origin,sessionMode:()=>"account",activeToken:()=>active,
    isExpired:()=>!active,markSessionExpired:expected=>{revoked.push(expected);if(active===expected)active=null;}},
    async(url,init)=>{
      calls.push(url); expect(init).toMatchObject({redirect:"error",cache:"no-store",credentials:"omit"});
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer "+token);
      expect(new Headers(init.headers).get("X-LXE-Client")).toBe("cli");
      expect(new Headers(init.headers).get("Accept")).toBe("application/json");
      return respond();
    });
  const signal = new AbortController().signal;
  const path = "/api/v1/device-access";
  await expect(client.request(origin,path+"/browser-handoff",signal)).rejects.toThrow("WireGuard");
  await expect(client.query("https://other.test",signal)).rejects.toThrow("origin");
  await expect(client.request(origin,"/api/v1/desktop-updates/latest",signal)).rejects.toThrow("path");
  expect(calls).toEqual([]);
  expect(await client.query(origin,signal)).toEqual({ok:true});
  respond = () => new Response('{"api_key":"private-fixture" malformed');
  await expect(client.request(origin, path + "/media-credential?kind=image", signal)).rejects.toThrow("Invalid account cloud JSON response");
  const json = JSON.stringify({ ok: true });
  respond = () => new Response(json.padEnd(3 * 1024 ** 2));
  expect(await client.query(origin, signal)).toEqual({ ok: true });
  respond = () => new Response(json.padEnd(4 * 1024 ** 2 + 1));
  await expect(client.query(origin, signal)).rejects.toThrow("Cloud response exceeded 4194304 bytes [truncated]");
  respond = () => Response.json({detail:{code:token,user_message:"retry "+token}},{status:429,headers:{"Retry-After":"12"}});
  const busy = await client.request(origin,path,signal).catch(error=>error as CloudHttpError) as CloudHttpError;
  expect(busy).toBeInstanceOf(CloudHttpError);
  expect(busy.detail.code).toBeUndefined();
  expect(busy.message).toContain("Retry-After: 12"); expect(busy.detail.diagnostic).not.toContain(token);
  expect(busy.message).not.toContain(token);
  for (const operation of [()=>client.query(origin,signal), ()=>client.request(origin,path,signal),
    ()=>client.request(origin,path+"/llm-credential?model=a",signal)]) {
    active = token; respond = () => new Response(null,{status:401});
    await expect(operation()).rejects.toThrow("会话已失效");
    const n = calls.length;
    await expect(operation()).rejects.toThrow("会话已失效"); expect(calls).toHaveLength(n);
  }
  expect(revoked).toEqual([token,token,token]);
});

test("exec credentials follow the current principal, stay in memory and clear on refresh or disconnect", async () => {
  const f = fixture();
  let now = Date.now(), signed = 0;
  let advertised = ["LINKFOX_AGENT_API_KEY", "PATH"];
  let owner = f.device;
  let value = "fixture-exec-value";
  const cloud = f.make({ now: () => now, accessClient: { request: async (_, path) => {
    if (path === "/api/v1/device-access") return {
      response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
      managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_exec_env_v1: advertised,
    };
    if (path !== "/api/v1/device-access/exec-environment") throw new Error("Unexpected credential path");
    signed++;
    if (value === "offline") throw new Error("fixture-exec-diagnostic-containing-key");
    return { device: owner, environment: { LINKFOX_AGENT_API_KEY: value, PATH: "bad", NODE_OPTIONS: "bad" } };
  } } });
  try {
    await cloud.start();
    expect(await cloud.execEnvironment()).toEqual({ LINKFOX_AGENT_API_KEY: value });
    expect(await cloud.execEnvironment()).toEqual({ LINKFOX_AGENT_API_KEY: value });
    expect(signed).toBe(1);
    now += 121_000;
    expect(await cloud.execEnvironment()).toEqual({});
    value = "fixture-exec-rotated";
    await cloud.check();
    expect(await cloud.execEnvironment()).toEqual({ LINKFOX_AGENT_API_KEY: value });
    advertised = [];
    await cloud.check();
    expect(await cloud.execEnvironment()).toEqual({});
    expect(signed).toBe(2);
    advertised = ["LINKFOX_AGENT_API_KEY"];
    owner = { ...f.device, id: "other" };
    await cloud.check();
    expect(await cloud.execEnvironment()).toEqual({});
    expect(cloud.state().native_access?.status).toBe("denied");
    expect(f.config.managedLlmOwner()).toBeNull();
    owner = f.device;
    for (value of ["bad\nkey", "x".repeat(4097), "offline"]) {
      await cloud.check();
      expect(await cloud.execEnvironment()).toEqual({});
      expect(cloud.state().native_access?.status).toBe("connected");
    }
    value = "fixture-exec-restored";
    await cloud.check();
    expect(await cloud.execEnvironment()).toEqual({ LINKFOX_AGENT_API_KEY: value });
    f.setDenied(true);
    await cloud.check();
    expect(await cloud.execEnvironment()).toEqual({});
    expect(JSON.stringify([cloud.state(), f.config.state(), logs, f.config.environment()])).not.toContain("fixture-exec-");
    for (const file of readdirSync(join(f.root, "config"), { withFileTypes: true })) {
      if (file.isFile()) expect(readFileSync(join(f.root, "config", file.name)).toString()).not.toContain("fixture-exec-");
    }
  } finally { await cloud.stop(); }
  expect(await cloud.execEnvironment()).toEqual({});
});

test("exec uses warm credentials during refresh and never waits for unrelated model work", async () => {
  const f = fixture();
  const models = Promise.withResolvers<void>(), modelStarted = Promise.withResolvers<void>();
  const rotation = Promise.withResolvers<void>(), rotating = Promise.withResolvers<void>();
  const target = { provider: "deepseek", model: "deepseek-v4-flash" };
  const revision = "a".repeat(64);
  let now = Date.now(), requests = 0;
  const cloud = f.make({ now: () => now, accessClient: { request: async (_, path) => {
    if (path === "/api/v1/device-access") return {
      response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
      managed_llm_v2: { revision: 1, default_target: target, models: [{ ...target, available: true, credential_revision: revision }] },
      managed_exec_env_v1: ["LINKFOX_AGENT_API_KEY"],
    };
    if (path.includes("llm-credential")) {
      modelStarted.resolve();
      await models.promise;
      return { device: f.device, credential: { ...target, credential_revision: revision, api_key: "fixture-model" } };
    }
    if (++requests === 2) { rotating.resolve(); await rotation.promise; }
    return { device: f.device, environment: { LINKFOX_AGENT_API_KEY: "fixture-exec-" + requests } };
  } } });
  const immediate = () => Promise.race([cloud.execEnvironment(), Bun.sleep(500).then(() => "blocked")]);
  try {
    const start = cloud.start();
    const first = immediate();
    await modelStarted.promise;
    expect(await first).toEqual({ LINKFOX_AGENT_API_KEY: "fixture-exec-1" });
    models.resolve();
    await start;
    now += 60_000;
    const refresh = cloud.check();
    expect(await immediate()).toEqual({ LINKFOX_AGENT_API_KEY: "fixture-exec-1" });
    await rotating.promise;
    expect(await immediate()).toEqual({ LINKFOX_AGENT_API_KEY: "fixture-exec-1" });
    // A newer status response cannot extend the old secret's 120-second lifetime.
    now += 61_000;
    const afterExpiry = cloud.execEnvironment();
    rotation.resolve();
    expect(await afterExpiry).toEqual({ LINKFOX_AGENT_API_KEY: "fixture-exec-2" });
    await refresh;
    expect(requests).toBe(2);
  } finally { models.resolve(); rotation.resolve(); await cloud.stop(); }
});

test.each(["business_capability_denied", "business_device_denied", "business_device_ambiguous", "account_session_required", "wrong_owner"])(
  "exec refresh distinguishes a revoked grant from loss of identity (%s)", async code => {
    const f = fixture();
    const target = { provider: "deepseek", model: "deepseek-v4-flash" };
    const pendingModel = Promise.withResolvers<void>();
    let deny = false;
    const cloud = f.make({ accessClient: { request: async (_, path) => {
      const revision = (deny && code !== "business_capability_denied" ? "b" : "a").repeat(64);
      if (path === "/api/v1/device-access") return {
        response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
        managed_llm_v2: { revision: 1, default_target: target, models: [{ ...target, available: true, credential_revision: revision }] },
        managed_exec_env_v1: ["LINKFOX_AGENT_API_KEY"],
      };
      if (path.includes("llm-credential")) {
        if (deny) await pendingModel.promise;
        return { device: f.device, credential: { ...target, credential_revision: revision, api_key: "fixture-model" } };
      }
      if (!deny) return { device: f.device, environment: { LINKFOX_AGENT_API_KEY: "fixture-exec" } };
      if (code === "wrong_owner") return { device: { ...f.device, id: "other" }, environment: { LINKFOX_AGENT_API_KEY: "wrong" } };
      throw new CloudHttpError({ code, diagnostic: code, userMessage: undefined }, code === "account_session_required" ? 401 : 403, code);
    } } });
    try {
      await cloud.start();
      expect(f.config.managedLlmState().credentials).toHaveLength(1);
      expect(await cloud.execEnvironment()).toEqual({ LINKFOX_AGENT_API_KEY: "fixture-exec" });
      deny = true;
      const check = cloud.check();
      expect(await Promise.race([check.then(() => "done"), Bun.sleep(500).then(() => "blocked")])).toBe("done");
      expect(await cloud.execEnvironment()).toEqual({});
      const grantOnly = code === "business_capability_denied";
      expect(cloud.state().native_access?.status).toBe(grantOnly ? "connected" : "denied");
      pendingModel.resolve();
      await Bun.sleep(0);
      expect(f.config.managedLlmState().credentials).toHaveLength(grantOnly ? 1 : 0);
      if (!grantOnly) expect(f.config.managedLlmOwner()).toBeNull();
    } finally { pendingModel.resolve(); await cloud.stop(); }
  },
);

test("account logout and a late exec credential response cannot restore the previous user's key", async () => {
  const f = fixture();
  const device = { kind: "account_user", id: "employee", display_name: "Employee", wireguard_ip: "" };
  const origin = "https://account.test";
  const token = "t".repeat(43);
  let expired = false, delay = false;
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const cloud = f.make({
    account: { serverOrigin: origin, sessionMode: () => "account", activeToken: () => token,
      isExpired: () => expired, markSessionExpired() {} },
    accountFetch: async (url, init) => {
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer " + token);
      const path = new URL(url).pathname;
      if (path === "/api/v1/device-context") return Response.json({
        response_schema: "lxe.device-context.v1", device, permission: {
          assignment_version: 1, profile: { id: "direct", revision: 1, labels: { "zh-CN": "员工", "en-US": "Employee" } },
          grants: { skill_types: ["default"], desktop_features: [], server_capabilities: ["linkfox"], erp_actions: [] },
        },
      });
      if (path === "/api/v1/device-access") return Response.json({
        response_schema: "lxe.device-access.v1", device, management_role: "member", management_version: 1,
        managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_exec_env_v1: ["LINKFOX_AGENT_API_KEY"],
      });
      expect(path).toBe("/api/v1/device-access/exec-environment");
      if (delay) { started.resolve(); await release.promise; }
      return Response.json({ device, environment: { LINKFOX_AGENT_API_KEY: "fixture-account-exec" } });
    },
  });
  try {
    await cloud.start();
    expect(await cloud.execEnvironment()).toEqual({ LINKFOX_AGENT_API_KEY: "fixture-account-exec" });
    expired = true;
    expect(await cloud.execEnvironment()).toEqual({});
    expired = false;
    delay = true;
    await cloud.clearModelCache();
    const check = cloud.check();
    await started.promise;
    const pending = cloud.execEnvironment();
    expired = true;
    await cloud.handleAccountChanged();
    release.resolve();
    await check;
    expect(await pending).toEqual({});
    expect(await cloud.execEnvironment()).toEqual({});
  } finally { release.resolve(); await cloud.stop(); }
});

test("media gets just-in-time, model-bound credentials without persisting the company secret", async () => {
  const f = fixture();
  const image = { kind: "image", provider: "volcengine", model: "doubao-seedream-5-5-261028" };
  const video = { kind: "video", provider: "bailian", model: "happywan" };
  let prohibited = false;
  let published = [image, video];
  let calls = 0;
  const cloud = f.make({ accessClient: { request: async (_, path) => {
    if (path === "/api/v1/device-access") return {
      response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
      managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: published,
    };
    calls++;
    if (prohibited) throw new Error("revoked");
    const target = path.includes("kind=image") ? image : video;
    return { device: f.device, credential: { ...target, api_key: "company-fixture-" + calls,
      workspace_id: target === video ? "ws-company" : "" } };
  } } });
  const signal = new AbortController().signal;
  const picture = () => cloud.mediaCredentials("image", image.provider, image.model, signal);
  const movie = (binding?: string | null) => cloud.mediaCredentials("video", video.provider, video.model, signal, binding);
  f.config.saveLocalModelCredential({ provider: "volcengine", api_key: "personal-ark" });
  f.config.saveLocalModelCredential({ provider: "bailian", api_key: "personal-video", workspace_id: "ws-personal" });
  const personalTask = await movie();
  expect(personalTask).toMatchObject({ apiKey: "personal-video", workspaceId: "ws-personal" });
  await cloud.start();
  try {
    expect(calls).toBe(0);
    expect(f.config.companyMedia()).toEqual(["image", "video"]);
    await expect(cloud.mediaCredentials("image", "openai", "gpt-image-2.6-flare", signal)).rejects.toThrow("模型与额度");
    expect(await picture()).toEqual({ apiKey: "company-fixture-1", source: "cloud" });
    const submitted = await movie();
    expect(submitted).toMatchObject({ apiKey: "company-fixture-2", workspaceId: "ws-company" });
    // Existing tasks keep their original payer. Unbound legacy tasks cannot guess a company workspace.
    expect((await movie("binding" in personalTask ? personalTask.binding : "")).apiKey).toBe("personal-video");
    await expect(movie(null)).rejects.toThrow("原始凭据来源");
    prohibited = true;
    await expect(picture()).rejects.toThrow("revoked");
    await expect(movie()).rejects.toThrow("revoked");
    expect(calls).toBe(4);
    prohibited = false;
    published = [image];
    await cloud.check();
    expect(cloud.state().native_access?.paused_media).toEqual(["video"]);
    await expect(movie()).rejects.toThrow("已暂停");
    cloud.confirmPersonalMedia("video");
    expect((await movie()).apiKey).toBe("personal-video");
    const binding = "binding" in submitted ? submitted.binding : "";
    await expect(movie(binding)).rejects.toThrow("未授权");
    f.config.deleteLocalModelCredential("bailian");
    await expect(movie()).rejects.toThrow("百炼");
    published = [image, video];
    await cloud.check();
    expect((await movie(binding)).apiKey).toBe("company-fixture-5");
    expect((await movie()).apiKey).toBe("company-fixture-6");
    expect(JSON.stringify([cloud.state(), f.config.state(), logs, f.config.environment()])).not.toContain("company-fixture-");
    for (const file of readdirSync(join(f.root, "config"), { withFileTypes: true })) {
      if (file.isFile()) expect(readFileSync(join(f.root, "config", file.name)).toString()).not.toContain("company-fixture-");
    }
  } finally { await cloud.stop(); }
  f.restart();
  expect(f.config.companyMedia()).toEqual(["image", "video"]);
});

test("company images override old personal choices per provider and check the exact published model", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "openai", api_key: "personal-oa" });
  const path = join(f.root, "config", "settings.json");
  const settings = JSON.parse(readFileSync(path, "utf8"));
  settings.llm.media_sources = { image: "local", openai_image: "local" };
  writeFileSync(path, JSON.stringify(settings));
  f.restart();
  const seed = { kind: "image", provider: "volcengine", model: "doubao-seedream-5-5-261028" };
  const flare = { kind: "image", provider: "openai", model: "gpt-image-2.6-flare" };
  const sun = { ...flare, model: "gpt-image-2.6-sunburst" };
  let published = [seed, flare, sun, flare];
  let substitute: typeof seed | undefined;
  const requests: string[] = [];
  const cloud = f.make({ accessClient: { request: async (_, route) => {
    if (route === "/api/v1/device-access") return {
      response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
      managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: published,
    };
    const url = new URL(route, "https://fixture.test");
    expect(url.pathname).toBe("/api/v1/device-access/media-credential");
    const params = Object.fromEntries(url.searchParams);
    const target = published.find(t => t.model === params.model);
    expect(params).toEqual(target);
    requests.push(params.model!);
    return { device: f.device, credential: { ...(substitute ?? target), api_key: "company-test-" + params.provider } };
  } } });
  const call = (t: typeof seed) => cloud.mediaCredentials("image", t.provider, t.model, new AbortController().signal);
  try {
    await cloud.start();
    expect(cloud.state().native_access?.media).toEqual(["image", "openai_image"]);
    expect(f.config.companyMedia()).toEqual(["image", "openai_image"]);
    expect(requests).toEqual([]);
    expect((await call(seed)).apiKey).toBe("company-test-volcengine");
    expect((await call(flare)).apiKey).toBe("company-test-openai");
    expect((await call(sun)).apiKey).toBe("company-test-openai");
    await expect(call({ ...seed, model: flare.model })).rejects.toThrow("Unsupported");
    await expect(call({ ...flare, model: "other" })).rejects.toThrow("Unsupported");
    expect(requests).toEqual([seed.model, flare.model, sun.model]);
    substitute = seed;
    await expect(call(flare)).rejects.toThrow("Invalid company media");
    substitute = sun;
    await expect(call(flare)).rejects.toThrow("Invalid company media");
    substitute = undefined;
    published = [seed, flare];
    await cloud.check();
    await expect(call(sun)).rejects.toThrow("未授权");
    published = [seed];
    await cloud.check();
    await expect(call(flare)).rejects.toThrow("已暂停");
    expect(requests).toHaveLength(5);
    cloud.confirmPersonalMedia("openai_image");
    expect((await call(sun)).apiKey).toBe("personal-oa");
    expect((await call(seed)).apiKey).toBe("company-test-volcengine");
    published = [seed, flare, sun];
    await cloud.check();
    // Confirming a stale dialog after recovery must not override company billing.
    cloud.confirmPersonalMedia("openai_image");
    expect((await call(flare)).apiKey).toBe("company-test-openai");
    expect(requests).toHaveLength(7);
    published = [seed];
    await cloud.check();
    f.config.deleteLocalModelCredential("openai");
    expect(() => cloud.confirmPersonalMedia("openai_image")).toThrow("个人密钥");
    await expect(call(flare)).rejects.toThrow("已暂停");
    expect(JSON.stringify([cloud.state(), f.config.state(), logs, f.config.environment()])).not.toContain("company-test-");
    for (const file of readdirSync(join(f.root, "config"), { withFileTypes: true })) {
      if (file.isFile()) expect(readFileSync(join(f.root, "config", file.name)).toString()).not.toContain("company-test-");
    }
  } finally { await cloud.stop(); }
  f.restart();
  expect(f.config.companyMedia()).toEqual(["image", "openai_image"]);
});

test("switching accounts cannot bill personal media before the old gateway stops", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "volcengine", api_key: "private-ark" });
  f.config.saveLocalModelCredential({ provider: "bailian", api_key: "private-video", workspace_id: "ws-private" });
  const reset = Promise.withResolvers<void>();
  const device = { kind: "account_user", id: "employee", display_name: "Employee", wireguard_ip: "" };
  const image = { kind: "image", provider: "volcengine", model: "doubao-seedream-5-5-261028" };
  let signedIn = false, issued = 0;
  const cloud = f.make({
    onPermissionChanged: () => reset.promise,
    account: { serverOrigin: "https://account.test", sessionMode: () => signedIn ? "account" : "device",
      activeToken: () => signedIn ? "a".repeat(43) : null, isExpired: () => false, markSessionExpired() {} },
    accountFetch: async url => {
      const path = new URL(url).pathname;
      if (path === "/api/v1/device-context") return Response.json({
        response_schema: "lxe.device-context.v1", device, permission: {
          assignment_version: 1, profile: { id: "direct", revision: 1, labels: { "zh-CN": "员工", "en-US": "Employee" } },
          grants: { skill_types: ["default"], desktop_features: [], server_capabilities: ["image_generation"], erp_actions: [] },
        },
      });
      if (path === "/api/v1/device-access") return Response.json({
        response_schema: "lxe.device-access.v1", device, management_role: "member", management_version: 1,
        managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: [image],
      });
      expect(path).toBe("/api/v1/device-access/media-credential");
      issued++;
      return Response.json({ device, credential: { ...image, api_key: "company-ark" } });
    },
  });
  const signal = new AbortController().signal;
  const picture = () => cloud.mediaCredentials("image", image.provider, image.model, signal);
  const movie = () => cloud.mediaCredentials("video", "bailian", "happywan", signal);
  const previous = cloud.check();
  const waiting = picture();
  signedIn = true;
  const switching = cloud.handleAccountChanged();
  try {
    await expect(waiting).rejects.toThrow("身份已变更");
    expect(cloud.state().native_access?.media_syncing).toBe(true);
    await expect(picture()).rejects.toThrow("身份正在切换");
    await expect(movie()).rejects.toThrow("身份正在切换");
    expect(f.requests).toHaveLength(0);
    expect(issued).toBe(0);
    reset.resolve();
    await switching;
    expect((await picture()).apiKey).toBe("company-ark");
    expect(issued).toBe(1);
  } finally { reset.resolve(); await Promise.all([previous, switching]); await cloud.stop(); }
});

test("media waits for the initial company manifest but not unrelated exec credentials", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "volcengine", api_key: "private-ark" });
  const image = { kind: "image", provider: "volcengine", model: "doubao-seedream-5-5-261028" };
  const manifest = Promise.withResolvers<void>();
  const exec = Promise.withResolvers<void>();
  const cloud = f.make({ accessClient: { request: async (_, route) => {
    if (route === "/api/v1/device-access") {
      await manifest.promise;
      return { response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
        managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: [image],
        managed_exec_env_v1: ["LINKFOX_AGENT_API_KEY"] };
    }
    if (route.endsWith("/exec-environment")) {
      await exec.promise;
      return { device: f.device, environment: { LINKFOX_AGENT_API_KEY: "fixture" } };
    }
    return { device: f.device, credential: { ...image, api_key: "company-ark" } };
  } } });
  const start = cloud.start();
  try {
    const picture = cloud.mediaCredentials("image", image.provider, image.model, new AbortController().signal);
    const caller = new AbortController();
    const cancelled = cloud.mediaCredentials("image", image.provider, image.model, caller.signal).catch(e => e);
    const reason = new Error("cancel one caller");
    caller.abort(reason);
    expect(await Promise.race([cancelled, Bun.sleep(500).then(() => "blocked")])).toBe(reason);
    manifest.resolve();
    expect((await picture).apiKey).toBe("company-ark");
    expect(cloud.state().native_access?.media_syncing).toBe(false);
  } finally { manifest.resolve(); exec.resolve(); await start; await cloud.stop(); }
});

test("company video polls wait for the new manifest while personal polls stay independent", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "bailian", api_key: "private-video", workspace_id: "ws-private" });
  const video = { kind: "video", provider: "bailian", model: "happywan" };
  const manifest = Promise.withResolvers<void>();
  let delay = false, workspace = "ws-team";
  const cloud = f.make({ accessClient: { request: async (_, route) => {
    if (route === "/api/v1/device-access") {
      if (delay) await manifest.promise;
      return { response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
        managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: [video] };
    }
    return { device: f.device, credential: { ...video, api_key: "company-video", workspace_id: workspace } };
  } } });
  const movie = (binding?: string) => cloud.mediaCredentials("video", video.provider, video.model, new AbortController().signal, binding);
  try {
    const local = await movie();
    await cloud.start();
    const company = await movie();
    if (!("binding" in local && "binding" in company)) throw new Error("missing video binding");
    delay = true;
    const check = cloud.check();
    const poll = movie(company.binding).catch((e: Error) => e);
    expect(await Promise.race([movie(local.binding), Bun.sleep(500).then(() => "blocked")])).toMatchObject({ apiKey: "private-video" });
    manifest.resolve();
    await check;
    expect(await poll).toMatchObject({ apiKey: "company-video", binding: company.binding });
    workspace = "ws-other";
    await expect(movie(company.binding)).rejects.toThrow("公司身份和百炼业务空间");
  } finally { manifest.resolve(); await cloud.stop(); }
});

test("media consent is blocked during a refresh and available right after clearing the model cache", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "volcengine", api_key: "private-ark" });
  f.config.rememberCompanyMedia(["image"]);
  const states: boolean[] = [];
  const cloud = f.make({ onStateChanged: state => states.push(!!state.native_access?.media_syncing) });
  const picture = () => cloud.mediaCredentials("image", "volcengine", "doubao-seedream-5-5-261028", new AbortController().signal);
  try {
    await cloud.start();
    const checking = cloud.check();
    expect(states.at(-1)).toBe(true);
    expect(cloud.state().native_access?.paused_media).toEqual([]);
    cloud.confirmPersonalMedia("image");
    expect(f.config.companyMedia()).toEqual(["image"]);
    await checking;
    expect(states.at(-1)).toBe(false);
    const requests = f.requests.length;
    const cleared = await cloud.clearModelCache();
    expect(cleared.native_access).toMatchObject({ media_syncing: false, paused_media: ["image"] });
    expect(f.config.managedLlmState().credentials).toHaveLength(0);
    await expect(picture()).rejects.toThrow("已暂停");
    cloud.confirmPersonalMedia("image");
    expect(await picture()).toEqual({ apiKey: "private-ark", source: "local" });
    expect(f.requests).toHaveLength(requests);
  } finally { await cloud.stop(); }
});

test("a stale account expiry cannot override the current device's media access", async () => {
  const f = fixture();
  const image = { kind: "image", provider: "volcengine", model: "doubao-seedream-5-5-261028" };
  const cloud = f.make({
    account: { serverOrigin: "https://account.test", sessionMode: () => "device", activeToken: () => null,
      isExpired: () => true, markSessionExpired() {} },
    accessClient: { request: async (_, path) => path === "/api/v1/device-access"
      ? { response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
          managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: [image] }
      : { device: f.device, credential: { ...image, api_key: "company-ark" } } },
  });
  try {
    expect((await cloud.start()).native_access?.media).toEqual(["image"]);
    expect((await cloud.mediaCredentials("image", image.provider, image.model, new AbortController().signal)).apiKey).toBe("company-ark");
  } finally { await cloud.stop(); }
});

test("offline restart never bills a personal key without confirmation, and each recovery resets consent", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "volcengine", api_key: "private-ark" });
  f.config.rememberCompanyMedia(["image"]);
  const image = { kind: "image", provider: "volcengine", model: "doubao-seedream-5-5-261028" };
  const create = () => f.make({ accessClient: { request: async (_, path) => {
    if (path === "/api/v1/device-access") return {
      response_schema: "lxe.device-access.v1", device: f.device, management_role: "member", management_version: 1,
      managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: [image],
    };
    return { device: f.device, credential: { ...image, api_key: "company-ark" } };
  } } });
  f.setOffline(true);
  f.restart();
  let cloud = create();
  const picture = () => cloud.mediaCredentials("image", image.provider, image.model, new AbortController().signal);
  try {
    await cloud.start();
    expect(cloud.state().native_access).toMatchObject({ status: "offline", paused_media: ["image"] });
    await expect(picture()).rejects.toThrow("已暂停");
    expect(cloud.confirmPersonalMedia("image").native_access?.paused_media).toEqual([]);
    expect((await picture()).apiKey).toBe("private-ark");
    await cloud.stop();
    f.restart();
    cloud = create();
    await cloud.start();
    expect((await picture()).apiKey).toBe("private-ark");
    f.setOffline(false);
    await cloud.check();
    expect((await picture()).apiKey).toBe("company-ark");
    f.setDenied(true);
    await cloud.check();
    await expect(picture()).rejects.toThrow("已暂停");
    expect(cloud.state().native_access).toMatchObject({ status: "denied", paused_media: ["image"] });
  } finally { await cloud.stop(); }
});

test("deleting a chat key cannot switch to the company payer on refresh or restart", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "deepseek", api_key: "personal" });
  const cloud = f.make();
  await cloud.start();
  try {
    f.config.deleteLocalModelCredential("deepseek");
    f.setRevision("b");
    await cloud.check();
    expect(f.config.state()).toMatchObject({ credential_source: "local", complete: false, managed_model_configured: true });
  } finally { await cloud.stop(); }
  f.restart();
  expect(f.config.state().credential_source).toBe("local");
});

test("media-only personal keys do not block automatic company chat on first use", async () => {
  const f = fixture();
  f.config.saveLocalModelCredential({ provider: "volcengine", api_key: "personal" });
  const cloud = f.make();
  await cloud.start();
  try { expect(f.config.state()).toMatchObject({ credential_source: "cloud", complete: true }); }
  finally { await cloud.stop(); }
});

test.each([
  { source: "image", grant: "image_generation", provider: "volcengine", model: "doubao-seedream-5-5-261028" },
  { source: "openai_image", grant: "openai_image_generation", provider: "openai", model: "gpt-image-2.6-flare" },
])("account media requests are authenticated and reject stale responses for $provider", async ({ source, grant, provider, model }) => {
  const f = fixture();
  const image = { kind: "image", provider, model };
  const device = { kind: "account_user", id: "employee-id", display_name: "Employee", wireguard_ip: "" };
  const origin = "https://account.test";
  let token = "a".repeat(43);
  let expired = false;
  let replyOwner = device;
  let requests = 0;
  const pause = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const cloud = f.make({
    account: { serverOrigin: origin, sessionMode: () => "account", activeToken: () => token,
      isExpired: () => expired, markSessionExpired() {} },
    accountFetch: async (url, init) => {
      const target = new URL(url);
      expect(target.origin).toBe(origin);
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer " + token);
      if (target.pathname === "/api/v1/device-context") return Response.json({
        response_schema: "lxe.device-context.v1", device, permission: {
          assignment_version: 1, profile: { id: "direct", revision: 1, labels: { "zh-CN": "员工", "en-US": "Employee" } },
          grants: { skill_types: ["default"], desktop_features: [], server_capabilities: [grant], erp_actions: [] },
        },
      });
      if (target.pathname === "/api/v1/device-access") return Response.json({
        response_schema: "lxe.device-access.v1", device, management_role: "member", management_version: 1,
        managed_llm_v2: { revision: 1, default_target: null, models: [] }, managed_media_v1: [image],
      });
      expect(target.pathname).toBe("/api/v1/device-access/media-credential");
      expect(Object.fromEntries(target.searchParams)).toEqual(image);
      if (++requests === 3) { started.resolve(); await pause.promise; }
      return Response.json({ device: replyOwner, credential: { ...image, api_key: "simulated-media" } });
    },
  });
  const picture = () => cloud.mediaCredentials("image", image.provider, image.model, new AbortController().signal);
  try {
    await cloud.start();
    expect(cloud.state().native_access?.media).toEqual([source]);
    // Expiry can be observed before the account change listener clears native caches.
    expired = true;
    expect(cloud.state()).toMatchObject({ account_expired: true, native_access: { status: "denied", media: [] } });
    expect(cloud.state().native_access?.paused_media).toEqual([source]);
    await expect(picture()).rejects.toThrow("已暂停");
    expect(requests).toBe(0);
    expired = false;
    expect((await picture()).apiKey).toBe("simulated-media");
    replyOwner = { ...device, id: "different" };
    await expect(picture()).rejects.toThrow("identity changed");
    replyOwner = device;
    const pending = picture();
    await started.promise;
    token = "b".repeat(43);
    pause.resolve();
    await expect(pending).rejects.toThrow("来源已变更");
    expect(f.requests).toEqual([]);
  } finally { pause.resolve(); await cloud.stop(); }
});
