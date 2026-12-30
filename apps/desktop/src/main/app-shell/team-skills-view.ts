import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { canRecommendLinkFox, readTeamRecommendations } from "./team-recommendations";
import type { NativeTeamCatalog } from "./native-team-catalog";
import type { TeamCatalogQuery, TeamCatalogAction, TeamCatalogSession } from "@lxe/desktop-protocol/team-skills";
import { randomUUID } from "node:crypto";
import { app, session, shell, type DownloadItem, type NavigationEntry, type WebContents } from "electron";
import { createLogger } from "@lxe/core";
import { teamDestinationUrl, TEAM_SKILLS_URL, isTeamSkillsPage, validTeamSkillId, validTeamVersion, type TeamUninstallTarget, type TeamUseTarget, type TeamUseTask, type TeamUseRequest, parseTeamInstallTicket, type TeamInstallTicket, type TeamInstallResult, type TeamSkillsBrowserState } from "@lxe/desktop-protocol/team-skills";
import { IPC_CHANNELS } from "../../ipc-channels";
import { WindowTabBudget } from "../manual-tools/tab-budget";
import type { ManualBrowsers } from "../manual-tools/browsers";

const logger = createLogger("desktop.team-skills");
const partition = "persist:lxe-workbench-team-skills";

interface CatalogHost {
  catalog?: NativeTeamCatalog;
  cloudState?: () => DesktopCloudState;
  chooseArchive?: (fileName: string) => Promise<string | undefined>;
  preload: string;
  versions(ids: string[]): Promise<Record<string, string>>;
  install(ticket: TeamInstallTicket, replaceLocalName?: string): Promise<TeamInstallResult>;
  uninstallTarget(id: string, version: string): Promise<TeamUninstallTarget>;
  useTarget(id: string): Promise<TeamUseTarget>;
  chooseTask(tasks: TeamUseTask[]): Promise<string | null>;
  confirmConversation(name: string, reason: string): Promise<boolean>;
  confirmUninstall(name: string, version: string): Promise<boolean>;
  deleteLocalSkill(target: TeamUninstallTarget): Promise<void>;
  confirmOverwrite(name: string): Promise<boolean>;
}

/** The guest supplies only a catalog ID. Resolve both the skill and its destinations locally. */
async function resolveTeamUse(host: CatalogHost, id: string, checkActive: () => void): Promise<Omit<TeamUseRequest, "requestId"> | null> {
  const { name, tasks, tasksError } = await host.useTarget(id);
  checkActive();
  let selected: TeamUseTask | undefined;
  if (tasksError) {
    if (!await host.confirmConversation(name, tasksError)) return null;
  } else {
    if (!tasks?.length) return { name };
    if (tasks.length === 1) return { name, taskId: tasks[0]!.id };
    const choice = await host.chooseTask(tasks);
    if (choice === null) return null;
    selected = tasks.find(task => task.id === choice);
    if (!selected) throw new Error("所选任务不在该技能的任务列表中");
  }

  // The skill or its permissions could have changed while the native prompt was open.
  checkActive();
  const current = await host.useTarget(id);
  checkActive();
  if (current.name !== name || current.tasksError !== tasksError ||
    (selected && !current.tasks?.some(task => task.id === selected.id && task.title === selected.title))) {
    throw new Error("本机技能或工作台任务已变化，请重新点击「开始使用」");
  }
  return selected ? { name, taskId: selected.id } : { name };
}

