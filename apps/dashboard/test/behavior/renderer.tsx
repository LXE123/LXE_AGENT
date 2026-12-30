import { answer, detail as sessionDetail, meta, user } from "../features/sessions/conversation-fixture";
import { showcaseMessages } from "./conversation-showcase-fixture";
import { dashboardQueryKeys } from "../../src/api/query-keys";
import { ConversationContentFixture } from "./conversation-content-fixture";
import { RendererFailureView } from "../../src/root-error-boundary";
import { SessionWorkspaceFixture, sessionFixture } from "./session-workspace-fixture";
import { AppActionsFixture, actionFixture } from "./app-actions-fixture";
import { MarkdownFixture, type MarkdownSurface } from "./markdown-fixture";
import { createDashboardContractFixture } from "./dashboard-contract-fixture";
import { activityFixture } from "./activity-fixture";
import { installTimerClock } from "./timer-clock";
import { createWorkbenchDetailsFixture, createSkillTaskFixture } from "./workbench-details-fixture";
import { useApprovalsQuery, useSessionConversationQuery } from "../../src/api/queries";
import { applyDashboardInvalidation } from "../../src/api/query-client";
import type { DesktopConversationActivityPayload, PendingApproval, PendingUserQuestion, PermissionMode, SessionDetailPayload } from "@lxe/desktop-protocol";
import { FilePreviewLayout } from "../../src/features/file-preview/Sidebar";
import { UpdateControl } from "../../src/desktop/update-control";
import type { DesktopUpdateState, DesktopUpdateRelease } from "@lxe/desktop-protocol";
import { UserReferenceText } from "../../src/features/sessions/UserReferenceText";
/// <reference path="../../src/vite-env.d.ts" />
import React, { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DesktopDashboardInvalidation, DesktopHealth, DesktopInputAttachmentPayload, LxeDesktopBridge, SessionPayload, TeamUseRequest, WorkspaceSummaryPayload } from "@lxe/desktop-protocol";
import { ConversationComposer } from "../../src/features/sessions/view";
import type { ComposerQuoteAction } from "../../src/features/sessions/composer-quotes";
import { ConfirmDialog, Dialog } from "../../src/shared/ui/dialog";
import { MermaidBlock } from "../../src/shared/ui/markdown";
import { I18nContext, LANGUAGE_STORAGE_KEY, UI_TEXT } from "../../src/shared/i18n";
import { THEME_STORAGE_KEY } from "../../src/shared/appearance";
import { setupState } from "../desktop/settings-fixture-data";
import { composerModel, modelRow, modelOption } from "../features/models/source-fixtures";
import "../../src/styles.css";

