import type { DesktopCloudState, LxeDesktopBridge, McpServerPayload, ModelPayload, ToolsetPayload } from "@lxe/desktop-protocol";
import { setupState, cloudState } from "../desktop/settings-fixture-data";
import { modelOption, modelRow } from "../features/models/source-fixtures";

type Call = { operation: string; input?: unknown };
export function createDashboardContractFixture(calls: Call[]) {
  let setup = setupState();
  let cloud = cloudState();
  const cloudListeners = new Set<(value: DesktopCloudState) => void>();
  const failures = new Set<string>();
  const holds = new Set<string>();
  const pending = new Map<string, () => void>();
  const record = async (operation: string, input?: unknown) => { calls.push({ operation, input }); await gate(operation); };
  async function gate(operation: string) {
    if (holds.has(operation)) await new Promise<void>(resolve => pending.set(operation, resolve));
    if (failures.has(operation)) throw new Error(`EACCES: fixture ${operation} denied`);
  }
  const models: ModelPayload[] = [
    modelRow("deepseek", "local", "DeepSeek", [modelOption("fixture-model"),
      ...Array.from({length: 14}, (_, i) => modelOption(`catalog-model-${i}`)), modelOption("next-model")]),
    modelRow("kimi_coding", "local", "Kimi Coding", [{ ...modelOption("k3"), display_name: "Kimi K3" }]),
    modelRow("openrouter", "cloud", "OpenRouter", [modelOption("unavailable-model")], false),
  ];
  let current = models[0]!;
  const sessionModels = new Map<string, ModelPayload>();
  const selectedModel = (sessionId: unknown): ModelPayload => sessionId
    ? sessionModels.get(String(sessionId)) ?? { ...current, session_id: String(sessionId), selection_version: 0 } : current;
  function saveModel(input: Record<string, unknown>, next: ModelPayload): ModelPayload {
    if (!input.session_id) { current = next; return structuredClone(current); }
    const before = selectedModel(input.session_id);
    if (input.selection_version !== before.selection_version) throw new Error("stale model selection");
    const saved = { ...next, session_id: String(input.session_id), selection_version: (before.selection_version ?? 0) + 1 };
    sessionModels.set(saved.session_id, saved);
    const { session_id: _sessionId, selection_version: _version, ...defaultModel } = saved;
    current = defaultModel;
    return structuredClone(saved);
  }
  const server: McpServerPayload = { name: "fixture-server", enabled: true, transport: "stdio", server_title: "Fixture server", connector_id: "fixture", connector_name: "Fixture connector",
    connector_description: "Local fixture", exposure: "full" };
  const dormantServer: McpServerPayload = { ...server, name: "empty-server", server_title: "Empty server",
    enabled: false };
  const added: McpServerPayload[] = [];
  const toolsets: ToolsetPayload[] = [{ name: "mcp:fixture-server", label: "Fixture server", enabled: true, tools: [{
    name: "fixture_lookup", raw_name: "lookup", description: "Look up fixture data", parameters: {}, requires_resource: null,
    source: "mcp", exposure: "full", connector_name: "Fixture connector",
  }] }, { name: "mcp:empty-server", label: "Empty server", enabled: false, tools: [] }];
  const controls = {
    fail(operation: string, value: boolean) { if (value) failures.add(operation); else failures.delete(operation); },
    hold(operation: string) { holds.add(operation); },
    release(operation: string) { holds.delete(operation); pending.get(operation)?.(); pending.delete(operation); },
    cloud(patch: Partial<DesktopCloudState>) { cloud = { ...cloud, ...patch }; cloudListeners.forEach(listener => listener(structuredClone(cloud))); },
    async restartAgent() {
      await record("restartAgent");
    },
    clearCalls() { calls.length = 0; },
  };
  const desktop = {
    getSetupState: async () => structuredClone(setup),
    getCloudState: async () => structuredClone(cloud),
    onCloudStateChanged: (listener: (state: DesktopCloudState) => void) => { cloudListeners.add(listener); return () => { cloudListeners.delete(listener); }; },
    openCloudDestination: async destination => { await record("openCloudDestination", destination); },
    clearCloudModelCache: async () => { await record("clearCloudModelCache"); return structuredClone(cloud); },
    getUsageBalance: async () => ({ status: "unconfigured", balances: [], source: "local", updated_at: null, error: null }),
    deleteLocalModelCredential: async provider => {
      await record("deleteLocalModelCredential", provider);
      setup = { ...setup, local_model_providers: setup.local_model_providers.map(row =>
        row.provider === provider ? { ...row, configured: false } : row) };
      return structuredClone(setup);
    },
    saveLocalModelCredential: async input => { await record("saveLocalModelCredential", input); setup = { ...setup,
      local_model_providers: setup.local_model_providers.map(row => row.provider === input.provider ? { ...row, configured: true } : row) }; return structuredClone(setup); },
  } satisfies Partial<LxeDesktopBridge["desktop"]>;
  const skills = [
    { name: "imagegen", name_zh: "图片生成与编辑", description: "Fixture skill", type: "default", source: "repository", references: [], location: "/skills/imagegen/SKILL.md" },
    { name: "shared-demo", description: "Shared skill", type: "default", source: "shared", references: [], location: "/shared/shared-demo/SKILL.md" },
    { name: "fixture-skill old", description: "Local skill", type: "default", source: "shared", references: [], location: "/shared/legacy/SKILL.md" },
  ];
  const userSkills = ["user-demo", "disabled-demo"].map(name => ({
    id: name, name, version: "1", description: "User skill", type: "default", source: "user", references: [],
    location: `/user/${name}/SKILL.md`, enabled: name === "user-demo", available: name === "user-demo",
    unavailable_reason: name === "user-demo" ? "" : "disabled",
  }));
  const availableSkills = () => [...skills, ...userSkills.filter(skill => skill.available)];
  function rpc(call: { operation: string; input: Record<string, unknown> }): unknown {
    switch (call.operation) {
      case "models.current": return structuredClone(selectedModel(call.input.session_id));
      case "models.list": return { items: structuredClone(models) };
      case "models.update": return (async () => { await gate(call.operation); const row = models.find(m => m.provider === call.input.provider)!;
        return saveModel(call.input, { ...row, ...row.model_options.find(m => m.model === call.input.model)!, model: String(call.input.model) }); })();
      case "models.thinking.update": return (async () => { await gate(call.operation);
        return saveModel(call.input, { ...selectedModel(call.input.session_id), thinking_state: { enabled: call.input.level !== "off", editable: true, level: String(call.input.level) } }); })();
      case "toolsets.list": return { items: structuredClone(toolsets.map(group => group.name === "mcp:fixture-server"
        ? { ...group, enabled: server.enabled, tools: server.enabled ? group.tools : [] } : group)) };
      case "mcp.servers.list": return (async () => { await gate(call.operation); return {
        items: structuredClone([server, dormantServer, ...added]), total: 2 + added.length,
      }; })();
      case "mcp.servers.add": return (async () => {
        await gate(call.operation);
        const name = String(call.input.name);
        added.push({ ...dormantServer, name, server_title: name, enabled: true, transport: String(call.input.transport) });
        return { name };
      })();
      case "mcp.servers.update": return (async () => {
        await gate(call.operation);
        server.enabled = Boolean(call.input.enabled);
        return structuredClone(server);
      })();
      case "skills.list": {
        const items = availableSkills();
        return { items, total: items.length };
      }
      case "skills.content": return { ...availableSkills().find(skill => skill.name === call.input.name), content: "Original local instructions" };
      case "skills.user.list": return { items: userSkills, total: userSkills.length };
      case "skills.user.content": return { ...userSkills.find(skill => skill.id === call.input.id), content: "User instructions",
        files: [{ path: "SKILL.md", size: 17 }], file: "SKILL.md", binary: false, truncated: false };
      case "skills.user.delete": {
        const index = userSkills.findIndex(skill => skill.id === call.input.id);
        if (index < 0 || call.input.permanent !== true) throw new Error("Invalid deletion");
        userSkills.splice(index, 1);
        return { id: call.input.id, deleted: true };
      }
      case "commands.list": return { items: [] };
      case "sessions.file.open": return (async () => { await gate(call.operation); return { opened: true }; })();
      case "sessions.file.reveal": return (async () => { await gate(call.operation); return { revealed: true }; })();
      case "sessions.attachment.open": return (async () => { await gate(call.operation); return { opened: true }; })();
      default: return undefined;
    }
  }
  return { desktop, rpc, controls };
}
