import { describe, expect, test } from "bun:test";
import { IPC_CHANNELS } from "../src/ipc-channels";
import { createDesktopBridge, type IpcRendererPort } from "../src/preload-bridge";

describe("preload bridge", () => {
  test("external link menus need a gesture for the exact session and path", async () => {
    const sent: string[] = [];
    const port: IpcRendererPort = {
      invoke: async <T>(channel: string) => { sent.push(channel); return null as T; },
      on() {}, removeListener() {},
    };
    const bridge = createDesktopBridge(port, "darwin", undefined, (session, path) => session === "a" && path === "../report.md");
    const show = bridge.desktop.showConversationLinkMenu!;
    const ref = { kind: "linked", session_id: "a", path: "../report.md" } as const;
    const menu = { kind: "file", ref, language: "zh", x: 1, y: 2 } as const;
    await show({ ...menu, ref: { ...ref, session_id: "b" } });
    await show({ ...menu, ref: { ...ref, path: "../other.md" } });
    expect(sent).toEqual([]);
    await show(menu);
    expect(sent).toEqual([IPC_CHANNELS.conversationLinkMenu]);
  });

  test("exposes only the typed Dashboard, desktop and file whitelist", async () => {
    const invocations: Array<{ channel: string; arguments: unknown[] }> = [];
    const listeners = new Map<string, (event: unknown, ...arguments_: unknown[]) => void>();
    const ipc: IpcRendererPort = {
      invoke: async <T>(channel: string, ...arguments_: unknown[]): Promise<T> => {
        invocations.push({ channel, arguments: arguments_ });
        return {} as T;
      },
      on: (channel, listener) => { listeners.set(channel, listener); },
      removeListener: (channel, listener) => {
        if (listeners.get(channel) === listener) listeners.delete(channel);
      },
    };
    const bridge = createDesktopBridge(ipc, "win32", {
      getPathForFile: (file) => `/private/drop/${file.name}`,
    });

    expect(Object.keys(bridge).sort()).toEqual(["dashboard", "desktop", "files", "tools"]);
    expect(Object.keys(bridge.dashboard)).toEqual(["call"]);
    expect(Object.keys(bridge.desktop).sort()).toEqual([
      "showTitlebarMenu", "showConversationLinkMenu", "getUpdateState", "checkForUpdate", "downloadUpdate", "installUpdate",
      "activateCloudEnrollment",
      "confirmCloudDevice", "refreshCloudContext", "clearCloudModelCache",
      "applyAppearance",
      "cancelSyntheticPerformerTask",
      "deleteLocalModelCredential",
      "discardConversationFiles",
      "getAccount", "signInAccount", "signOutAccount", "cancelAccountLogin",
      "getCloudState",
      "teamSkillsBrowser", "teamSkillsView", "teamSkillUseResult", "getAmazonV2Settings", "saveAmazonV2Settings",
      "getLogisticsSettings", "saveLogisticsProfile", "deleteLogisticsProfile",
      "getHealth",
      "getSetupState",
      "getUsageBalance",
      "getSyntheticPerformerTask",
      "listInputAssets",
      "onCloudStateChanged",
      "onConversationEvent",
      "onConversationStreamEvent",
      "onExecUpdate",
      "onDashboardInvalidated",
      "onTeamSkillUse",
      "onSessionStatus",
      "onStatusChanged",
      "onSyntheticPerformerTaskChanged",
      "openCloudDestination",
      "openLogsDirectory",
      "openWorkspace", "getWorkspaceApplications",
      "openSyntheticPerformerOutput",
      "platform",
      "prepareCloudDependencies",
      "previewDraftConversationFile",
      "restartAgent",
      "retryCloudConnection",
      "revealInputAssetSlot",
      "saveLocalModelCredential",
      "saveSetup",
      "selectCloudEnrollment",
      "selectConversationFiles",
      "selectMediaSource",
      "selectSyntheticPerformerOutput",
      "selectSyntheticPerformerSources",
      "selectWorkspace",
      "detectZiniaoApps",
      "selectZiniaoApp",
      "selectZiniaoWebDriverDirectory",
      "stageDroppedConversationFiles",
      "stagePastedConversationFiles",
      "stagePastedConversationText",
      "startSyntheticPerformerTask",
    ].sort());
    expect(bridge.desktop.platform).toBe("win32");
    await bridge.dashboard.call({ operation: "models.list", input: {} });
    await bridge.desktop.saveLocalModelCredential({ provider: "deepseek", api_key: "local-key" });
    await bridge.desktop.deleteLocalModelCredential("deepseek");
    await bridge.desktop.selectCloudEnrollment();
    await bridge.desktop.activateCloudEnrollment({ enrollment_id: "enroll-123", password: "password-value" });
    await bridge.desktop.selectMediaSource("video", "cloud");
    await bridge.desktop.prepareCloudDependencies();
    await bridge.desktop.getCloudState();
    await bridge.desktop.retryCloudConnection();
    await bridge.desktop.openCloudDestination("erp_dashboard");
    await bridge.desktop.detectZiniaoApps();
    await bridge.desktop.selectZiniaoApp();
    await bridge.desktop.selectZiniaoWebDriverDirectory();
    await bridge.desktop.openLogsDirectory();
    await bridge.desktop.applyAppearance("system");
    await bridge.desktop.getHealth();
    await bridge.desktop.selectSyntheticPerformerSources("files");
    await bridge.desktop.selectSyntheticPerformerOutput();
    await bridge.desktop.startSyntheticPerformerTask({
      action: "scan",
      selection_id: "selection-1",
      recursive: false,
    });
    await bridge.desktop.getSyntheticPerformerTask();
    await bridge.desktop.cancelSyntheticPerformerTask("task-1");
    await bridge.desktop.openSyntheticPerformerOutput("task-1");
    await bridge.desktop.selectConversationFiles();
    await bridge.desktop.selectConversationFiles({ multiple: false, extensions: ["xlsx"] });
    await bridge.desktop.stageDroppedConversationFiles([new File(["hello"], "notes.txt")]);
    await bridge.desktop.discardConversationFiles(["attachment-1"]);
    await bridge.desktop.previewDraftConversationFile("attachment-1");
    await bridge.desktop.confirmCloudDevice();
    await bridge.desktop.refreshCloudContext();
    await bridge.desktop.clearCloudModelCache();
    let cloudConnection = "";
    const unsubscribeCloud = bridge.desktop.onCloudStateChanged((state) => {
      cloudConnection = state.connection;
    });
    listeners.get(IPC_CHANNELS.cloudStateChanged)?.({}, {
      configured: true,
      is_admin: false,
      device_name: "Finance PC",
      device_id: "device01",
      vpn_ip: "10.88.0.3",
      connection: "connected",
      last_error: "",
      last_checked_at: 123,
      dependency_state: "not_required",
      dependency_error: "",
    });
    expect(cloudConnection).toBe("connected");
    unsubscribeCloud();
    expect(listeners.has(IPC_CHANNELS.cloudStateChanged)).toBe(false);
    let statusSession = "";
    const unsubscribeStatus = bridge.desktop.onSessionStatus(snapshot => { statusSession = snapshot.items[0]!.session_id; });
    listeners.get(IPC_CHANNELS.sessionStatus)?.({}, { epoch: "test", revision: 1, items: [{ session_id: "s", version: 1, state: "running" }] });
    expect(statusSession).toBe("s");
    unsubscribeStatus();
    expect(listeners.has(IPC_CHANNELS.sessionStatus)).toBe(false);
    let conversationSession = "";
    const unsubscribeConversation = bridge.desktop.onConversationEvent((event) => {
      conversationSession = event.activity.session_id;
    });
    listeners.get(IPC_CHANNELS.conversationEvent)?.({}, {
      activity: { session_id: "session-1", active: null, queued: [], latest: null },
    });
    expect(conversationSession).toBe("session-1");
    unsubscribeConversation();
    expect(listeners.has(IPC_CHANNELS.conversationEvent)).toBe(false);
    let streamSequence = 0;
    const unsubscribeStream = bridge.desktop.onConversationStreamEvent((event) => {
      streamSequence = event.batch.seq;
    });
    listeners.get(IPC_CHANNELS.conversationStreamEvent)?.({}, {
      batch: { session_id: "session-1", turn_id: "turn-1", emit_id: "emit-1", seq: 3, mutations: [] },
    });
    expect(streamSequence).toBe(3);
    unsubscribeStream();
    expect(listeners.has(IPC_CHANNELS.conversationStreamEvent)).toBe(false);
    let outputRevision = 0;
    const unsubscribeExec = bridge.desktop.onExecUpdate(update => { outputRevision = update.task.revision; });
    listeners.get(IPC_CHANNELS.execUpdate)?.({}, { task: { revision: 3 } });
    expect(outputRevision).toBe(3);
    unsubscribeExec();
    expect(listeners.has(IPC_CHANNELS.execUpdate)).toBe(false);
    const unsubscribe = bridge.desktop.onStatusChanged(() => undefined);
    expect(listeners.has(IPC_CHANNELS.statusChanged)).toBe(true);
    unsubscribe();
    expect(listeners.has(IPC_CHANNELS.statusChanged)).toBe(false);
    let revision = 0;
    const unsubscribeInvalidation = bridge.desktop.onDashboardInvalidated((event) => {
      revision = event.revision;
    });
    listeners.get(IPC_CHANNELS.dashboardInvalidated)?.({}, {
      revision: 7,
      domains: ["sessions"],
      session_ids: ["session-1"],
    });
    expect(revision).toBe(7);
    unsubscribeInvalidation();
    expect(listeners.has(IPC_CHANNELS.dashboardInvalidated)).toBe(false);
    let mediaTaskId = "";
    const unsubscribeMediaTask = bridge.desktop.onSyntheticPerformerTaskChanged((task) => {
      mediaTaskId = task.task_id;
    });
    listeners.get(IPC_CHANNELS.syntheticPerformerTaskChanged)?.({}, {
      task_id: "task-1",
      action: "scan",
      state: "running",
      stage: "scan",
      processed: 1,
      total: 2,
      current_file: "sample.jpg",
      selection_id: "selection-1",
      recursive: false,
      items: [],
      counts: {},
      error: "",
    });
    expect(mediaTaskId).toBe("task-1");
    unsubscribeMediaTask();
    expect(listeners.has(IPC_CHANNELS.syntheticPerformerTaskChanged)).toBe(false);
    expect(invocations.map((item) => item.channel)).toEqual([
      IPC_CHANNELS.dashboardCall,
      IPC_CHANNELS.saveLocalModelCredential,
      IPC_CHANNELS.deleteLocalModelCredential,
      IPC_CHANNELS.selectCloudEnrollment,
      IPC_CHANNELS.activateCloudEnrollment,
      IPC_CHANNELS.selectMediaSource,
      IPC_CHANNELS.prepareCloudDependencies,
      IPC_CHANNELS.getCloudState,
      IPC_CHANNELS.retryCloudConnection,
      IPC_CHANNELS.openCloudDestination,
      IPC_CHANNELS.detectZiniaoApps,
      IPC_CHANNELS.selectZiniaoApp,
      IPC_CHANNELS.selectZiniaoWebDriverDirectory,
      IPC_CHANNELS.openLogsDirectory,
      IPC_CHANNELS.applyAppearance,
      IPC_CHANNELS.getHealth,
      IPC_CHANNELS.selectSyntheticPerformerSources,
      IPC_CHANNELS.selectSyntheticPerformerOutput,
      IPC_CHANNELS.startSyntheticPerformerTask,
      IPC_CHANNELS.getSyntheticPerformerTask,
      IPC_CHANNELS.cancelSyntheticPerformerTask,
      IPC_CHANNELS.openSyntheticPerformerOutput,
      IPC_CHANNELS.selectConversationFiles,
      IPC_CHANNELS.selectConversationFiles,
      IPC_CHANNELS.stageDroppedConversationFiles,
      IPC_CHANNELS.discardConversationFiles,
      IPC_CHANNELS.previewDraftConversationFile,
      IPC_CHANNELS.confirmCloudDevice,
      IPC_CHANNELS.refreshCloudContext,
      IPC_CHANNELS.clearCloudModelCache,
    ]);
    expect(invocations.filter(call => call.channel === IPC_CHANNELS.selectConversationFiles).map(call => call.arguments))
      .toEqual([[], [{ multiple: false, extensions: ["xlsx"] }]]);
    expect(invocations.find(call => call.channel === IPC_CHANNELS.stageDroppedConversationFiles)?.arguments).toEqual([["/private/drop/notes.txt"]]);
    expect(invocations.find(call => call.channel === IPC_CHANNELS.discardConversationFiles)?.arguments).toEqual([["attachment-1"]]);
    expect(invocations.find(call => call.channel === IPC_CHANNELS.previewDraftConversationFile)?.arguments).toEqual(["attachment-1"]);
    expect(invocations[1]?.arguments).toEqual([{ provider: "deepseek", api_key: "local-key" }]);
    expect(invocations[2]?.arguments).toEqual(["deepseek"]);
    expect(invocations.find(call => call.channel === IPC_CHANNELS.selectMediaSource)?.arguments).toEqual(["video", "cloud"]);
    expect(invocations[4]?.arguments).toEqual([{ enrollment_id: "enroll-123", password: "password-value" }]);
    expect(invocations.find(call => call.channel === IPC_CHANNELS.openCloudDestination)?.arguments).toEqual(["erp_dashboard"]);
    expect(invocations.find(call => call.channel === IPC_CHANNELS.startSyntheticPerformerTask)?.arguments).toEqual([{
      action: "scan",
      selection_id: "selection-1",
      recursive: false,
    }]);
    expect(invocations.find(call => call.channel === IPC_CHANNELS.applyAppearance)?.arguments).toEqual(["system"]);
  });
});