// Only external boundaries are substituted. App, Query hooks, composer and
// dialog focus management are production code, running in Chromium.
const calls: { operation: string; input?: unknown }[] = [];
const contractMode = new URLSearchParams(location.search).has("contracts");
const activityMode = new URLSearchParams(location.search).has("stats");
const workbenchDetailsMode = new URLSearchParams(location.search).has("workbench-fixture");
const workbenchDetailsFixture = createWorkbenchDetailsFixture(calls);
const skillTaskFixture = createSkillTaskFixture(calls);
const contractFixture = createDashboardContractFixture(calls);
const updateRelease: DesktopUpdateRelease = {version:"0.2.0",build_id:"renderer-build",file_name:"fixture.exe",size:100,sha512:"fixture",notes:"Renderer update"};
let updateState: DesktopUpdateState = {phase:"unsupported"};
let releaseUpdateDownload: (()=>void) | undefined;
const forkFixture = new URLSearchParams(location.search).has("forkFixture");
const quoteHistoryFixture = new URLSearchParams(location.search).has("quoteHistory");
const fileLinksFixture = new URLSearchParams(location.search).has("fileLinks");
const chatImagesFixture = new URLSearchParams(location.search).has("chatImages");
const framePath = ".lxeagent/artifacts/images/首 帧.png";
async function portraitPng() {
  const canvas = new OffscreenCanvas(576, 1024);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#357f92";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}
const showcaseFixture = new URLSearchParams(location.search).has("showcase");
const workspaceMode = new URLSearchParams(location.search).has("workspaces");
let referenceMode = false;
let slowCandidates = false;
let candidateOverride: { path: string; kind: "file" | "directory" }[] | undefined;
const pendingCandidates: (() => void)[] = [];
const referenceSkills = ["office-xlsx", "office-docx", "商品主图-v1", "office-xlsx old", "Legacy_Skill"].map(name => ({ name, description: "Office fixture skill", type: "default", references: [], location: "/skills/" + name + "/SKILL.md" }));
let chosenFile = "";
let chosenDirectory: string | null = "/fixture/chosen";
let sendFailure = false;
let holdWorkspaceSend = false;
let releaseWorkspaceSend: (() => void) | undefined;
let creationFailure = false;
let holdCreation = false;
const pendingCreations: (() => void)[] = [];
let registrationFailure = false;
let renameFailure = false;
let pinFailure = false;
const busySessions = new Set<string>();
let holdWorkspaceResponses = false;
const pendingWorkspaceResponses: (() => void)[] = [];
let deleteFailure = false;
let holdDeletion = false;
let releaseDeletion: (() => void) | undefined;
const retiredWorkspaceIds = new Set<string>();
let holdSessionRename = false;
let releaseSessionRename: (() => void) | undefined;
let holdRegistration = false;
let releaseRegistration: (() => void) | undefined;
const teamSkillListeners = new Set<(request: TeamUseRequest) => void>();
let teamUseResult: [string, string | null] | undefined;
const dashboardListeners = new Set<(event: DesktopDashboardInvalidation) => void>();
function invalidateDashboard(domain: "sessions" | "models" = "sessions", sessionIds: string[] = []) {
  const event = { revision: Date.now(), domains: [domain], session_ids: sessionIds };
  for (const listener of dashboardListeners) listener(event);
}
function workspaceSession(id: string, directory: string, pinned = false): SessionPayload {
  return { session_id: id, permission_mode: "workspace-write", title: id, workspace_id: directory, workspace: { directory, worktree: directory },
    pinned_at: pinned ? 1 : 0, created_at: 1, last_active_at: 100, source: { platform: "desktop" },
    source_summary: { platform: "desktop", chat_type: "p2p" }, model: "fixture-model", reasoning_effort: "",
    model_config: {}, message_count: 0, tool_call_count: 0, input_tokens: 0, output_tokens: 0, api_call_count: 0 };
}
const workspaceSessions = [
  workspaceSession("Default chat", "/fixture/default"),
  ...Array.from({ length: 23 }, (_, i) => workspaceSession(`Shop chat ${i + 1}`, "/fixture/shop", i === 0)),
  workspaceSession("Archived project chat", "/fixture/archive"),
];
const workspaceRegistry: WorkspaceSummaryPayload[] = [...new Set(workspaceSessions.map(row => row.workspace.directory))]
  .map(directory => ({ workspace_id: directory, directory, display_name: null, created_at: 1, session_count: 0, last_active_at: 0 }));
if (workspaceMode && sessionStorage.getItem("workspaceFixture")) {
  const saved = JSON.parse(sessionStorage.getItem("workspaceFixture")!);
  for (const id of saved.retired ?? []) retiredWorkspaceIds.add(id);
  workspaceSessions.splice(0, workspaceSessions.length, ...saved.sessions);
  workspaceRegistry.splice(0, workspaceRegistry.length, ...saved.registry);
}
function persistWorkspaces() {
  sessionStorage.setItem("workspaceFixture", JSON.stringify({ sessions: workspaceSessions, registry: workspaceRegistry, retired: [...retiredWorkspaceIds] }));
}
function registerWorkspace(directory: string) {
  let row = workspaceRegistry.find(row => row.directory === directory);
  if (!row) {
    row = { workspace_id: retiredWorkspaceIds.has(directory) ? `${directory}:${crypto.randomUUID()}` : directory, directory, display_name: null, created_at: Date.now() / 1000, session_count: 0, last_active_at: 0 };
    workspaceRegistry.push(row);
  }
  persistWorkspaces();
  return row;
}
function workspaceRpc(call: { operation: string; input: Record<string, unknown> }): unknown {
  const input = call.input;
  switch (call.operation) {
    case "sessions.create": return (async () => {
      if (creationFailure) throw new Error("SQLITE_FULL: fixture session creation failed");
      if (holdCreation) await new Promise<void>(resolve => pendingCreations.push(resolve));
      const registration = workspaceRegistry.find(row => row.workspace_id === input.workspace_id);
      if (!registration) throw new Error("workspace not found");
      const directory = registration.directory;
      let session = workspaceSessions.find(row => row.blank && row.workspace_id === registration.workspace_id);
      if (!session) { session = { ...workspaceSession(`Blank ${crypto.randomUUID()}`, directory), workspace_id: registration.workspace_id, blank: true }; workspaceSessions.push(session); }
      persistWorkspaces();
      return { ...session };
    })();
    case "sessions.workspaces": return { items: workspaceRegistry.map(row => ({
      ...row, session_count: workspaceSessions.filter(session => !session.blank && session.workspace_id === row.workspace_id).length,
      last_active_at: workspaceSessions.some(session => !session.blank && session.workspace_id === row.workspace_id) ? 100 : 0,
    })) };
    case "workspaces.register": return (async () => {
      if (registrationFailure) throw new Error("SQLITE_FULL: fixture registry is full");
      if (holdRegistration) await new Promise<void>(resolve => { releaseRegistration = resolve; });
      return { ...registerWorkspace(String(input.directory)) };
    })();
    case "workspaces.rename": {
      if (renameFailure) throw new Error("SQLITE_READONLY: fixture rename denied");
      const row = workspaceRegistry.find(row => row.workspace_id === input.workspace_id)!;
      row.display_name = String(input.display_name).trim() || null;
      persistWorkspaces();
      return { ...row };
    }
    case "workspaces.delete": return (async () => {
      if (holdDeletion) await new Promise<void>(resolve => { releaseDeletion = resolve; });
      if (deleteFailure) throw new Error("SQLITE_READONLY: fixture workspace deletion denied");
      const index = workspaceRegistry.findIndex(row => row.workspace_id === input.workspace_id);
      if (index < 0) throw new Error("workspace not found");
      const [registration] = workspaceRegistry.splice(index, 1);
      retiredWorkspaceIds.add(registration!.workspace_id);
      for (const session of workspaceSessions) if (session.workspace_id === input.workspace_id) session.workspace_id = null;
      persistWorkspaces();
      return { deleted: true };
    })();
    case "sessions.list": {
      const rows = workspaceSessions.filter(row => !row.blank && (input.workspace_id === undefined || row.workspace_id === input.workspace_id)
        && (!input.query || row.title.toLowerCase().includes(String(input.query).toLowerCase())));
      const offset = Number(input.offset ?? 0), limit = Number(input.limit ?? 10);
      return { items: rows.slice(offset, offset + limit), total: rows.length, offset, limit };
    }
    case "sessions.fork": {
      const number = workspaceSessions.filter(s => s.source.fork).length + 1;
      const child = workspaceSession("Branch " + number, "/fixture/default");
      child.title = `Default chat(${number})`;
      child.source.fork = { session_id: input.session_id, turn_id: input.turn_id ?? "two", entry_id: "end" };
      workspaceSessions.push(child);
      return child;
    }
    case "sessions.detail": {
      const session = workspaceSessions.find(row => row.session_id === input.session_id);
      if (showcaseFixture && session?.session_id === "Default chat") {
        const page = showcaseMessages(session.workspace.directory);
        return { ...page, session: { ...session, title: "11 月退货数据汇总" }, has_forkable_turn: true };
      }
      if ((forkFixture || fileLinksFixture) && session) {
        const origin = session.source.fork as { turn_id: string } | undefined;
        const ids = origin?.turn_id === "one" ? ["one"] : ["one", "two"];
        const items = ids.flatMap((id,index) => {
          const fields = { turn_id:id, created_at:(index+1)*1000 };
          if (chatImagesFixture && session.session_id === "Default chat") return [answer(id + "image", id === "two"
            ? [
              "![视频首帧预览](./.lxeagent/artifacts/images/首%20帧.png)",
              "![示意图](./diagram.svg)",
              "![缺少图片](./missing.png) · ![工作区外](../outside.png) · [![链接图片](./.lxeagent/artifacts/images/首%20帧.png)](https://example.com/docs)",
              "[![文件链接图片](./.lxeagent/artifacts/images/首%20帧.png)](./reports/测试%20report.md) · [图片文件](./.lxeagent/artifacts/images/首%20帧.png)",
              `[![远程图片](${location.origin}/chat-image.svg)](https://example.com/docs)`,
            ].join("\n\n")
            : "视频首帧", { ...fields, display_group_id:id+"1" })];
          return [user(id+"user", "user "+id, {...fields, display_group_id:id+"0"}),
            answer(id+"assistant:0", fileLinksFixture ? `[网站](https://example.com/docs) [查看完整分析](./reports/测试%20report.md) [Missing](./missing.txt)\n\n| 文件 | 位置 |\n| --- | --- |\n| [源文件](${session.workspace.directory}/scripts/source.ts) | [起点](${session.workspace.directory}/scripts/source.ts:42) · [终点](${session.workspace.directory}/scripts/source.ts:50) |\n\n[远处](./scripts/source.ts:6500) [越界行](./scripts/source.ts:9999) [对照](file:///fixture/shared/reference.ts#L42-L50)` : "assistant "+id, {...fields, display_group_id:id+"1"})];
        });
        const sent = quoteHistoryFixture && sessionStorage.getItem("sent-quote-fixture." + session.session_id);
        if (sent) items.push(user("message", sent, { turn_id:"turn", display_group_id:"sent-user", created_at:3000 }));
        const groups = items.map(m => m.display_group_id);
        return { session, has_forkable_turn: true, items, turns: ids.map(id => meta(id,{forkable:true})), messages_page: { group_cursors: groups, total: groups.length,
          raw_message_total: groups.length, limit: 10, fetched_at: 1, oldest_cursor: groups[0], newest_cursor: groups.at(-1),
          previous_cursor: null, next_cursor: null, has_previous: false, has_next: false } };
      }
      return { session,
      items: [], turns: [], messages_page: { group_cursors: [], total: 0, raw_message_total: 0, limit: 10, fetched_at: 1,
        oldest_cursor: null, newest_cursor: null, previous_cursor: null, next_cursor: null, has_previous: false, has_next: false } };
    }
    case "sessions.activity": return { session_id: input.session_id,
      active: busySessions.has(String(input.session_id)) ? { turn_id: "active", message_id: "active-input", text: "Running task", state: "running", started_at: 1, user_persisted_at: 1, settled_at: 0 } : null,
      latest: null, queued: busySessions.has(String(input.session_id)) ? [{ turn_id: "queued", message_id: "queued-input", text: "Next task", state: "queued", started_at: 0, user_persisted_at: 0, settled_at: 0 }] : [] };
    case "sessions.execTasks": return { items: [] };
    case "sessions.status.list": return { items: (input.session_ids as string[]).map(session_id => ({
      session_id, version: 1, state: "idle", queue_count: 0, result: null, updated_at: 1,
    })) };
    case "sessions.send": return (async () => {
      if (sendFailure) throw new Error("EACCES: fixture directory denied");
      if (holdWorkspaceSend) await new Promise<void>(resolve => { releaseWorkspaceSend = resolve; });
      const row = workspaceSessions.find(row => row.session_id === input.session_id)!;
      if (!row) throw new Error("fixture session missing");
      if (quoteHistoryFixture) sessionStorage.setItem("sent-quote-fixture." + row.session_id, String(input.text));
      row.blank = false; row.title = String(input.text);
      persistWorkspaces();
      return { session_id: row.session_id, turn_id: "turn", message_id: "message", created: false, state: "queued" };
    })();
    case "sessions.stop": return { session_id: input.session_id, stopped: true };
    case "sessions.rename": return (async () => {
      if (holdSessionRename) await new Promise<void>(resolve => { releaseSessionRename = resolve; });
      if (renameFailure) throw new Error("SQLITE_READONLY: fixture rename denied");
      const row = workspaceSessions.find(row => row.session_id === input.session_id)!;
      row.title = String(input.title).trim(); row.title_version = (row.title_version ?? 0) + 1; row.title_source = "user";
      persistWorkspaces(); return { ...row };
    })();
    case "sessions.pin": {
      if (pinFailure) throw new Error("SQLITE_READONLY: fixture pin denied");
      const row = workspaceSessions.find(row => row.session_id === input.session_id)!;
      row.pinned_at = input.pinned ? 1 : 0; return row;
    }
    case "sessions.delete": {
      workspaceSessions.splice(workspaceSessions.findIndex(row => row.session_id === input.session_id), 1);
      persistWorkspaces();
      return { session_id: input.session_id, deleted: true };
    }
    default: return undefined;
  }
}
const sends: { text: string; attachments: DesktopInputAttachmentPayload[] }[] = [];
let stops = 0;
let releaseSend: (() => void) | undefined;
let root: Root | undefined;
let queryClient: QueryClient | undefined;
let serial = 0;
let notifyHealth: ((value: DesktopHealth) => void) | undefined;
let complete = true;
const health: DesktopHealth = {
  gateway: "starting", agent_cli: "starting", lxeskill: "ready", message: "Fixture runtime is starting",
  version: "fixture", resource_root: "/fixture", data_root: "/fixture", workspace_root: "/fixture",
  logging: { desktop: { local_file_enabled: false, file_path: "", disabled_reason: "disabled_by_config",
    last_error: "", console_level: "info", file_level: "info" } },
};
const currentModel = composerModel();
const unconfiguredModel = composerModel(false);
const disabledCloudModel = modelRow("deepseek", "cloud", "Company Flash", [modelOption("cloud-flash")], false);
let alternativeAvailable = false;
const subscribe = () => () => {};
const platformOverride = new URLSearchParams(location.search).get("platform");
const fixturePlatform = platformOverride === "win32" || platformOverride === "darwin"
  ? platformOverride
  : navigator.userAgent.includes("Windows") ? "win32" : "darwin";
const desktop = {
  selectWorkspace: async () => { calls.push({ operation: "chooseWorkspace" }); return chosenDirectory; },
  getWorkspaceApplications: async () => [{ id: "finder", name: "Finder", icon: null }],
  openWorkspace: async (directory: string) => { calls.push({ operation: "openWorkspace", input: directory }); },
  platform: fixturePlatform,
  detectZiniaoApps: async () => [],
  getSetupState: async () => complete ? setupState() : setupState({
    complete, local_provider: "deepseek",
    local_model_providers: setupState().local_model_providers.map(row => ({
      ...row, configured: row.provider === "volcengine" && params.has("media"),
    })),
  }),
  getAccount: async () => null,
  getAccountAvatar: async () => null,
  getHealth: async () => ({ ...health }),
  restartAgent: async () => { await contractFixture.controls.restartAgent(); return { ...health }; },
  getCloudState: contractFixture.desktop.getCloudState,
  getUpdateState: async () => updateState,
  checkForUpdate: async () => { calls.push({operation:"update.check"}); return updateState={phase:"available",release:updateRelease}; },
  downloadUpdate: async target => {
    calls.push({operation:"update.download",input:target});
    updateState={phase:"downloading",release:updateRelease};
    await new Promise<void>(resolve=>{releaseUpdateDownload=resolve;});
    return updateState={phase:"ready",release:updateRelease};
  },
  installUpdate: async target => { calls.push({operation:"update.install",input:target}); return updateState={phase:"ready",release:updateRelease}; },
  applyAppearance: async () => {},
  listInputAssets: async () => [],
  onStatusChanged: (listener: (value: DesktopHealth) => void) => {
    notifyHealth = listener;
    return () => { notifyHealth = undefined; };
  },
  onCloudStateChanged: contractFixture.desktop.onCloudStateChanged,
  onTeamSkillUse: listener => {
    teamSkillListeners.add(listener);
    return () => { teamSkillListeners.delete(listener); };
  },
  teamSkillUseResult: async (id, error) => { teamUseResult = [id, error ?? null]; },
  onDashboardInvalidated: listener => {
    dashboardListeners.add(listener);
    return () => { dashboardListeners.delete(listener); };
  },
  onConversationEvent: actionFixture.onActivity,
  onConversationStreamEvent: actionFixture.onStream,
  onExecUpdate: subscribe,
  onSessionStatus: subscribe,
  selectConversationFiles: async () => { calls.push({ operation: "selectFiles" }); return chosenFile ? [{ attachment_id: chosenFile, name: chosenFile, media_type: "text/plain", size_bytes: 1 }] : []; },
  stageDroppedConversationFiles: async (files: File[]) => {
    calls.push({ operation: "dropFiles", input: files.map(file => file.name) }); return [];
  },
  stagePastedConversationText: async (text, name) => {
    calls.push({ operation: "pasteText", input: { name, size: text.length } });
    return { attachment_id: crypto.randomUUID(), name, media_type: "text/plain", size_bytes: new Blob([text]).size };
  },
  stagePastedConversationFiles: async () => { calls.push({ operation: "pasteFiles" }); return []; },
  discardConversationFiles: async () => {},
  ...(contractMode ? contractFixture.desktop : {}),
  ...(workbenchDetailsMode ? workbenchDetailsFixture.desktop : {}),
} satisfies Partial<LxeDesktopBridge["desktop"]>;
const permissionModes = new Map<string, PermissionMode>();
let approvalRequests: PendingApproval[] = [];
let questionRequests: PendingUserQuestion[] = [];
let fixtureQuestion: PendingUserQuestion | undefined;
let failPermission = false, holdPermission = false;
let failDetail = false, holdDetail = false;
let releaseDetail: (() => void) | undefined;
let releasePermission: (() => void) | undefined;
let failApproval = false, holdApproval = false;
let releaseApproval: (() => void) | undefined;
let composerLanguage: "en" | "zh" = "en";
let feishuPairing: { appId: string; code: string; expires_at: string } | undefined;
let pairedFeishuApp: string | undefined;
let feishuFailed = false;
let feishuGroupEnabled = false;
const dashboard = {
  async call(call: { operation: string; input: Record<string, unknown> }) {
    calls.push(structuredClone(call));
    if (workbenchDetailsMode) {
      const result = skillTaskFixture.rpc(call);
      if (result !== undefined) return result;
    }
    if (call.operation === "automations.list") return { items: [], total: 0 };
    if (activityMode) {
      const result = activityFixture(call.operation, Number(call.input.days ?? 30), call.input.credential_source);
      if (result !== undefined) return result;
    }
    if (contractMode) {
      const result = contractFixture.rpc(call);
      if (result !== undefined) return result;
    }
    if (call.operation === "skills.user.list") return { items: [], total: 0 };
    if (call.operation === "skills.list") return { items: referenceMode ? referenceSkills : [], total: referenceMode ? referenceSkills.length : 0 };
    if (call.operation === "sessions.files.candidates" && referenceMode) {
      if (slowCandidates) await new Promise<void>(resolve => pendingCandidates.push(resolve));
      if (candidateOverride) return { items: candidateOverride };
      const query = String(call.input.query);
      const items = query.startsWith("报表/") ? [{ path: "报表/销售 统计.md", kind: "file" }] : [{ path: "报表", kind: "directory" }, { path: "销售.md", kind: "file" }, { path: "missing.txt", kind: "file" }].filter(f => !query || f.path.includes(query));
      return { items };
    }
    if (actionFixture.active) return actionFixture.rpc(call);
    if (call.operation === "sessions.permission.set") {
      const id = String(call.input.session_id), mode = call.input.permission_mode as PermissionMode;
      if (holdPermission) await new Promise<void>(resolve => { releasePermission = resolve; });
      if (failPermission) throw new Error("fixture permission save failed");
      permissionModes.set(id, mode);
      const session = workspaceSessions.find(row => row.session_id === id); if (session) session.permission_mode = mode;
      return { session_id: id, permission_mode: mode };
    }
    if (call.operation === "sessions.detail" && failDetail) throw new Error("AgentProcessError: agent-cli request timed out: dashboard_call");
    if (call.operation === "sessions.detail" && !workspaceMode) {
      const id = String(call.input.session_id);
      const session = { ...workspaceSession(id, "/fixture"), permission_mode: permissionModes.get(id) ?? "workspace-write" };
      if (holdDetail) {
        holdDetail = false;
        await new Promise<void>(resolve => { releaseDetail = resolve; });
      }
      return { ...workspaceRpc(call) as object, session, items: [], turns: [] };
    }
    if (call.operation === "sessions.approvals") return { items: structuredClone(approvalRequests) };
    if (call.operation === "sessions.approval.decide") {
      if (failApproval) throw new Error("ENOSPC: fixture approval audit failed");
      approvalRequests = approvalRequests.filter(request => request.request_id !== call.input.request_id);
      if (holdApproval) {
        void queryClient?.invalidateQueries({ queryKey: ["sessions", "approvals"] });
        await new Promise<void>(resolve => { releaseApproval = resolve; });
      }
      return { accepted: true, request_id: call.input.request_id };
    }
    if (call.operation === "sessions.stop" && !workspaceMode) { stops++; approvalRequests = []; return { stopped: true }; }
    if (workspaceMode || ["sessions.create", "sessions.detail", "sessions.activity", "sessions.execTasks", "sessions.status.list"].includes(call.operation)) {
      const result = workspaceRpc(call);
      if (result !== undefined) {
        if (holdWorkspaceResponses && ["sessions.create", "workspaces.rename", "sessions.workspaces"].includes(call.operation)) {
          const snapshot = structuredClone(await result);
          await new Promise<void>(resolve => pendingWorkspaceResponses.push(resolve));
          return snapshot;
        }
        // Match Electron IPC: later fixture mutations cannot change an earlier
        // response already held by the query cache.
        return structuredClone(await result);
      }
    }
    switch (call.operation) {
      case "sessions.workspaces": return { items: [registerWorkspace("/fixture")] };
      case "sessions.list": return { items: [], total: 0, offset: 0, limit: 10 };
      case "sessions.questions": return { items: structuredClone(questionRequests) };
      case "models.current": return complete ? currentModel : unconfiguredModel;
      case "models.list": return { items: complete ? [currentModel] : [unconfiguredModel,
        alternativeAvailable ? modelRow("kimi_coding", "local", "Kimi", [modelOption("k3")]) : disabledCloudModel] };
      case "channels.feishu.groups":
        if (call.input.app_id !== "cli_123456789abcdef0") throw new Error("Only team bots have groups");
        return { groups: [
          { chat_id: "oc_fixture", name: "Operations", joined: true, enabled: feishuGroupEnabled },
          { chat_id: "oc_left", name: "Archive", joined: false, enabled: true },
        ], error: "" };
      case "channels.feishu.groups.update":
        if (call.input.app_id !== "cli_123456789abcdef0" || call.input.chat_id !== "oc_fixture") throw new Error("Wrong group");
        feishuGroupEnabled = Boolean(call.input.enabled);
        return { ok: true };
      case "channels.feishu.owner":
      case "channels.feishu.reconnect":
      case "channels.feishu.owner.pair": {
        const appId = call.input.app_id;
        if (typeof appId !== "string" || !appId) throw new Error("Feishu action must target the selected app");
        if (call.operation === "channels.feishu.reconnect") feishuFailed = false;
        if (feishuFailed) return {
          available: false, connection_state: "failed", connection_error: "fixture connection rejected",
          paired: false, owner_open_id_masked: "", paired_at: "", pairing: null,
        };
        if (call.operation === "channels.feishu.owner.pair") {
          feishuPairing = { appId, code: "012345", expires_at: new Date(Date.now() + 600_000).toISOString() };
        }
        const paired = pairedFeishuApp === appId;
        return {
          available: true, paired, owner_open_id_masked: paired ? "ou_fi…ure" : "",
          paired_at: paired ? "2026-01-01T00:00:00.000Z" : "",
          pairing: feishuPairing?.appId === appId ? { code: feishuPairing.code, expires_at: feishuPairing.expires_at } : null,
        };
      }
      case "stats.skills.list": case "stats.models": case "stats.images":
      case "stats.summary": return activityFixture(call.operation, Number(call.input.days ?? 30), call.input.credential_source);
      default: throw new Error(`Unexpected fixture RPC: ${call.operation}`);
    }
  },
};
const files = {
  async call(call: { operation: string; input: any }) {
    if (["focus-preview", "release"].includes(call.operation)) return { ok: true, value: undefined };
    if (workbenchDetailsMode) {
      const result = skillTaskFixture.file(call);
      if (result !== undefined) return result;
    }
    if (!referenceMode && !fileLinksFixture) throw new Error(`Unexpected fixture file operation: ${call.operation}`);
    calls.push(structuredClone(call));
    const ref = call.input.ref;
    if (chatImagesFixture && call.operation === "read-workspace-image") {
      if (call.input.path === "diagram.svg") {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><rect width="800" height="500" fill="teal"/></svg>';
        return { ok: true, value: { bytes: new TextEncoder().encode(svg), extension: ".svg" } };
      }
      return call.input.path === framePath ? { ok: true, value: { bytes: await portraitPng(), extension: ".png" } }
        : { ok: false, error: { kind: "not_found", operation: call.operation, diagnostic: "ENOENT: " + call.input.path } };
    }
    if (ref?.path === "missing.txt") return { ok: false, error: { kind: "not_found", operation: call.operation, diagnostic: "ENOENT: fixture missing.txt" } };
    const metadata = { key: ref?.id ?? ref?.path, name: ref?.kind === "skill" ? "SKILL.md" : ref?.path, displayPath: "/fixture/" + (ref?.id ?? ref?.path), size: 20, version: "1", kind: "markdown", extension: ".md", source: "current_file" };
    const sourceFile = ref?.path === "scripts/source.ts" || ref?.path === "/fixture/shared/reference.ts";
    if (sourceFile) Object.assign(metadata, { kind: "text", extension: ".ts" });
    if (chatImagesFixture && (ref?.path === framePath || ref?.path === "../outside.png")) Object.assign(metadata, { kind: "image", extension: ".png" });
    if (call.operation === "stat") return { ok: true, value: metadata };
    if (call.operation === "applications") return { ok: true, value: [] };
    if (call.operation === "prepare") return { ok: true, value: { handle: sourceFile ? "fixture-source" : fileLinksFixture ? ref.session_id : "fixture-handle", metadata, missingFonts: [] } };
    throw new Error(`Unexpected fixture file operation: ${call.operation}`);
  },
  async read(handle: string) {
    if (!chatImagesFixture || handle !== "Default chat") throw new Error("Unexpected byte read: " + handle);
    return { ok: true, value: await portraitPng() };
  },
  async readText(handle: string, { offset = 1 } = {}) {
    if (handle === "fixture-source") {
      const count = Math.max(0, Math.min(150, 7001 - offset));
      const text = Array.from({ length: count }, (_, i) => `// source line ${offset + i}\n`).join("");
      return { ok: true, value: { text, page: 1, offset, lines: count, next: offset + count, eof: offset + count > 7000, version: "1" } };
    }
    return { ok: true, value: { text: fileLinksFixture ? `# Report from ${handle}\n` : "# Reference preview content\n", page: 1, offset: 1, lines: 1, next: 2, eof: true, version: "1" } };
  },
};
if ("catalogSessionFixture" in window || new URLSearchParams(location.search).has("teamCatalog")) {
  const catalogListeners = new Set<(state: unknown) => void>();
  Object.assign(desktop, {
    teamCatalogSession: "catalogSessionFixture" in window
      ? window.catalogSessionFixture
      : async () => ({ epoch: 1, mode: "account" }),
    notifyCatalog: (state: unknown) => catalogListeners.forEach(notify => notify(state)),
    onTeamCatalogSession: (notify: (state: unknown) => void) => {
      catalogListeners.add(notify);
      return () => { catalogListeners.delete(notify); };
    },
  });
}
window.lxe = { desktop, dashboard, files } as unknown as LxeDesktopBridge;

type ComposerOptions = {
  deletedKey?: boolean; runtimeReady?: boolean; modelSetup?: boolean; modelSaving?: boolean;
  thinkingSaving?: boolean; running?: boolean; stopping?: boolean; holdSend?: boolean;
  contextDisplay?: SessionDetailPayload["context_display"];
};
const quoteRef = React.createRef<ComposerQuoteAction>();
let composerOptions: ComposerOptions = {};
let conversationKey = "";
function composer() { return <ComposerFixture />; }
const missingSelection = { ...modelRow("deepseek", "local", "DeepSeek", [
  { ...modelOption("deepseek-flash"), display_name: "DeepSeek Flash" }, modelOption("deepseek-pro"),
], false), selection_version: 1 };
const sameModelInCloud = modelRow("deepseek", "cloud", "DeepSeek", [modelOption("deepseek-flash")]);
function ComposerFixture() {
  const [cloudSelected, setCloudSelected] = useState(false);
  const selected = composerOptions.deletedKey ? (cloudSelected ? sameModelInCloud : missingSelection) : currentModel;
  const catalog = composerOptions.deletedKey ? [missingSelection, sameModelInCloud] : [currentModel];
  const query = useApprovalsQuery(composerOptions.runtimeReady ?? true, conversationKey);
  const detail = useSessionConversationQuery(conversationKey, composerOptions.runtimeReady ?? true);
  return <ConversationComposer
    permissionMode={detail.permissionMode}
    approvals={query.data?.items.filter(request => request.session_id === conversationKey) ?? []}
    onApprovalChanged={() => { void query.refetch(); }} question={fixtureQuestion}
    contextDetail={composerOptions.contextDisplay ? { ...sessionDetail([], [], conversationKey), context_display: composerOptions.contextDisplay } : null}
    activity={composerOptions.running ? { session_id: "fixture", latest: null, queued: [],
      active: { turn_id: "running", message_id: "running-message", text: "running",
        state: composerOptions.stopping ? "stopping" : "running", started_at: 1, user_persisted_at: 1, settled_at: 0 } } : null}
    conversationKey={conversationKey} quoteRef={quoteRef} currentModel={selected} modelLoading={false}
    models={composerOptions.modelSetup ? [] : catalog}
    modelSetup={composerOptions.modelSetup ? { signedIn: false, mediaKeysOnly: false, openSettings() {} } : undefined}
    modelSaving={composerOptions.modelSaving ?? false} thinkingSaving={composerOptions.thinkingSaving ?? false}
    runtimeReady={composerOptions.runtimeReady ?? true} runtimeUnavailableMessage="Fixture runtime unavailable"
    onModelChange={(_, __, source) => setCloudSelected(source === "cloud")} onThinkingLevelChange={() => {}}
    onSend={async (text, attachments) => {
      sends.push({ text, attachments });
      if (composerOptions.holdSend) await new Promise<void>(resolve => { releaseSend = resolve; });
    }} onStop={async () => { stops++; }} />;
}
function renderComposer() {
  flushSync(() => root!.render(<I18nContext.Provider value={UI_TEXT[composerLanguage]}>
    <QueryClientProvider client={queryClient!}>{referenceMode ? <div style={{height:"min(650px, 100dvh)"}}><FilePreviewLayout sessionId={conversationKey}><div data-test-ui="composer reference fixture" style={{display:"flex",flexDirection:"column",justifyContent:"flex-end",height:"100%"}}><UserReferenceText text={'历史 @销售.md /office-xlsx /商品主图-v1 /unknown'} sessionId={conversationKey} />{composer()}</div></FilePreviewLayout></div> : composer()}</QueryClientProvider>
  </I18nContext.Provider>));
}
type DialogScenario = "fields" | "empty" | "footer" | "dismissible" | "busy" | "confirm";

function DialogFixture({ scenario }: { scenario: DialogScenario }) {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  const [pending, setPending] = useState(false);
  const close = () => setOpen(false);
  return <>
    <button id="opener" onClick={() => setOpen(true)}>Open dialog</button>
    {open && (scenario === "confirm" ? <ConfirmDialog title="Delete item" confirmLabel="Delete" cancelLabel="Cancel"
      pending={pending} onConfirm={() => setPending(true)} onCancel={close} /> :
      <Dialog title="Outer" onClose={close} closeButton={scenario === "busy"}
        dismissOnBackdrop={scenario === "dismissible" || scenario === "busy"} busy={scenario === "busy"}
        footer={scenario === "footer" ? <><button disabled>Disabled</button><button id="footer">Continue</button></> : undefined}>
        {scenario === "fields" && <>
          <input hidden />
          <fieldset disabled><input /></fieldset>
          <input id="first" />
          <button id="open-nested" onClick={() => setNested(true)}>Open nested</button>
          <button id="last">Last</button>
          <button hidden>Hidden last</button>
          {nested && <Dialog title="Inner" closeButton={false} onClose={() => setNested(false)}>
            <input tabIndex={-1} />
            <button id="inner" data-autofocus>Inner control</button>
          </Dialog>}
        </>}
      </Dialog>)}
    <button id="outside">Outside</button>
  </>;
}
function reset() {
  if (root) flushSync(() => root!.unmount());
  queryClient?.clear();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.getElementById("root")!);
  calls.length = 0; sends.length = 0; stops = 0; releaseSend = undefined;
}
function renderActions(subscribed = true, sessionId?: string) {
  flushSync(() => root!.render(<I18nContext.Provider value={UI_TEXT.en}><QueryClientProvider client={queryClient!}>
    <AppActionsFixture subscribed={subscribed} sessionId={sessionId} />
  </QueryClientProvider></I18nContext.Provider>));
}
const params = new URLSearchParams(location.search);
const fixture = {
  clock: installTimerClock(params.get("clock")),
  ui: contractFixture.controls,
  mountContent() { reset(); flushSync(() => root!.render(<I18nContext.Provider value={UI_TEXT.en}><ConversationContentFixture /></I18nContext.Provider>)); },
  mountFailure() { reset(); flushSync(() => root!.render(<RendererFailureView />)); },
  mountMarkdown(surface: MarkdownSurface, content: string) {
    reset();
    flushSync(() => root!.render(<I18nContext.Provider value={UI_TEXT.en}>
      <MarkdownFixture surface={surface} content={content} />
    </I18nContext.Provider>));
  },
  updateMarkdown(surface: MarkdownSurface, content: string, status?: string) {
    flushSync(() => root!.render(<I18nContext.Provider value={UI_TEXT.en}>
      <MarkdownFixture surface={surface} content={content} status={status} />
    </I18nContext.Provider>));
  },
  useTeamSkill(request: TeamUseRequest) {
    teamUseResult = undefined;
    for (const listener of teamSkillListeners) listener(request);
  },
  teamUseResult: () => teamUseResult,
  session: sessionFixture,
  mountSessionWorkspace() {
    reset(); history.replaceState({ section: "sessions" }, "");
    flushSync(() => root!.render(<I18nContext.Provider value={UI_TEXT.en}><QueryClientProvider client={queryClient!}><SessionWorkspaceFixture /></QueryClientProvider></I18nContext.Provider>));
  },
  releaseCreation(index: number) { pendingCreations.splice(index, 1)[0]?.(); },
  actions: actionFixture,
  mountActions() { reset(); actionFixture.reset(); renderActions(); },
  openModelSession(id: string) { renderActions(true, id); },
  reloadModelSession(id: string) { reset(); renderActions(true, id); },
  subscribeActions(value: boolean) { renderActions(value); },
  invalidateActions() { void queryClient?.invalidateQueries({ queryKey: ["models"] }); },
  seedEventCaches() { queryClient!.setQueryData(["sessions","list",""], {}); queryClient!.setQueryData(["sessions","detail","event-session","latest"], {}); },
  eventCachesInvalidated() { return [["sessions","list",""],["sessions","detail","event-session","latest"]].map(key => queryClient!.getQueryState(key)?.isInvalidated); },
  cachedActivity(id: string) { return queryClient?.getQueryData(["sessions", "activity", id]); },
  mountUpdates() { reset(); updateState={phase:"idle"}; flushSync(()=>root!.render(<I18nContext.Provider value={UI_TEXT.en}><UpdateControl manual /></I18nContext.Provider>)); },
  releaseUpdateDownload() { releaseUpdateDownload?.(); },
  updateError(operation: "download" | "install") { updateState={phase:"error",release:updateRelease,failedOperation:operation,message:"EACCES: fixture update failure"}; },
  mountPermissions() { reset(); composerOptions = { running: true }; conversationKey = "permissions-a"; permissionModes.clear(); approvalRequests = []; fixtureQuestion = undefined; failPermission = false; holdPermission = false; failApproval = false; holdApproval = false; composerLanguage = "en"; renderComposer(); },
  permissionRequests(requests: PendingApproval[]) { approvalRequests = requests; void queryClient?.invalidateQueries({ queryKey: ["sessions", "approvals"] }); },
  setWaitingRequests(questions: string[], approvals: string[]) {
    questionRequests = questions.map(session_id => ({ session_id, request_id: "q-" + session_id, turn_id: "turn",
      tool_call_id: "question", questions: [{ id: "range", question: "请选择需要汇总的日期范围" }] }));
    approvalRequests = approvals.map(session_id => ({ session_id, request_id: "a-" + session_id, turn_id: "turn",
      tool_call_id: "approval", tool: "write", target_mode: "workspace-write", justification: "保存汇总表",
      arguments: { file_path: "summary.csv" }, preview: { path: "summary.csv" } }));
  },
  approvalFailure(value: boolean) { failApproval = value; },
  holdApproval(value: boolean) { holdApproval = value; },
  releaseApproval() { holdApproval = false; releaseApproval?.(); },
  composerLanguage(value: "en" | "zh") { composerLanguage = value; renderComposer(); },
  permissionSession(id: string) { conversationKey = id; renderComposer(); },
  permissionFailure(value: boolean) { failPermission = value; },
  holdPermission(value: boolean) { holdPermission = value; },
  releasePermission() { holdPermission = false; releasePermission?.(); },
  failDetail(value: boolean) { failDetail = value; },
  holdNextDetail() { holdDetail = true; },
  releaseDetail() { releaseDetail?.(); releaseDetail = undefined; },
  remotePermission(mode: PermissionMode, id = conversationKey) {
    if (workspaceMode) {
      const session = workspaceSessions.find(row => row.session_id === id);
      if (!session) throw new Error("Missing fixture session");
      workspaceSessions[workspaceSessions.indexOf(session)] = { ...session, permission_mode: mode };
      return invalidateDashboard("sessions", [id]);
    }
    permissionModes.set(id, mode);
    return applyDashboardInvalidation(queryClient!, { revision: Date.now(), domains: ["sessions"], session_ids: [id] });
  },
  permissionQuestion(value: boolean) { fixtureQuestion = value ? { request_id: "question", session_id: conversationKey, turn_id: "turn", tool_call_id: "q", questions: [{ id: "q", question: "Choose a store", options: [{ label: "A" }, { label: "B" }] }] } : undefined; renderComposer(); },
  permissionApprovals() {
    approvalRequests = ["exec", "write"].map((tool, index): PendingApproval => ({ request_id: `permission-${index}`, session_id: conversationKey, turn_id: "turn", tool_call_id: `call-${index}`, tool: tool as "exec" | "write", target_mode: "danger-full-access", justification: "Save the requested report", arguments: tool === "exec" ? { command: "python report.py --all", cwd: "/outside" } : { file_path: "/outside/report.txt", content: "Complete proposed contents" }, preview: tool === "exec" ? { command: "python report.py --all", cwd: "/outside" } : { path: "/outside/report.txt", content: "Complete proposed contents" } }));
    void queryClient?.invalidateQueries({ queryKey: ["sessions", "approvals"] });
  },
  mountMermaid(charts: string[]) {
    reset();
    flushSync(() => root!.render(<main className="conversation-feed"><article className="message-card role-assistant">
      <div className="message-markdown" style={{ padding: 24 }}>
        {charts.map((chart, index) => <div id={`mermaid-fixture-${index}`} key={index}>
          <MermaidBlock chart={chart} />
        </div>)}
      </div>
    </article></main>));
  },
  assets: workbenchDetailsFixture.controls,
  skillTask: skillTaskFixture.controls,
  chooseFile(value: string) { chosenFile = value; },
  failCreation(value: boolean) { creationFailure = value; },
  holdCreation(value: boolean) { holdCreation = value; },
  releaseCreations() { holdCreation = false; pendingCreations.splice(0).forEach(resolve => resolve()); },
  failRegistration(value: boolean) { registrationFailure = value; },
  failRename(value: boolean) { renameFailure = value; },
  failPin(value: boolean) { pinFailure = value; },
  holdSessionRename(value: boolean) { holdSessionRename = value; },
  releaseSessionRename() { holdSessionRename = false; releaseSessionRename?.(); },
  holdRegistration(value: boolean) { holdRegistration = value; },
  releaseRegistration() { releaseRegistration?.(); },
  refreshWorkspaces() { invalidateDashboard(); void queryClient?.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.workspaces }); },
  chooseDirectory(directory: string | null) { chosenDirectory = directory; },
  failWorkspaceSend(value: boolean) { sendFailure = value; },
  holdWorkspaceSend(value: boolean) { holdWorkspaceSend = value; },
  releaseWorkspaceSend() { releaseWorkspaceSend?.(); },
  slowCandidates(value: boolean) { slowCandidates = value; },
  releaseCandidates() { slowCandidates = false; pendingCandidates.splice(0).forEach(resolve => resolve()); },
  referenceSession(session: string) { conversationKey = session; renderComposer(); },
  referenceCandidates(items: typeof candidateOverride) { candidateOverride = items; },
  mountReferences() { referenceMode = true; candidateOverride = undefined; reset(); composerOptions = {}; conversationKey = `references-${++serial}`; renderComposer(); },
  mountDialog(scenario: DialogScenario = "fields") { reset(); flushSync(() => root!.render(<DialogFixture scenario={scenario} />)); },
  mountComposer(options: ComposerOptions = {}) {
    reset(); composerOptions = options; conversationKey = `behavior-${++serial}`; renderComposer();
  },
  updateComposer(options: ComposerOptions) { Object.assign(composerOptions, options); renderComposer(); },
  quote(text: string) { quoteRef.current?.(text); },
  releaseSend() { releaseSend?.(); },
  busySession(id: string) {
    busySessions.add(id);
    actionFixture.activity(workspaceRpc({ operation: "sessions.activity", input: { session_id: id } }) as DesktopConversationActivityPayload);
  },
  holdWorkspaceResponses(value: boolean) { holdWorkspaceResponses = value; },
  pendingWorkspaceResponses() { return pendingWorkspaceResponses.length; },
  releaseWorkspaceResponses() { holdWorkspaceResponses = false; pendingWorkspaceResponses.splice(0).forEach(resolve => resolve()); },
  failWorkspaceDelete(value: boolean) { deleteFailure = value; },
  holdWorkspaceDelete(value: boolean) { holdDeletion = value; },
  releaseWorkspaceDelete() { releaseDeletion?.(); releaseDeletion = undefined; },
  registerWorkspace(directory: string) {
    const workspace = registerWorkspace(directory);
    queryClient?.setQueryData(dashboardQueryKeys.sessions.workspaces, { items: [...workspaceRegistry] });
    return workspace.workspace_id;
  },
  state() { return { calls, sends, stops, workspaces: workspaceRegistry, sessions: workspaceSessions, active: document.activeElement?.id,
    dialogs: [...document.querySelectorAll("dialog:modal")].map(el => el.querySelector("h2")?.textContent) }; },
  enableModel(target: "alternative" | "current") {
    if (target === "current") complete = true;
    else alternativeAvailable = true;
    invalidateDashboard("models");
  },
  failFeishuConnection() { feishuFailed = true; },
  completeFeishuPairing() {
    if (!feishuPairing) throw new Error("No Feishu pairing code issued");
    pairedFeishuApp = feishuPairing.appId;
    feishuPairing = undefined;
  },
  setHealth(patch: Partial<DesktopHealth>) {
    if (workspaceMode && patch.workspace_root) registerWorkspace(patch.workspace_root);
    Object.assign(health, patch); notifyHealth?.({ ...health }); invalidateDashboard();
  },
  drop(event = "drop") {
    const data = new DataTransfer(); data.items.add(new File(["fixture"], "fixture.txt", { type: "text/plain" }));
    window.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: data }));
  },
  composeEnter() {
    const input = document.querySelector(".reference-editor")!;
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "中" }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, isComposing: true }));
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "中" }));
  },
};
Object.assign(window, { behavior: fixture });
if (!new URLSearchParams(location.search).has("keepPreferences") && (!workspaceMode || !sessionStorage.getItem("workspaceFixtureInitialized"))) localStorage.clear();
if (workspaceMode) sessionStorage.setItem("workspaceFixtureInitialized", "true");
localStorage.setItem(LANGUAGE_STORAGE_KEY, new URLSearchParams(location.search).get("language") || "en");
if (params.has("theme")) localStorage.setItem(THEME_STORAGE_KEY, params.get("theme")!);
if (params.has("app")) {
  if (workspaceMode) Object.assign(health, { gateway: params.get("runtime") === "offline" ? "starting" : "ready",
    agent_cli: params.get("runtime") === "offline" ? "starting" : "ready", workspace_root: "/fixture/default" });
  complete = params.get("complete") !== "false";
  if (!complete && params.has("noCloudModel")) {
    contractFixture.controls.cloud({
      native_access: { status: "connected", model_status: "unavailable", last_error: "", is_admin: false, verified_at: 1 },
    });
  } else if (!complete && !params.has("verified")) {
    contractFixture.controls.cloud({
      configured: false, connection: "not_configured", permission_status: "pending_verification",
      native_access: { status: "offline", model_status: "unavailable", last_error: "RemoteDisconnected",
        is_admin: false, verified_at: 0 },
    });
  }
  history.replaceState({ section: params.get("section") || "sessions" }, "");
  await import("../../src/main");
}