export function registerTeamSkillsGuest(dashboard: WebContents, browsers?: ManualBrowsers, host?: CatalogHost): void {
  // will-attach-webview does not identify the requesting frame. Only the dashboard's
  // main frame can obtain this single-use initial src. Replace it before navigation.
  const budget = browsers?.watchWindow(dashboard) ?? new WindowTabBudget();
  const attaching = new WeakMap<WebContents, string>();
  const downloads = new Set<DownloadItem>();
  let mountSrc: string | undefined;
  let pendingSrc: string | undefined;
  let initialPage = TEAM_SKILLS_URL;
  let contents: WebContents | undefined;
  let history: { entries: NavigationEntry[]; index: number } | undefined;
  let restoring = false;
  const changingSkills = new Set<string>();
  /** Use requests waiting for the dashboard to navigate or write the draft, by request ID. */
  const useRequests = new Map<string, (error?: Error) => void>();
  function abandonUseRequests(reason: string): void {
    for (const settle of [...useRequests.values()]) settle(new Error(reason));
  }

  function targetUrl(raw: string): URL | undefined {
    const target = URL.parse(raw);
    if (target?.protocol !== "https:" || target.username || target.password || target.origin === URL.parse(dashboard.getURL())?.origin) return;
    return target;
  }

  function release(): void {
    const guest = contents;
    contents = undefined;
    pendingSrc = undefined;
    initialPage = TEAM_SKILLS_URL;
    mountSrc = undefined;
    restoring = false;
    if (guest && !guest.isDestroyed()) guest.close({ waitForBeforeUnload: false });
  }

  const page = budget.track("team-skills", {
    isLive: () => !!contents && !contents.isDestroyed(),
    isBusy: () => restoring || changingSkills.size > 0 || downloads.size > 0 || !!contents?.isLoading() || !!contents?.isCurrentlyAudible(),
    suspend: () => {
      const nav = contents?.navigationHistory;
      if (nav && nav.length() > 0) history = { entries: nav.getAllEntries(), index: nav.getActiveIndex() };
      release();
    },
  });

  async function uninstallTeamSkill(host: CatalogHost, id: string, installedVersion: string, checkActive: () => void) {
    if (changingSkills.has(id)) throw new Error("该技能正在处理，请稍后重试");
    changingSkills.add(id);
    try {
      const target = await host.uninstallTarget(id, installedVersion);
      checkActive();
      if (!await host.confirmUninstall(target.name, installedVersion)) return false;
      checkActive();
      await host.deleteLocalSkill(target);
      return true;
    } finally { changingSkills.delete(id); budget.enforce(); }
  }

  async function useTeamSkill(host: CatalogHost, id: string, checkActive: () => void) {
    if (changingSkills.has(id)) throw new Error("该技能正在处理，请稍后重试");
    changingSkills.add(id);
    try {
      const target = await resolveTeamUse(host, id, checkActive);
      if (!target) return;
      checkActive();
      if (dashboard.isDestroyed()) throw new Error("LXE 主窗口已关闭");
      // Start the acknowledgement timeout only after the user has chosen a destination.
      const requestId = randomUUID();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => settle(new Error("30 秒内没有收到 LXE 主窗口的结果，请检查技能是否已打开")), 30_000);
        function settle(error?: Error) {
          clearTimeout(timer);
          useRequests.delete(requestId);
          if (error) reject(error); else resolve();
        }
        useRequests.set(requestId, settle);
        try {
          dashboard.send(IPC_CHANNELS.teamSkillUseRequested, { requestId, ...target } satisfies TeamUseRequest);
        } catch (error) {
          settle(error instanceof Error ? error : new Error(String(error)));
        }
      });
    } finally { changingSkills.delete(id); budget.enforce(); }
  }

  function trusted(event: Electron.IpcMainInvokeEvent) {
    if (event.senderFrame !== dashboard.mainFrame) throw new Error("Team skills requires the desktop main frame");
  }
  const profile = session.fromPartition(partition);
  const catalog = host?.catalog;
  dashboard.ipc.handle(IPC_CHANNELS.teamCatalogSession, async (event): Promise<TeamCatalogSession> => {
    trusted(event);
    return catalog?.resolveSession() ?? { mode: "web", epoch: 0 };
  });
  if (catalog) {
    const unsubscribe = catalog.watch(state => {
      if (dashboard.isDestroyed()) return;
      history = undefined;
      page.setVisible(false);
      release();
      dashboard.send(IPC_CHANNELS.teamCatalogSession, state);
    });
    dashboard.once("destroyed", unsubscribe);
    dashboard.ipc.handle(IPC_CHANNELS.teamCatalogList, (event, epoch: number, query: TeamCatalogQuery) => {
      trusted(event);
      return catalog.list(epoch, query, host);
    });
    dashboard.ipc.handle(IPC_CHANNELS.teamCatalogDetail, (event, epoch: number, id: string, version: string) => {
      trusted(event);
      return catalog.detail(epoch, id, version);
    });
    dashboard.ipc.handle(IPC_CHANNELS.teamCatalogFile, (event, epoch: number, id: string, version: string, path: string) => {
      trusted(event);
      return catalog.file(epoch, id, version, path);
    });
    dashboard.ipc.handle(IPC_CHANNELS.teamCatalogAction, async (event, epoch: number, request: TeamCatalogAction) => {
      const checkActive = () => { trusted(event); catalog.check(epoch); };
      checkActive();
      const { action, id, version } = request;
      if (!validTeamSkillId(id) || !validTeamVersion(version)) throw new Error("Invalid team skill");
      if (action === "archive" && host.chooseArchive) {
        return catalog.archive(epoch, id, version, host.chooseArchive, request.name);
      }
      if (action === "uninstall") return uninstallTeamSkill(host, id, version, checkActive);
      if (action === "use") {
        await useTeamSkill(host, id, checkActive);
        return true;
      }
      if (action !== "install" || changingSkills.has(id)) throw new Error("Invalid or busy team skill");
      changingSkills.add(id);
      try { return await catalog.install(epoch, id, version, host, request.installed); }
      finally { changingSkills.delete(id); budget.enforce(); }
    });
  }

  dashboard.ipc.handle(IPC_CHANNELS.teamRecommendations, async (event, batch?: number, departmentIndex?: number) => {
    trusted(event);
    const current = await catalog?.resolveSession();
    if (current && current.mode !== "web") return { status: "unavailable" };
    const result = await readTeamRecommendations(profile, () => !!host?.cloudState && canRecommendLinkFox(host.cloudState()), batch, departmentIndex);
    return current?.epoch === catalog?.session().epoch ? result : { status: "unavailable" };
  });
  dashboard.ipc.handle(IPC_CHANNELS.teamSkillsView, async (event, action: unknown, destination?: unknown) => {
    trusted(event);
    if (action === "hide") {
      page.setVisible(false);
      return null;
    }
    if (action !== "show" && action !== "retry") throw new Error("Unknown team skills view action");
    if (catalog && catalog.session().mode !== "web") throw new Error("Use the account catalog");
    const url = teamDestinationUrl(destination);
    if (destination !== undefined && !url) throw new Error("Unknown team skills destination");
    page.setVisible(true);
    if (action === "retry") {
      history = undefined;
      release();
    }
    if (url && contents && !contents.isDestroyed()) {
      const guest = contents;
      try { await guest.loadURL(url); }
      catch (error) {
        // A redirect or the existing page cancelling navigation can abort a load.
        if ((error as NodeJS.ErrnoException).code !== "ERR_ABORTED") throw error;
      }
      if (guest !== contents) return null;
    } else if (!contents) {
      if (url) history = undefined;
      initialPage = url ?? TEAM_SKILLS_URL;
    }
    if (!mountSrc) pendingSrc = mountSrc = `about:blank#${randomUUID()}`;
    return mountSrc;
  });
  dashboard.ipc.handle(IPC_CHANNELS.teamSkillUseResult, (event, requestId: unknown, error: unknown) => {
    if (event.senderFrame !== dashboard.mainFrame) throw new Error("Team skills requires the desktop main frame");
    if (typeof requestId !== "string" || (error !== undefined && typeof error !== "string")) throw new Error("Invalid team skill use result");
    useRequests.get(requestId)?.(error === undefined ? undefined : new Error(error.slice(0, 2000) || "LXE 未能打开技能"));
  });
  dashboard.ipc.handle(IPC_CHANNELS.teamSkillsBrowser, async (event, ticket: unknown, command: unknown): Promise<TeamSkillsBrowserState | null> => {
    if (event.senderFrame !== dashboard.mainFrame) throw new Error("Team skills requires the desktop main frame");
    const guest = contents;
    if (!guest || guest.isDestroyed() || ticket !== mountSrc) return null;
    const nav = guest.navigationHistory;
    if (command !== "state") {
      if (!page.visible) return null;
      if (command === "back") { if (nav.canGoBack()) nav.goBack(); }
      else if (command === "forward") { if (nav.canGoForward()) nav.goForward(); }
      else if (command === "reload") guest.reload();
      else if (command && typeof command === "object" && "url" in command && typeof command.url === "string") {
        const address = command.url.trim();
        const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(address) && !/^[\w.-]+:\d+(?:[/?#]|$)/.test(address);
        const target = targetUrl(hasScheme ? address : `https://${address}`);
        if (!target) throw new Error("Enter an HTTPS website address without embedded credentials.");
        try { await guest.loadURL(target.href); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ERR_ABORTED") throw error;
        }
      } else throw new Error("Unknown team skills browser command");
    }
    if (contents !== guest || guest.isDestroyed()) return null;
    const url = guest.getURL();
    return { url: url.startsWith("https://") ? url : "", canGoBack: nav.canGoBack(), canGoForward: nav.canGoForward() };
  });
  dashboard.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument) {
      abandonUseRequests("LXE 主窗口已重新加载，未能确认技能是否已打开，请重新点击「开始使用」");
      release();
      history = undefined;
      page.setVisible(false);
    }
  });

  profile.setPermissionCheckHandler(() => false);
  profile.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  profile.setDevicePermissionHandler(() => false);
  profile.setDisplayMediaRequestHandler((_request, callback) => callback({}));

  const onDownload = (_event: Electron.Event, item: DownloadItem, source: WebContents) => {
    if (source !== contents) return;
    downloads.add(item);
    item.once("done", () => { downloads.delete(item); budget.enforce(); });
  };
  profile.on("will-download", onDownload);
  dashboard.once("destroyed", () => {
    abandonUseRequests("LXE 主窗口已关闭，未能确认技能是否已打开");
    profile.off("will-download", onDownload);
    release();
    page.remove();
  });

  dashboard.on("will-attach-webview", (event, preferences, params) => {
    if (params.webpreferences || params.preload || params.partition || params.httpreferrer || params.useragent
      || params.blinkfeatures || params.disableblinkfeatures || params.plugins
      || params.nodeintegration || params.nodeintegrationinsubframes || params.disablewebsecurity) {
      event.preventDefault();
      return;
    }
    if (pendingSrc && params.src === pendingSrc) {
      const ticket = pendingSrc;
      pendingSrc = undefined;
      const created = (_event: Electron.Event, guest: WebContents) => {
        if (guest.getType() === "webview" && guest.session === profile) attaching.set(guest, ticket);
      };
      app.once("web-contents-created", created);
      queueMicrotask(() => app.off("web-contents-created", created));
      params.src = history ? "" : initialPage;
      preferences.partition = partition;
      if (host) preferences.preload = host.preload;
    } else {
      event.preventDefault();
      return;
    }
    preferences.sandbox = true;
    preferences.contextIsolation = true;
    preferences.nodeIntegration = false;
    preferences.webSecurity = true;
    preferences.webviewTag = false;
  });

  dashboard.on("did-attach-webview", (_event, guest) => {
    if (!mountSrc || attaching.get(guest) !== mountSrc) { guest.close(); return; }
    contents = guest;
    if (host) {
      function catalogActive(event: Electron.IpcMainInvokeEvent): boolean {
        return contents === guest && !guest.isDestroyed() && page.visible && event.senderFrame === guest.mainFrame &&
          isTeamSkillsPage(guest.getURL()) && isTeamSkillsPage(event.senderFrame.url);
      }
      function requireCatalog(event: Electron.IpcMainInvokeEvent) {
        if (!catalogActive(event)) throw new Error("此页面无法访问本机团队技能");
      }
      guest.ipc.handle(IPC_CHANNELS.teamSkillVersions, (event, ids: unknown) => {
        requireCatalog(event);
        if (!Array.isArray(ids) || ids.length > 100 || !ids.every(validTeamSkillId)) throw new Error("无效的技能 ID 列表");
        return host.versions(ids);
      });
      guest.ipc.handle(IPC_CHANNELS.teamSkillUninstall, (event, id: unknown, installedVersion: unknown) => {
        requireCatalog(event);
        if (!validTeamSkillId(id) || !validTeamVersion(installedVersion)) throw new Error("无效的技能 ID 或本机版本");
        return uninstallTeamSkill(host, id, installedVersion, () => requireCatalog(event));
      });
      guest.ipc.handle(IPC_CHANNELS.teamSkillUse, (event, id: unknown) => {
        requireCatalog(event);
        if (!validTeamSkillId(id)) throw new Error("无效的技能 ID");
        return useTeamSkill(host, id, () => requireCatalog(event));
      });
      const approvals = new Map<string, { token: string; version: string; sha256: string; localName: string }>();
      guest.on("did-start-navigation", event => { if (event.isMainFrame && !event.isSameDocument) approvals.clear(); });
      guest.ipc.handle(IPC_CHANNELS.teamSkillInstall, async (event, raw: unknown, token?: unknown) => {
        requireCatalog(event);
        const ticket = parseTeamInstallTicket(raw);
        if (changingSkills.has(ticket.skillId)) throw new Error("该技能正在处理，请稍后重试");
        changingSkills.add(ticket.skillId);
        try {
          const approved = approvals.get(ticket.skillId);
          approvals.delete(ticket.skillId);
          if (token !== undefined && (!approved || token !== approved.token || approved.version !== ticket.version || approved.sha256 !== ticket.sha256))
            throw new Error("覆盖确认已失效，请重新点击安装");
          const result = await host.install(ticket, token === undefined ? undefined : approved?.localName);
          if (typeof result === "string") return result;
          if (token !== undefined) throw new Error("同名 Skill 已变化，请重新点击安装");
          // Overwriting asks in the catalog window, so the page must still be open; say why nothing was installed.
          const leftCatalog = `本机已有同名 Skill「${result.localName}」，不是从技能库安装的，本次未覆盖。请停留在技能库页面重新点击安装，确认后覆盖`;
          if (!catalogActive(event)) throw new Error(leftCatalog);
          if (!await host.confirmOverwrite(result.localName)) return null;
          if (!catalogActive(event)) throw new Error(leftCatalog);
          const approval = randomUUID();
          approvals.set(ticket.skillId, { token: approval, version: ticket.version, sha256: ticket.sha256, localName: result.localName });
          const timeout = setTimeout(() => { if (approvals.get(ticket.skillId)?.token === approval) approvals.delete(ticket.skillId); }, 120_000);
          timeout.unref();
          return { approval };
        } finally { changingSkills.delete(ticket.skillId); budget.enforce(); }
      });
    }
    guest.once("destroyed", () => {
      if (contents !== guest) return;
      contents = undefined;
      mountSrc = undefined;
      restoring = false;
      budget.enforce();
    });
    guest.on("did-stop-loading", () => budget.enforce());
    guest.on("audio-state-changed", () => budget.enforce());
    guest.on("will-navigate", event => {
      if (!targetUrl(event.url)) event.preventDefault();
    });
    guest.on("will-redirect", event => {
      if (event.isMainFrame && !targetUrl(event.url)) event.preventDefault();
    });
    guest.setWindowOpenHandler(({ url, postBody }) => {
      // The system browser can open a URL, but cannot receive a popup's POST body.
      const target = targetUrl(url);
      if (target && postBody === undefined) {
        void shell.openExternal(target.href).catch(error => logger.warn("catalog_external_open_failed", { error }));
      }
      return { action: "deny" };
    });
    const saved = history;
    if (saved) {
      restoring = true;
      void guest.navigationHistory.restore(saved).catch(error => {
        if (contents !== guest) return;
        logger.warn("catalog_history_restore_failed", { error });
        return guest.loadURL(TEAM_SKILLS_URL);
      }).catch(error => {
        if (contents === guest) logger.warn("catalog_fallback_load_failed", { error });
      }).finally(() => {
        if (contents !== guest) return;
        history = undefined;
        restoring = false;
        budget.enforce();
      });
    }
    budget.enforce();
  });
}
