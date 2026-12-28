import type {
  TeamCatalogSession,
  BackgroundTaskChangedPayload,
  DesktopCloudState,
  DesktopConversationEvent,
  DesktopConversationStreamEvent,
  DesktopDashboardInvalidation,
  DesktopHealth,
  DesktopDraftAttachmentPayload,
  DesktopPlatform,
  LxeDesktopBridge,
} from "@lxe/desktop-protocol";
import { IPC_CHANNELS } from "./ipc-channels";
import { prepareConversationPaste } from "./conversation-paste";
import { renderDraftPreview, type DraftImageSource } from "./draft-image-preview";

type IpcListener = (event: unknown, ...arguments_: unknown[]) => void;

export interface IpcRendererPort {
  invoke<T>(channel: string, ...arguments_: unknown[]): Promise<T>;
  on(channel: string, listener: IpcListener): void;
  removeListener(channel: string, listener: IpcListener): void;
}

export interface DesktopFilePathPort {
  getPathForFile(file: File): string;
}

/** Construct the complete and intentionally narrow Renderer API whitelist. */
export function createDesktopBridge(
  ipc: IpcRendererPort,
  platform: DesktopPlatform,
  files?: DesktopFilePathPort,
  consumeLinkedMenuGesture: (session: string, path: string) => boolean = () => false,
): LxeDesktopBridge {
  return {
    tools: {
      call: call => ipc.invoke(IPC_CHANNELS.manualToolCall, call),
      subscribe: listener => {
        const handler: IpcListener = (_event, value) => listener(value as import("@lxe/desktop-protocol").ManualToolEvent);
        ipc.on(IPC_CHANNELS.manualToolEvent, handler);
        return () => ipc.removeListener(IPC_CHANNELS.manualToolEvent, handler);
      },
    },
    files: {
      call: (call) => ipc.invoke(IPC_CHANNELS.fileCall, call),
      read: (handle, relativeImage) => ipc.invoke(IPC_CHANNELS.fileRead, handle, relativeImage),
      readText: (handle, range) => ipc.invoke(IPC_CHANNELS.fileReadText, handle, range),
    },
    dashboard: {
      call: (call) => ipc.invoke(IPC_CHANNELS.dashboardCall, call),
    },
    desktop: {
      platform,
      showTitlebarMenu: request => ipc.invoke(IPC_CHANNELS.showTitlebarMenu, request),
      showConversationLinkMenu: async request => {
        if (request.kind === "file" && request.ref.kind === "linked"
          && !consumeLinkedMenuGesture(request.ref.session_id, request.ref.path)) return null;
        return ipc.invoke(IPC_CHANNELS.conversationLinkMenu, request);
      },
      getUpdateState: () => ipc.invoke(IPC_CHANNELS.getUpdateState),
      checkForUpdate: () => ipc.invoke(IPC_CHANNELS.checkForUpdate),
      downloadUpdate: target => ipc.invoke(IPC_CHANNELS.downloadUpdate, target),
      installUpdate: target => ipc.invoke(IPC_CHANNELS.installUpdate, target),
      selectWorkspace: () => ipc.invoke(IPC_CHANNELS.selectWorkspace),
      getWorkspaceApplications: input => ipc.invoke(IPC_CHANNELS.getWorkspaceApplications, input ?? {}),
      openWorkspace: (directory, applicationId) => ipc.invoke(IPC_CHANNELS.openWorkspace, directory, applicationId),
      detectZiniaoApps: () => ipc.invoke(IPC_CHANNELS.detectZiniaoApps),
      selectZiniaoApp: () => ipc.invoke(IPC_CHANNELS.selectZiniaoApp),
      selectZiniaoWebDriverDirectory: () => ipc.invoke(IPC_CHANNELS.selectZiniaoWebDriverDirectory),
      selectCloudEnrollment: () => ipc.invoke(IPC_CHANNELS.selectCloudEnrollment),
      activateCloudEnrollment: (input) => ipc.invoke(IPC_CHANNELS.activateCloudEnrollment, input),
      prepareCloudDependencies: () => ipc.invoke(IPC_CHANNELS.prepareCloudDependencies),
      getAccount: () => ipc.invoke(IPC_CHANNELS.getAccount),
      getAccountAvatar: id => ipc.invoke(IPC_CHANNELS.getAccountAvatar, id),
      signInAccount: () => ipc.invoke(IPC_CHANNELS.signInAccount),
      cancelAccountLogin: () => ipc.invoke(IPC_CHANNELS.cancelAccountLogin),
      signOutAccount: () => ipc.invoke(IPC_CHANNELS.signOutAccount),
      getCloudState: () => ipc.invoke(IPC_CHANNELS.getCloudState),
      clearCloudModelCache: () => ipc.invoke(IPC_CHANNELS.clearCloudModelCache),
      refreshCloudContext: () => ipc.invoke(IPC_CHANNELS.refreshCloudContext),
      confirmCloudDevice: () => ipc.invoke(IPC_CHANNELS.confirmCloudDevice),
      retryCloudConnection: () => ipc.invoke(IPC_CHANNELS.retryCloudConnection),
      openCloudDestination: (destination) => ipc.invoke(IPC_CHANNELS.openCloudDestination, destination),
      openLogsDirectory: () => ipc.invoke(IPC_CHANNELS.openLogsDirectory),
      applyAppearance: (appearance) => ipc.invoke(IPC_CHANNELS.applyAppearance, appearance),
      getHealth: () => ipc.invoke(IPC_CHANNELS.getHealth),
      restartAgent: () => ipc.invoke(IPC_CHANNELS.restartAgent),
      getUsageBalance: () => ipc.invoke(IPC_CHANNELS.getUsageBalance),
      getSetupState: () => ipc.invoke(IPC_CHANNELS.getSetupState),
      saveSetup: (input) => ipc.invoke(IPC_CHANNELS.saveSetup, input),
      confirmPersonalMedia: id => ipc.invoke(IPC_CHANNELS.confirmPersonalMedia, id),
      saveLocalModelCredential: (input) => ipc.invoke(IPC_CHANNELS.saveLocalModelCredential, input),
      deleteLocalModelCredential: (provider) => ipc.invoke(IPC_CHANNELS.deleteLocalModelCredential, provider),
      selectConversationFiles: (...args) =>
        ipc.invoke(IPC_CHANNELS.selectConversationFiles, ...args),
      stageDroppedConversationFiles: (droppedFiles) => {
        if (!files) return Promise.reject(new Error("Local file paths are unavailable"));
        return ipc.invoke(
          IPC_CHANNELS.stageDroppedConversationFiles,
          droppedFiles.map((file) => files.getPathForFile(file)),
        );
      },
      previewDraftConversationFile: (attachmentId, variant) =>
        ipc.invoke<DraftImageSource>(IPC_CHANNELS.previewDraftConversationFile, attachmentId,
          ...(variant === undefined ? [] : [variant])).then(renderDraftPreview),
      discardConversationFiles: (attachmentIds) =>
        ipc.invoke(IPC_CHANNELS.discardConversationFiles, attachmentIds),
      stagePastedConversationText: (text, name) => ipc.invoke(IPC_CHANNELS.stagePastedConversationText, text, name),
      stagePastedConversationFiles: async (pastedFiles) => {
        if (!files) throw new Error("Local file paths are unavailable");
        const nativeFiles = await ipc.invoke<DesktopDraftAttachmentPayload[]>(IPC_CHANNELS.readClipboardConversationFiles);
        if (nativeFiles.length) return nativeFiles;
        if (!pastedFiles.length) return [];
        const input = await prepareConversationPaste(pastedFiles, (file) => files.getPathForFile(file));
        return ipc.invoke(IPC_CHANNELS.stagePastedConversationFiles, input);
      },
      listInputAssets: () => ipc.invoke(IPC_CHANNELS.listInputAssets),
      revealInputAssetSlot: (slot) => ipc.invoke(IPC_CHANNELS.revealInputAssetSlot, slot),
      teamCatalogSession: () => ipc.invoke(IPC_CHANNELS.teamCatalogSession),
      onTeamCatalogSession: listener => {
        const handler: IpcListener = (_event, state) => listener(state as TeamCatalogSession);
        ipc.on(IPC_CHANNELS.teamCatalogSession, handler);
        return () => ipc.removeListener(IPC_CHANNELS.teamCatalogSession, handler);
      },
      teamCatalogList: (epoch, query) => ipc.invoke(IPC_CHANNELS.teamCatalogList, epoch, query),
      teamCatalogDetail: (epoch, id, version) => ipc.invoke(IPC_CHANNELS.teamCatalogDetail, epoch, id, version),
      teamCatalogFile: (epoch, id, version, path) => ipc.invoke(IPC_CHANNELS.teamCatalogFile, epoch, id, version, path),
      teamCatalogAction: (epoch, request) => ipc.invoke(IPC_CHANNELS.teamCatalogAction, epoch, request),
      teamSkillsBrowser: (mountSrc, command) => ipc.invoke(IPC_CHANNELS.teamSkillsBrowser, mountSrc, command),
      teamRecommendations: (batch, departmentIndex) => ipc.invoke(IPC_CHANNELS.teamRecommendations, batch, departmentIndex),
      teamSkillsView: (action, destination) => ipc.invoke(IPC_CHANNELS.teamSkillsView, action, destination),
      teamSkillUseResult: (requestId, error) => ipc.invoke(IPC_CHANNELS.teamSkillUseResult, requestId, error),
      getAmazonV2Settings: () => ipc.invoke(IPC_CHANNELS.getAmazonV2Settings),
      saveAmazonV2Settings: (input) => ipc.invoke(IPC_CHANNELS.saveAmazonV2Settings, input),
      onCloudStateChanged: (listener) => {
        const handler: IpcListener = (_event, state) => listener(state as DesktopCloudState);
        ipc.on(IPC_CHANNELS.cloudStateChanged, handler);
        return () => ipc.removeListener(IPC_CHANNELS.cloudStateChanged, handler);
      },
      onConversationEvent: (listener) => {
        const handler: IpcListener = (_event, conversationEvent) =>
          listener(conversationEvent as DesktopConversationEvent);
        ipc.on(IPC_CHANNELS.conversationEvent, handler);
        return () => ipc.removeListener(IPC_CHANNELS.conversationEvent, handler);
      },
      onSessionStatus: (listener) => {
        const handler: IpcListener = (_event,snapshot) => listener(snapshot as import("@lxe/desktop-protocol").SessionStatusSnapshot);
        ipc.on(IPC_CHANNELS.sessionStatus,handler);
        return () => ipc.removeListener(IPC_CHANNELS.sessionStatus,handler);
      },
      onConversationStreamEvent: (listener) => {
        const handler: IpcListener = (_event, conversationEvent) =>
          listener(conversationEvent as DesktopConversationStreamEvent);
        ipc.on(IPC_CHANNELS.conversationStreamEvent, handler);
        return () => ipc.removeListener(IPC_CHANNELS.conversationStreamEvent, handler);
      },
      onExecUpdate: listener => {
        const handler: IpcListener = (_event, update) => listener(update as BackgroundTaskChangedPayload);
        ipc.on(IPC_CHANNELS.execUpdate, handler);
        return () => ipc.removeListener(IPC_CHANNELS.execUpdate, handler);
      },
      onDashboardInvalidated: (listener) => {
        const handler: IpcListener = (_event, invalidation) =>
          listener(invalidation as DesktopDashboardInvalidation);
        ipc.on(IPC_CHANNELS.dashboardInvalidated, handler);
        return () => ipc.removeListener(IPC_CHANNELS.dashboardInvalidated, handler);
      },
      onTeamSkillUse: (listener) => {
        const handler: IpcListener = (_event, request) => listener(request as import("@lxe/desktop-protocol").TeamUseRequest);
        ipc.on(IPC_CHANNELS.teamSkillUseRequested, handler);
        return () => ipc.removeListener(IPC_CHANNELS.teamSkillUseRequested, handler);
      },
      onStatusChanged: (listener) => {
        const handler: IpcListener = (_event, health) => listener(health as DesktopHealth);
        ipc.on(IPC_CHANNELS.statusChanged, handler);
        return () => ipc.removeListener(IPC_CHANNELS.statusChanged, handler);
      },
    },
  };
}
