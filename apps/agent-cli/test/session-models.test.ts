import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repositoryRoot } from "@lxe/core";
import { AtomicRuntimeProviderManager, SqliteRuntimeStore, ToolRegistry } from "@lxe/runtime";
import { DashboardService } from "../src/dashboard-service";

const roots: string[] = [], stores: SqliteRuntimeStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) await store.stop();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
async function setup(withProvider = false) {
  const root = mkdtempSync(join(tmpdir(), "lxe-model-rpc-")); roots.push(root);
  mkdirSync(join(root, "config"));
  writeFileSync(join(root, "config", "auth.json"), JSON.stringify({ deepseek: { type: "api_key", key: "fixture" } }));
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3")); stores.push(store); await store.start();
  for (const id of ["a", "b", "blank"]) await store.ensureSession({ session_id: id, source: {}, workspace: { directory: root, worktree: root } });
  const environment: Record<string, string> = { AGENT_LLM_PROVIDER: "deepseek", AGENT_LLM_MODEL: "deepseek-v4-flash", AGENT_LLM_THINKING_EFFORT: "low",
    LXE_MANAGED_LLM_PROVIDER: "deepseek", LXE_MANAGED_LLM_MODEL: "deepseek-v4-flash", LXE_MANAGED_LLM_API_KEY: "fixture", LXE_MANAGED_LLM_CREDENTIAL_REVISION: "c".repeat(64) };
  const llmConfigRoot = join(repositoryRoot(import.meta.dir), "config", "llm");
  const providerManager = withProvider ? new AtomicRuntimeProviderManager(root, environment, () => { throw new Error("Unexpected provider request"); }, llmConfigRoot, join(root, "config", "auth.json")) : undefined;
  const service = new DashboardService({ stateRoot: root, llmConfigRoot, ...(providerManager ? { providerManager } : {}), skillsRoot: join(root, "skills"),
    userSkillsRoot: join(root, "user-skills"), sharedSkillsRoot: false, environment, store, tools: new ToolRegistry(), mcpConfig: { servers: [] } });
  return { store, service, environment, providerManager, root };
}

test("one OpenAI key lists both GPT-6.2 models and a new chat inherits the interactive selection", async () => {
  const { service, root } = await setup();
  writeFileSync(join(root, "config", "auth.json"), JSON.stringify({ openai: { type: "api_key", key: "fixture" } }));
  const { items } = await service.call({ operation: "models.list", input: {} });
  expect(items.find(item => item.provider === "openai" && item.credential_source === "local")).toMatchObject({
    selectable: true, model: "gpt-6.2-sol", model_options: expect.arrayContaining([
      expect.objectContaining({ model: "gpt-6.2-sol", display_name: "GPT-6.2 Sol" }),
      expect.objectContaining({ model: "gpt-6.2-astra", display_name: "GPT-6.2 Astra" }),
    ]),
  });
  await service.call({ operation: "models.update", input: {
    session_id: "a", provider: "openai", model: "gpt-6.2-astra", credential_source: "local",
  } });
  expect(await service.call({ operation: "models.current", input: { session_id: "blank" } }))
    .toMatchObject({ provider: "openai", model: "gpt-6.2-astra", thinking_state: { level: "medium" } });
});

test("one Google credential enables all three conversation models and preserves the session choice across restart", async () => {
  const { service, root, store } = await setup();
  const auth = join(root, "config", "auth.json");
  const google = async () => (await service.call({ operation: "models.list", input: {} })).items.find(item => item.provider === "google");
  expect(await google()).toMatchObject({ selectable: false });
  writeFileSync(auth, JSON.stringify({ google: { type: "api_key", key: "personal-fixture" } }));
  expect(await google()).toMatchObject({ selectable: true, credential_source: "local", model_options: [
    { model: "gemini-4-hydrogen", thinking_default: "high", capabilities: { context_window_tokens: 1_048_576, max_output_tokens: 65_536 } },
    { model: "gemini-4-argon", thinking_default: "medium", capabilities: { context_window_tokens: 1_048_576, max_output_tokens: 32_768 } },
    { model: "gemini-4-carbon", thinking_default: "medium", capabilities: { context_window_tokens: 1_048_576, max_output_tokens: 32_768 } },
  ] });
  const choose = (model: string) => service.call({ operation: "models.update", input: {
    session_id: "a", provider: "google", model, credential_source: "local",
  } });
  await choose("gemini-4-carbon");
  await choose("gemini-4-hydrogen");
  await service.call({ operation: "models.thinking.update", input: { session_id: "a", level: "xhigh" } });
  await store.stop(); await store.start();
  const current = () => service.call({ operation: "models.current", input: { session_id: "a" } });
  expect(await current()).toMatchObject({ model: "gemini-4-hydrogen", selectable: true, thinking_state: { level: "xhigh" } });
  writeFileSync(auth, "{}");
  expect(await google()).toMatchObject({ selectable: false });
  expect(await current()).toMatchObject({ model: "gemini-4-hydrogen", selectable: false });
});