test("draft preview bridge forwards the registered ID and requested size only", async () => {
  const calls: unknown[][] = [];
  const bridge = createDesktopBridge({ invoke: async <T>(...args: unknown[]): Promise<T> => {
    calls.push(args); return { data_url: "data:image/png;base64,AQID" } as T;
  }, on() {}, removeListener() {} }, "darwin");
  await bridge.desktop.previewDraftConversationFile("draft-1", "thumbnail");
  await bridge.desktop.previewDraftConversationFile("draft-1", "expanded");
  expect(calls).toEqual([
    [IPC_CHANNELS.previewDraftConversationFile, "draft-1", "thumbnail"],
    [IPC_CHANNELS.previewDraftConversationFile, "draft-1", "expanded"],
  ]);
});

 test("balance bridge accepts no key or URL from the renderer", async () => {
  const calls: unknown[][] = [];
  const bridge = createDesktopBridge({
    invoke: async <T>(...args: unknown[]) => { calls.push(args); return { status: "unconfigured" } as T; },
    on: () => {}, removeListener: () => {},
  }, "darwin");
  expect(await bridge.desktop.getUsageBalance()).toEqual({ status: "unconfigured" });
  expect(calls).toEqual([[IPC_CHANNELS.getUsageBalance]]);
});

test("file bridge has a separate binary channel and never serializes bytes into Dashboard RPC", async () => {
  const calls: unknown[][] = [];
  const ipc: IpcRendererPort = { invoke: async (channel, ...args) => { calls.push([channel, ...args]); return { ok: true, value: new Uint8Array([0, 255, 17]) } as any; }, on: () => {}, removeListener: () => {} };
  const bridge = createDesktopBridge(ipc, "darwin", { getPathForFile: () => "" });
  expect(Object.keys(bridge.files).sort()).toEqual(["call", "read", "readText"]);
  expect(await bridge.files.read("opaque-handle")).toEqual({ ok: true, value: new Uint8Array([0, 255, 17]) });
  await bridge.files.readText("opaque-text-handle", { offset: 5001 });
  expect(calls).toEqual([[IPC_CHANNELS.fileRead, "opaque-handle", undefined], [IPC_CHANNELS.fileReadText, "opaque-text-handle", { offset: 5001 }]]);
});

test("workspace bridge forwards the directory and optional catalog ID without changing legacy calls", async () => {
  const calls: unknown[][] = [];
  const bridge = createDesktopBridge({ invoke: async <T>(...args: unknown[]): Promise<T> => {
    calls.push(args); return [] as T;
  }, on() {}, removeListener() {} }, "darwin");
  await bridge.desktop.getWorkspaceApplications({ refresh: true });
  await bridge.desktop.openWorkspace("/工作目录 & spaces");
  await bridge.desktop.openWorkspace("/工作目录 & spaces", "vscode");
  expect(calls).toEqual([
    [IPC_CHANNELS.getWorkspaceApplications, { refresh: true }],
    [IPC_CHANNELS.openWorkspace, "/工作目录 & spaces", undefined],
    [IPC_CHANNELS.openWorkspace, "/工作目录 & spaces", "vscode"],
  ]);
});