test("deleting a personal key and switching one chat to cloud leaves the other chat on its original source", async () => {
  const { service, root, store } = await setup();
  const auth = join(root, "config", "auth.json");
  const current = (session_id: string) => service.call({ operation: "models.current", input: { session_id } });
  const choose = (session_id: string, credential_source: "local" | "cloud") => service.call({
    operation: "models.update", input: { session_id, provider: "deepseek", model: "deepseek-v4-flash", credential_source },
  });
  await choose("a", "local");
  await choose("b", "local");
  writeFileSync(auth, "{}");
  const missing = { credential_source: "local", selectable: false, disabled_code: "missing_api_key", selection_version: 1 };
  expect(await current("a")).toMatchObject(missing);
  await choose("a", "cloud");
  await store.stop(); await store.start();
  expect(await current("a")).toMatchObject({ credential_source: "cloud", selectable: true });
  expect(await current("b")).toMatchObject(missing);
  writeFileSync(auth, JSON.stringify({ deepseek: { type: "api_key", key: "fixture" } }));
  expect(await current("b")).toMatchObject({ credential_source: "local", selectable: true });
  expect(await current("a")).toMatchObject({ credential_source: "cloud", selectable: true });
});

test("automation model and effort initialization never changes defaults or the next default conversation", async () => {
  const { store, service, environment, providerManager } = await setup(true);
  const before = await service.call({ operation: "models.current", input: {} });
  const beforeEnvironment = { ...environment };
  const beforeProvider = providerManager!.acquire();
  await service.call({ operation: "models.thinking.update", input: { session_id: "a", level: "high", remember_default: false } });
  expect(await service.call({ operation: "models.current", input: { session_id: "a" } })).toMatchObject({ thinking_state: { level: "high" } });
  expect(await service.call({ operation: "models.current", input: {} })).toEqual(before);
  expect(await service.call({ operation: "models.current", input: { session_id: "blank" } })).toMatchObject({ model: "deepseek-flash", thinking_state: { level: "low" } });
  await service.call({ operation: "models.update", input: { session_id: "b", provider: "deepseek", model: "deepseek-v4-pro", credential_source: "local", remember_default: false } });
  await service.call({ operation: "models.thinking.update", input: { session_id: "b", level: "high", remember_default: false } });
  expect(await service.call({ operation: "models.current", input: {} })).toEqual(before);
  expect(environment).toEqual(beforeEnvironment);
  expect(providerManager!.acquire()).toBe(beforeProvider);
  await store.stop(); await store.start();
  expect(await service.call({ operation: "models.current", input: { session_id: "b" } })).toMatchObject({ model: "deepseek-v4-pro", thinking_state: { level: "high" } });
});

test("session model and effort changes survive restart without changing another conversation", async () => {
  const { store, service, environment } = await setup();
  const current = (session_id: string) => service.call({ operation: "models.current", input: { session_id } });
  await service.call({ operation: "models.update", input: { session_id: "b", provider: "deepseek", model: "deepseek-v4-flash", credential_source: "cloud", selection_version: 0 } });
  await service.call({ operation: "models.update", input: { session_id: "a", provider: "deepseek", model: "deepseek-v4-pro", credential_source: "local", selection_version: 0 } });
  expect(await service.call({ operation: "models.thinking.update", input: { session_id: "a", level: "high", selection_version: 1 } }))
    .toMatchObject({ session_id: "a", model: "deepseek-v4-pro", thinking_state: { level: "high" }, selection_version: 2, effective_from: "next_turn" });
  expect(await current("b")).toMatchObject({ model: "deepseek-v4-flash", credential_source: "cloud", thinking_state: { level: "low" }, selection_version: 1 });
  expect(await current("blank")).toMatchObject({ model: "deepseek-v4-pro", thinking_state: { level: "high" } });
  await store.stop(); await store.start();
  environment.AGENT_LLM_MODEL = "deepseek-v4-flash"; environment.AGENT_LLM_THINKING_EFFORT = "low";
  expect(await current("a")).toMatchObject({ model: "deepseek-v4-pro", thinking_state: { level: "high" }, selection_version: 2 });
  expect(await current("b")).toMatchObject({ credential_source: "cloud", model: "deepseek-v4-flash" });
  await expect(current("missing")).rejects.toThrow("session not found");
  await expect(service.call({ operation: "models.thinking.update", input: { session_id: "a", level: "low", selection_version: 1 } })).rejects.toThrow("expected version 1, current 2");
  await expect(service.call({ operation: "models.thinking.update", input: { session_id: "a", level: "invalid", selection_version: 2 } })).rejects.toThrow("thinking level must be one of");
  expect((await current("a")).selection_version).toBe(2);
});

test.each(["local", "cloud"] as const)("an unavailable persisted %s choice keeps its identity and effort", async (credential_source) => {
  const { store, service } = await setup();
  await store.setSessionModelSelection("a", { provider: "deepseek", model: "removed-model", credential_source, effort: "high", thinking_enabled: true });
  expect(await service.call({ operation: "models.current", input: { session_id: "a" } })).toMatchObject({
    model: "removed-model", credential_source, selectable: false, disabled_code: "unsupported_model", thinking_state: { level: "high" },
  });
});
