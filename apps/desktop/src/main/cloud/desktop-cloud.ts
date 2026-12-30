import { NativeCloudAccess, NativeIdentityChanged, isNativeIdentityFailure } from "./native-cloud-access";
import { DirectNativeCloudClient, type NativeCloudClient } from "./native-cloud-client";
import { AccountCloudClient, ACCOUNT_EXPIRED, DEVICE_PORTAL_ONLY, type CloudAccount, type CloudFetch } from "./account-cloud-client";
import { companyServerUrl } from "./rules/company-server";
import { resolveCloudDestinationUrl } from "./cloud-destinations";
import { isAccountPrincipalKind, type DesktopObservedDevice } from "@lxe/desktop-protocol";
import { CloudHttpError, cloudErrorMessage, limitCloudText, parseCloudError } from "./cloud-errors";
import { videoBinding, mediaTarget } from "./media";
import type { MediaKind, MediaSourceId } from "@lxe/desktop-protocol";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Logger } from "@lxe/core";
import { resolveMachineIdentity } from "@lxe/core/machine-identity";
import type {
  DesktopCloudActivationInput,
  DesktopCloudDependencyState,
  DesktopCloudDestination,
  DesktopCloudEnrollmentSelection,
  DesktopCloudPermissionSnapshot,
  DesktopCloudState,
  ManagedLlmCredential,
} from "@lxe/desktop-protocol";
import { DesktopCloudEnrollmentManager } from "./rules/cloud-enrollment";
import type { DesktopConfigStore } from "../config-store";
import {
  previousEnrollmentRemoved,
  type WireGuardDependencyStatus,
  type WireGuardProvisionerPort,
} from "./wireguard-provisioner";
import { wireGuardTunnelFromEnrollment } from "./rules/wireguard-types";
import {
  parseDeviceContext,
  sameObservedDevice,
  validatePermissionUpdate,
} from "./rules/cloud-permissions";
import { CloudContextError, contextDiagnostic, type CloudContextQuery } from "./cloud-context";

export interface DesktopCloudClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(id: unknown): void;
  setInterval(callback: () => void, delayMs: number): unknown;
  clearInterval(id: unknown): void;
}

const systemClock: DesktopCloudClock = {
  setTimeout: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    timer.unref?.();
    return timer;
  },
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  setInterval: (callback, delayMs) => {
    const timer = setInterval(callback, delayMs);
    timer.unref?.();
    return timer;
  },
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

interface DesktopCloudServiceOptions {
  account?: CloudAccount;
  accountFetch?: CloudFetch;
  contextClient?: CloudContextQuery;
  accessClient?: NativeCloudClient;
  dataRoot: string;
  llmConfigRoot?: string;
  supported: boolean;
  unsupportedMessage?: string;
  config: DesktopConfigStore;
  enrollments: DesktopCloudEnrollmentManager;
  provisioner: WireGuardProvisionerPort;
  logger: Logger;
  now?: () => number;
  clock?: DesktopCloudClock;
  probeIntervalMs?: number;
  requestTimeoutMs?: number;
  onChannelSwitching?(): Promise<void> | void;
  onConfigured(): Promise<void>;
  onPermissionChanged?(allowedSkillTypes: readonly string[], knownSkillTypes?: readonly string[]): Promise<void> | void;
  onManagedLlmCredentialChanged?(credential: ManagedLlmCredential | null): Promise<void> | void;
  onStateChanged?(state: DesktopCloudState): void;
  fetch?: typeof globalThis.fetch;
}

interface CloudProbeTargetBase {
  dataServerUrl: string;
  apiToken: string;
}

interface ManagedCloudProbeTarget extends CloudProbeTargetBase {
  source: "managed";
  deviceId: string;
  deviceName: string;
  vpnIp: string;
}

type CloudProbeTarget = ManagedCloudProbeTarget;

interface CloudDeviceIdentity {
  deviceId: string;
  deviceName: string;
  vpnIp: string;
}

const objectValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;

// Both callers wait for the same identity check, but media only needs the
// manifest. Never wait for an unrelated external key or chat model download.
function createAccessRefresh() {
  const media = Promise.withResolvers<void>();
  const exec = Promise.withResolvers<void>();
  let mediaPending = true;
  const mediaReady = () => { mediaPending = false; media.resolve(); };
  return {
    exec, mediaReady,
    get mediaPending() { return mediaPending; },
    async waitForMedia(signal: AbortSignal) {
      // Only this caller stops waiting. Other tools still need the same manifest.
      signal.throwIfAborted();
      const cancelled = Promise.withResolvers<never>();
      const abort = () => cancelled.reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      try { await Promise.race([media.promise, cancelled.promise]); }
      finally { signal.removeEventListener("abort", abort); }
    },
    finish() { mediaReady(); exec.resolve(); },
  };
}

export class DesktopCloudService {
  private readonly native: NativeCloudAccess;
  private readonly accountClient?: AccountCloudClient;
  private sessionGeneration = 0;
  private refreshAfterCheck = false;
  private lastConfiguredUsageOwner: string;
  private connection: DesktopCloudState["connection"];
  private isAdmin = false;
  private lastError = "";
  private lastCheckedAt = 0;
  private permissionSnapshot: DesktopCloudPermissionSnapshot | null;
  private permissionFresh = false;
  private pendingDevice: DesktopObservedDevice | null = null;
  private confirmation: Promise<DesktopCloudState> | undefined;
  private permissionError = "";
  private permissionFailure: "denied" | "error" | undefined;
  private contextController: AbortController | undefined;
  private contextGeneration = 0;
  private round: Promise<DesktopCloudState> | undefined;
  private accessRefresh: ReturnType<typeof createAccessRefresh> | undefined;
  private channelReset: Promise<DesktopCloudState> | undefined;
  private readonly fetch: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly clock: DesktopCloudClock;
  private readonly controllers = new Set<AbortController>();
  private activation: Promise<DesktopCloudState> | undefined;
  private dependencyPreparation: Promise<DesktopCloudState> | undefined;
  private reconnection: Promise<DesktopCloudState> | undefined;
  private probe: Promise<DesktopCloudState> | undefined;
  private probeTimer: unknown | undefined;
  private lastPublished = "";
  private stopped = false;
  private recoveredInterruptedSwitch: boolean;
  private dependencyState: DesktopCloudDependencyState;
  private dependencyError = "";

  constructor(private readonly options: DesktopCloudServiceOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
    this.clock = options.clock ?? systemClock;
    const dependency = options.provisioner.dependencyStatus?.() ?? { state: "not_required" as const, error: "" };
    this.dependencyState = dependency.state;
    this.dependencyError = dependency.error;
    this.recoveredInterruptedSwitch = options.config.recoverInterruptedCloudEnrollmentSwitch();
    const configured = options.config.cloudConfiguration().managed;
    this.connection = this.recoveredInterruptedSwitch
      ? "error"
      : configured ? "connecting" : options.supported ? "not_configured" : "unsupported";
    if (this.recoveredInterruptedSwitch) {
      this.lastError = "上次 Enrollment 切换中断，旧绑定已清除，请重新导入或重试新 Enrollment";
      options.logger.warn("cloud_enrollment_interrupted_switch_cleared", {
        previous_removed: true,
      });
    }
    const cloud = options.config.cloudConfiguration();
    const cached = options.config.cloudPermissionSnapshot(this.activeServerUrl(cloud));
    this.permissionSnapshot = cached && this.cacheMatchesSession() && (cached.observed_device
      ? this.belongsToChannel(cached.observed_device) : this.activeMode() === "device") ? cached : null;
    this.lastConfiguredUsageOwner = this.usageOwner();
    if (options.account) this.accountClient = new AccountCloudClient(options.account, options.accountFetch ?? this.fetch);
    const deviceClient = options.accessClient ?? new DirectNativeCloudClient();
    this.native = new NativeCloudAccess({ config: options.config,
      client: { request: (...args) => (this.activeMode() === "account" ? this.accountClient! : deviceClient).request(...args) },
      logger: options.logger,
      llmConfigRoot: options.llmConfigRoot ?? join(process.cwd(), "config", "llm"),
      now: this.now, changed: value => {
        if (!this.refreshAfterCheck) return options.onManagedLlmCredentialChanged?.(value);
      } });
  }

  private activeMode(): "account" | "device" { return this.options.account?.sessionMode() ?? "device"; }
  private accountExpired(): boolean { return this.activeMode() === "account" && this.options.account!.isExpired(); }

  usageOwner(): string {
    if (this.activeMode() === "device") return "device";
    if (!this.cacheMatchesSession()) return "unattributed";
    const principal = this.permissionSnapshot?.observed_device;
    const observed = this.options.config.cloudObservedDevice();
    return principal && observed && this.belongsToChannel(principal) && sameObservedDevice(principal, observed)
      ? "account:" + observed.id : "unattributed";
  }

  private async refreshGateway(): Promise<void> {
    const generation = this.sessionGeneration;
    const owner = this.usageOwner();
    await this.options.onConfigured();
    if (generation === this.sessionGeneration) this.lastConfiguredUsageOwner = owner;
  }

  private activeServerUrl(cloud: ReturnType<DesktopConfigStore["cloudConfiguration"]>, mode = this.activeMode()): string {
    return mode === "account" ? this.options.account!.serverOrigin : companyServerUrl(cloud);
  }

  private cacheMatchesSession(): boolean {
    if (this.activeMode() === "device") return true;
    const account = this.options.account!;
    const token = !account.isExpired() && account.activeToken();
    return !!token && this.options.config.cloudCacheMatchesAccount(token);
  }

  private belongsToChannel(device: DesktopObservedDevice): boolean {
    return isAccountPrincipalKind(device.kind) === (this.activeMode() === "account")
      && device.server_url === this.activeServerUrl(this.options.config.cloudConfiguration());
  }

  select(path: string): DesktopCloudEnrollmentSelection {
    if (!this.options.supported) throw new Error(this.unsupportedMessage());
    return this.options.enrollments.select(path);
  }

  private nativeState(expired = this.accountExpired()) {
    const native = this.native.state();
    if (expired) Object.assign(native, { status: "denied", media: [], model_status: "unavailable", last_error: ACCOUNT_EXPIRED, verified_at: 0 });
    // A cleared cache is also "pending", even when there is no refresh to wait for.
    native.media_syncing = !!(this.channelReset || this.accessRefresh?.mediaPending);
    native.paused_media = native.media_syncing ? [] : this.options.config.companyMedia().filter(id => !native.media?.includes(id));
    return native;
  }

  state(): DesktopCloudState {
    const cloud = this.options.config.cloudConfiguration();
    const mode = this.activeMode();
    const account = mode === "account" ? this.options.account : undefined;
    const expired = account?.isExpired() ?? false;
    const profile = expired ? undefined : account?.cloudProfile?.();
    const webDestinations = expired ? [] : profile?.web_destinations;
    const switching = mode === "device" && cloud.switch_in_progress;
    const server = this.activeServerUrl(cloud, mode);
    const snapshot = this.activeSnapshot(mode, server, switching || expired);
    const observed = this.options.config.cloudObservedDevice();
    const native = this.nativeState(expired);
    if (mode === "account") native.is_admin = false;
    return {
      native_access: native,
      auth_mode: mode,
      account_expired: expired,
      ...(account ? { account_role: profile?.role ?? "member" } : {}),
      ...(profile?.avatar_id && { account_avatar_id: profile.avatar_id }),
      ...(webDestinations !== undefined ? { account_web_destinations: webDestinations } : {}),
      configured: cloud.managed && !switching,
      is_admin: mode === "device" && this.isAdmin,
      device_name: switching ? "" : cloud.device_name,
      device_id: switching ? "" : cloud.device_id,
      vpn_ip: switching ? "" : cloud.vpn_ip,
      connection: mode === "device" ? this.connection : native.status === "connected" ? "connected" :
        native.status === "offline" ? "offline" : this.permissionFailure || native.status === "error" || native.status === "denied" ? "error" : "connecting",
      last_error: mode === "device" ? this.lastError : native.last_error || this.permissionError,
      last_checked_at: this.lastCheckedAt,
      dependency_state: this.dependencyState,
      dependency_error: this.dependencyError,
      ...this.permissionState(snapshot),
      ...(expired && { permission_status: "denied" as const }),
      permission_error: expired ? ACCOUNT_EXPIRED : this.permissionError,
      device_context: {
        server_url: server,
        device: !switching && !expired && observed && this.belongsToChannel(observed) ? observed : null,
        pending_device: switching ? null : this.pendingDevice,
        skill_types: this.effectiveSkillTypes(snapshot, mode, switching || expired),
        server_capabilities: snapshot?.server_capabilities ?? null,
        erp_actions: snapshot?.erp_actions ?? null,
      },
    };
  }

  async execEnvironment(): Promise<Record<string, string>> {
    const generation = this.contextGeneration;
    const original = this.permissionSnapshot?.observed_device;
    const read = () => {
      if (this.stopped || this.pendingDevice || generation !== this.contextGeneration
        || this.options.config.cloudConfiguration().switch_in_progress) return {};
      const owner = this.permissionSnapshot?.observed_device;
      if (!owner) return undefined;
      if (!this.belongsToChannel(owner) || !this.cacheMatchesSession()
        || (original && !sameObservedDevice(original, owner))) return {};
      return this.native.execEnvironment(owner);
    };
    const cached = read();
    if (cached) return cached;
    // A first command only needs the exec credentials, not model downloads or profile refresh.
    if (!this.accessRefresh) return {};
    await this.accessRefresh.exec.promise;
    return read() ?? {};
  }

  confirmPersonalMedia(id: MediaSourceId): DesktopCloudState {
    // A refresh or recovery invalidates consent from a previously open dialog.
    if (this.nativeState().paused_media?.includes(id)) {
      this.options.config.confirmPersonalMedia(id);
    }
    return this.publishState();
  }

  async mediaCredentials(kind: MediaKind, provider: string, model: string, signal: AbortSignal, resume?: string | null) {
    signal.throwIfAborted();
    const config = this.options.config;
    const target = mediaTarget(kind, provider, model);
    if (!target) throw new Error("Unsupported media model");
    if (resume !== undefined && kind !== "video") throw new Error("Invalid resume request");
    if (resume && !/^(cloud|local):[a-f0-9]{64}$/u.test(resume)) throw new Error("Invalid task binding");
    // Never carry a request from the old Gateway across an account switch.
    if (this.channelReset || config.cloudConfiguration().switch_in_progress) {
      throw new NativeIdentityChanged("公司身份正在切换，请稍后重试。");
    }
    // Only a bound personal video poll is independent of the company manifest.
    if (!resume?.startsWith("local:") && this.accessRefresh?.mediaPending) {
      const generation = this.contextGeneration;
      await this.accessRefresh.waitForMedia(signal);
      signal.throwIfAborted();
      if (generation !== this.contextGeneration) throw new NativeIdentityChanged("公司身份已变更，请重试。");
    }
    const access = this.nativeState();
    const selected = access.media?.includes(target.id) ? "cloud" : access.paused_media?.includes(target.id) ? "paused" : "local";
    if (resume === null && selected !== "local") throw new Error("找不到视频任务原始凭据来源，请检查提交任务的工作目录。");
    const source = resume ? (resume.startsWith("cloud:") ? "cloud" : "local") : selected;
    if (source === "paused") {
      throw new Error("公司密钥暂不可用，已暂停生成。请刷新「账号与云端」，或在「模型与额度」确认改用个人密钥。");
    }
    if (source === "local") {
      if (target.kind === "image") {
        const apiKey = config.personalImageKey(target.provider);
        if (!apiKey) throw new Error("未找到可用的图片密钥。请刷新「账号与云端」或在「模型与额度」添加对应的个人密钥。");
        return { apiKey, source };
      }
      const personal = config.bailianCredentials();
      if (!personal.apiKey || !personal.workspaceId) throw new Error("请在「模型与额度」添加个人百炼密钥和业务空间 ID。");
      const binding = videoBinding(personal.workspaceId);
      if (resume && resume !== binding) throw new Error("请恢复提交任务时使用的个人百炼业务空间。");
      return { ...personal, binding };
    }
    const generation = this.sessionGeneration;
    const owner = this.permissionSnapshot?.observed_device;
    const valid = () => owner && !this.stopped && !this.pendingDevice && generation === this.sessionGeneration
      && this.belongsToChannel(owner) && this.cacheMatchesSession() && !config.cloudConfiguration().switch_in_progress;
    if (!owner || !valid()) throw new Error("请先连接公司并验证当前身份。");
    const result = await this.native.mediaCredential(target, owner, signal);
    if (!valid() || (!resume && !config.companyMedia().includes(target.id))) throw new NativeIdentityChanged("媒体凭据来源已变更，请重试。");
    if (kind === "image") return { apiKey: result.apiKey, source };
    const binding = videoBinding(result.workspaceId, owner);
    if (resume && resume !== binding) throw new Error("请使用提交任务时的公司身份和百炼业务空间。");
    return { ...result, binding };
  }

  allowedSkillTypes(): readonly string[] {
    const cloud = this.options.config.cloudConfiguration();
    const mode = this.activeMode();
    const blocked = mode === "account" ? this.options.account!.isExpired() : cloud.switch_in_progress;
    return this.effectiveSkillTypes(this.activeSnapshot(mode, this.activeServerUrl(cloud, mode), blocked), mode, blocked);
  }

  /** Ids of every Skill type the server has registered, from the snapshot that grants the active channel's skills. */
  knownSkillTypes(): readonly string[] | undefined {
    const cloud = this.options.config.cloudConfiguration();
    const mode = this.activeMode();
    const blocked = mode === "account" ? this.options.account!.isExpired() : cloud.switch_in_progress;
    return this.activeSnapshot(mode, this.activeServerUrl(cloud, mode), blocked)?.skill_type_catalog?.map(entry => entry.id);
  }

  private notifySkillPermissions(): Promise<void> | void {
    return this.options.onPermissionChanged?.(this.allowedSkillTypes(), this.knownSkillTypes());
  }

  private activeSnapshot(mode: "account" | "device", server: string, blocked: boolean): DesktopCloudPermissionSnapshot | null {
    const snapshot = this.permissionSnapshot;
    if (blocked || !snapshot) return null;
    const principal = snapshot.observed_device;
    if (!principal) return mode === "device" ? snapshot : null;
    return principal.server_url === server && isAccountPrincipalKind(principal.kind) === (mode === "account") ? snapshot : null;
  }

  private effectiveSkillTypes(snapshot: DesktopCloudPermissionSnapshot | null, mode: "account" | "device", blocked: boolean): string[] {
    if (blocked) return [];
    if (snapshot) return [...snapshot.allowed_skill_types];
    if (mode === "account" || this.permissionFailure === "denied" || this.options.config.cloudPermissionChecked()) return [];
    return ["default"];
  }

  async destinationUrl(destination: DesktopCloudDestination): Promise<string> {
    const state = this.state();
    const accountMode = state.auth_mode === "account";
    if (accountMode && state.account_expired) throw new Error(ACCOUNT_EXPIRED);
    if (!accountMode && destination === "admin_dashboard") return this.adminDashboardUrl();
    if (!accountMode && destination === "erp_dashboard") return this.erpDashboardUrl();
    return resolveCloudDestinationUrl({
      destination,
      configured: accountMode || Boolean(state.device_context?.device),
      connection: state.native_access?.status === "connected" ? "connected" : "offline",
      dataServerUrl: state.device_context?.server_url ?? "",
      desktopFeatures: state.desktop_features,
      allowedDestinations: accountMode ? state.account_web_destinations : undefined,
      isAdmin: accountMode ? state.account_role === "admin" : Boolean(state.native_access?.is_admin || state.is_admin),
    });
  }

  async erpDashboardUrl(): Promise<string> {
    if (this.activeMode() === "account") throw new Error(DEVICE_PORTAL_ONLY);
    if (!this.state().desktop_features.some(name => name === "erp_dashboard" || name === "*")) {
      throw new Error("当前设备没有 FBA ERP 访问权限");
    }
    return this.adminDashboardUrl("erp");
  }

  async adminDashboardUrl(destination: "admin" | "erp" = "admin"): Promise<string> {
    if (this.activeMode() === "account") throw new Error(DEVICE_PORTAL_ONLY);
    try { return await this.native.handoff(destination); }
    finally { this.publishState(); }
  }

  private validatePrincipal(payload: Record<string, unknown>, target: ManagedCloudProbeTarget): void {
    const kind = target.apiToken.startsWith("lxe_identity_") ? "system_administrator" : "managed_device";
    if (payload.principal_kind !== kind || payload.principal_id !== target.deviceId
      || payload.registration_status !== "active"
      || (payload.management_role !== "member" && payload.management_role !== "administrator")
      || !Number.isSafeInteger(payload.management_version) || Number(payload.management_version) < 1) {
      throw new Error("Invalid server principal identity or management role");
    }
  }

  start(): Promise<DesktopCloudState> {
    this.stopped = false;
    if (this.probeTimer === undefined) {
      this.probeTimer = this.clock.setInterval(() => {
        void this.check();
      }, Math.max(1, Math.trunc(this.options.probeIntervalMs ?? 60_000)));
    }
    if (this.recoveredInterruptedSwitch) {
      this.recoveredInterruptedSwitch = false;
      return Promise.resolve(this.setConnection("error", this.lastError));
    }
    const observed = this.options.config.cloudObservedDevice();
    const owner = this.options.config.managedLlmOwner();
    if (this.accountExpired() || (observed && !this.belongsToChannel(observed))
      || (owner && !this.belongsToChannel(owner))
      || ((owner || observed) && !this.cacheMatchesSession())
      || (owner && observed && !sameObservedDevice(owner, observed))
      || (this.activeMode() === "account" && !this.permissionSnapshot && this.options.config.cloudPermissionSnapshot())) {
      return this.resetChannel(false);
    }
    return this.check();
  }

  handleAccountChanged(): Promise<DesktopCloudState> { return this.resetChannel(true); }

  refreshAccountState(): void { this.publishState(); }

  private resetChannel(refreshEnvironment: boolean): Promise<DesktopCloudState> {
    // Mark the transition before clearing anything: even synchronous callbacks
    // from the old Gateway must see the barrier, not an empty media manifest.
    const done = Promise.withResolvers<DesktopCloudState>();
    const reset = done.promise.finally(() => { if (this.channelReset === reset) this.channelReset = undefined; });
    this.channelReset = reset;
    done.resolve(this.resetChannelOnce(refreshEnvironment));
    return reset;
  }

  private async resetChannelOnce(refreshEnvironment: boolean): Promise<DesktopCloudState> {
    const generation = ++this.sessionGeneration;
    this.refreshAfterCheck = refreshEnvironment && this.activeMode() === "account" && !this.options.account!.isExpired();
    this.cancelContext();
    for (const controller of this.controllers) controller.abort();
    this.round = undefined;
    this.probe = undefined;
    this.confirmation = undefined;
    this.pendingDevice = null;
    this.permissionSnapshot = null;
    this.permissionFresh = false;
    this.permissionError = "";
    this.permissionFailure = undefined;
    this.isAdmin = false;
    this.connection = "connecting";
    this.lastError = "";
    this.options.config.clearCloudPermissionSnapshot(true);
    const cleared = Promise.allSettled([this.native.clear(), this.options.onPermissionChanged?.([])]);
    const current = () => generation === this.sessionGeneration && !this.stopped;
    this.publishState();
    const notifications = await cleared;
    if (!current()) return this.state();
    try {
      if (this.refreshAfterCheck) await this.options.onChannelSwitching?.();
      if (this.activation) await this.activation.catch(() => undefined);
      if (!current()) return this.state();
      try {
        if (refreshEnvironment && !this.refreshAfterCheck) await this.refreshGateway();
      } finally {
        if (current()) {
          this.channelReset = undefined;
          await this.check();
        }
      }
    } finally {
      if (current() && this.refreshAfterCheck) {
        this.refreshAfterCheck = false;
        await this.refreshGateway();
      }
    }
    for (const notification of notifications) {
      if (notification.status === "rejected") throw notification.reason;
    }
    return this.state();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.refreshAfterCheck = false;
    this.cancelContext();
    if (this.probeTimer !== undefined) this.clock.clearInterval(this.probeTimer);
    this.probeTimer = undefined;
    for (const controller of this.controllers) controller.abort(new Error("cloud service stopped"));
    const probe = this.probe;
    await Promise.allSettled([probe, this.round, this.channelReset, this.confirmation].filter(Boolean));
  }

  async clearModelCache(): Promise<DesktopCloudState> {
    this.cancelContext();
    await this.native.clear();
    return this.publishState();
  }

  check(): Promise<DesktopCloudState> {
    return this.checkConnection(false);
  }

  retry(): Promise<DesktopCloudState> {
    if (this.channelReset) return this.channelReset;
    if (this.activeMode() === "account" || !this.options.provisioner.reconnect) return this.checkConnection(true);
    if (this.reconnection) return this.reconnection;
    let tracked: Promise<DesktopCloudState>;
    tracked = this.reconnectOnce().finally(() => {
      if (this.reconnection === tracked) this.reconnection = undefined;
    });
    this.reconnection = tracked;
    return tracked;
  }

  prepareDependencies(): Promise<DesktopCloudState> {
    if (!this.options.provisioner.prepareDependencies) return Promise.resolve(this.state());
    if (this.dependencyPreparation) return this.dependencyPreparation;
    let tracked: Promise<DesktopCloudState>;
    tracked = this.options.provisioner.prepareDependencies((status) => {
      this.setDependencyStatus(status);
    }).then((status) => {
      this.setDependencyStatus(status);
      return this.state();
    }).finally(() => {
      if (this.dependencyPreparation === tracked) this.dependencyPreparation = undefined;
    });
    this.dependencyPreparation = tracked;
    return tracked;
  }

  activate(input: DesktopCloudActivationInput): Promise<DesktopCloudState> {
    if (this.activeMode() === "account") return Promise.reject(new Error(DEVICE_PORTAL_ONLY));
    if (this.activation) return this.activation;
    this.cancelContext();
    this.pendingDevice = null;
    const previousProbe = this.confirmation ?? this.round ?? this.probe;
    let tracked: Promise<DesktopCloudState>;
    tracked = Promise.resolve().then(async () => {
      if (previousProbe) await previousProbe.catch(() => undefined);
      if (this.activeMode() !== "device") throw new Error(DEVICE_PORTAL_ONLY);
      await this.activateOnce(input);
      return this.state();
    }).finally(() => {
      if (this.activation === tracked) this.activation = undefined;
    });
    this.activation = tracked;
    return tracked;
  }

  private cancelContext(keepExecCache = false): void {
    this.native.cancel(keepExecCache);
    this.accessRefresh?.finish();
    this.accessRefresh = undefined;
    this.contextGeneration += 1;
    this.contextController?.abort();
    this.contextController = undefined;
  }

  private checkConnection(showProgress: boolean): Promise<DesktopCloudState> {
    if (this.channelReset) return this.channelReset;
    if (this.activation) return this.activation;
    if (this.confirmation) return this.confirmation;
    if (this.round) return this.round;
    if (this.accountExpired()) return Promise.resolve(this.publishState());
    const identity = this.activeMode() === "device"
      ? this.checkIdentityConnection(showProgress)
      : this.options.account?.refreshProfile?.();
    const tracked = Promise.allSettled([identity, this.syncSkillPermission()])
      .then(() => this.publishState()).finally(() => { if (this.round === tracked) this.round = undefined; });
    this.round = tracked;
    return tracked;
  }

  confirmDevice(): Promise<DesktopCloudState> {
    if (this.confirmation) return this.confirmation;
    if (this.activeMode() === "account" || this.activation || this.options.config.cloudConfiguration().managed || !this.pendingDevice) return Promise.resolve(this.state());
    const session = this.sessionGeneration;
    const expected = { ...this.pendingDevice };
    this.cancelContext();
    const previous = this.round;
    const work = Promise.resolve().then(async () => {
      if (previous) await previous;
      if (session === this.sessionGeneration && !this.stopped && !this.activation && !this.options.config.cloudConfiguration().managed) await this.syncSkillPermission(expected);
      return this.state();
    }).finally(() => { if (this.confirmation === work) this.confirmation = undefined; });
    this.confirmation = work;
    return work;
  }

  private async syncSkillPermission(confirmedDevice?: DesktopObservedDevice): Promise<void> {
    const cloud = this.options.config.cloudConfiguration();
    const accountMode = this.activeMode() === "account";
    const token = accountMode ? this.options.account!.activeToken() : undefined;
    const serverUrl = this.activeServerUrl(cloud);
    if (this.stopped || !serverUrl || cloud.switch_in_progress) return;
    const hadPausedMedia = this.nativeState().paused_media?.length;
    this.cancelContext(!confirmedDevice && !this.refreshAfterCheck && this.cacheMatchesSession());
    const refresh = createAccessRefresh();
    this.accessRefresh = refresh;
    const generation = this.contextGeneration;
    const controller = new AbortController();
    this.contextController = controller;
    const current = () => {
      const latest = this.options.config.cloudConfiguration();
      return (this.activeMode() === "account") === accountMode && (!accountMode || this.options.account!.activeToken() === token)
        && !this.stopped && generation === this.contextGeneration && !latest.switch_in_progress
        && latest.managed === cloud.managed && latest.device_id === cloud.device_id && latest.vpn_ip === cloud.vpn_ip
        && latest.data_server_url === cloud.data_server_url;
    };
    try {
      if (hadPausedMedia) this.publishState();
      const client = accountMode ? this.accountClient : this.options.contextClient;
      if (!client) throw new CloudContextError("Device permission CLI is not configured", "cloud_context_unavailable");
      const value = await client.query(serverUrl, controller.signal);
      if (!current()) return;
      const enrolled = !accountMode && cloud.managed;
      const next = parseDeviceContext(value, enrolled ? cloud.device_id : undefined, enrolled ? cloud.vpn_ip : undefined, Math.floor(this.now() / 1_000));
      const observed = { ...next.observed_device!, server_url: serverUrl };
      if (isAccountPrincipalKind(observed.kind) !== accountMode) throw new NativeIdentityChanged("Unexpected principal kind for cloud channel");
      next.observed_device = observed;
      const previousDevice = this.options.config.cloudObservedDevice();
      if (!accountMode && !cloud.managed && (this.pendingDevice || (previousDevice && this.belongsToChannel(previousDevice) && !sameObservedDevice(previousDevice, observed)))) {
        if (!confirmedDevice || !sameObservedDevice(confirmedDevice, observed)) {
          this.pendingDevice = observed;
          throw new Error("Device context identity mismatch");
        }
      }
      if (accountMode && previousDevice && !sameObservedDevice(previousDevice, observed)) {
        this.permissionSnapshot = null;
        this.options.config.clearCloudPermissionSnapshot(true);
        await Promise.all([this.native.clear(), this.options.onPermissionChanged?.([])]);
        if (!current()) return;
      }
      // Invalidate immediately if the new context removes grants, even before the next manifest.
      if (this.permissionSnapshot?.server_capabilities?.some(name => !next.server_capabilities?.includes(name))) {
        this.native.clearExecEnvironment();
      }
      await this.acceptPermission(next, accountMode && token ? token : undefined);
      if (!current()) return;
      this.pendingDevice = null;
      this.permissionError = "";
      this.permissionFailure = undefined;
      const switching = this.refreshAfterCheck;
      if (switching) {
        this.refreshAfterCheck = false;
        await this.refreshGateway();
        if (!current()) return;
      }
      await this.native.sync(observed, switching, { media: refresh.mediaReady, exec: refresh.exec.resolve });
      if (!current()) return;
    } catch (error) {
      if (!current()) return;
      this.permissionFresh = false;
      this.permissionError = contextDiagnostic(error instanceof Error ? error.message : String(error));
      const failure = error instanceof Error && error.message === "Device context identity mismatch"
        ? new NativeIdentityChanged(error.message) : error;
      const denied = (error instanceof CloudContextError && [401, 403].includes(error.httpStatus ?? 0))
        || isNativeIdentityFailure(failure);
      const temporary = error instanceof CloudContextError && (
        error.code === "cloud_connection_failed" || error.code === "cloud_context_timeout"
        || (error.httpStatus !== undefined && error.httpStatus >= 500));
      this.permissionFailure = denied ? "denied" : temporary ? undefined : "error";
      if (denied) {
        this.permissionSnapshot = null;
        this.options.config.clearCloudPermissionSnapshot();
      }
      // Revoke before waiting for callbacks to update the running Gateway.
      const failed = this.native.failed(failure);
      refresh.finish();
      if (denied) await Promise.all([failed, this.notifySkillPermissions()]);
      else await failed;
      if (!current()) return;
      this.options.logger.warn("cloud_skill_permission_failed", { observed_error: this.permissionError });
    } finally {
      refresh.finish();
      if (this.accessRefresh === refresh) this.accessRefresh = undefined;
      if (current()) {
        this.contextController = undefined;
        this.publishState();
        if (accountMode && !this.refreshAfterCheck && this.usageOwner() !== this.lastConfiguredUsageOwner) {
          try { await this.refreshGateway(); }
          catch (error) { this.options.logger.error("cloud_gateway_refresh_failed", { error }); }
        }
      }
    }
  }

  private checkIdentityConnection(showProgress: boolean): Promise<DesktopCloudState> {
    if (this.activation) return this.activation;
    if (this.probe) return this.probe;
    const legacy = this.options.config.cloudLegacyIdentityCredential();
    if (legacy) {
      const generation = this.sessionGeneration;
      // Defer execution until this.probe is assigned, including synchronous status callbacks.
      let tracked: Promise<DesktopCloudState>;
      tracked = Promise.resolve().then(() => generation === this.sessionGeneration ? this.migrateIdentity(legacy) : this.state()).finally(() => {
        if (this.probe === tracked) this.probe = undefined;
      });
      this.probe = tracked;
      return tracked;
    }
    if (!this.options.supported && !this.options.config.cloudConfiguration().managed) {
      return Promise.resolve(this.setConnection("unsupported", ""));
    }
    const target = this.probeTarget();
    if (!target) {
      if (this.options.config.cloudConfiguration().managed) {
        return Promise.resolve(this.setConnection("error", "设备身份凭据缺失或格式不受支持，请联系管理员恢复身份"));
      }
      return Promise.resolve(this.setConnection("not_configured", ""));
    }
    if (showProgress) this.setConnection("connecting", "");
    const probeId = randomUUID();
    const logger = this.options.logger.child({
      probe_id: probeId,
      probe_kind: "identity",
      ...(target.source === "managed" && target.deviceId ? { device_id: target.deviceId } : {}),
      ...(target.source === "managed" && target.vpnIp ? { vpn_ip: target.vpnIp } : {}),
    });
    let tracked: Promise<DesktopCloudState>;
    tracked = this.probeStatus(target, logger).finally(() => {
      if (this.probe === tracked) this.probe = undefined;
    });
    this.probe = tracked;
    return tracked;
  }

  private async migrateIdentity(legacy: string): Promise<DesktopCloudState> {
    const generation = this.sessionGeneration;
    if (this.activeMode() !== "device") return this.state();
    this.setConnection("migrating", "");
    try {
      const cloud = this.options.config.cloudConfiguration();
      const candidate = this.options.config.cloudMigrationCandidate(legacy);
      const machine = resolveMachineIdentity(join(this.options.dataRoot, "db", "machine_identity.json"));
      const base = `${cloud.data_server_url.replace(/\/+$/u, "")}/api/v1/agent-data/identity/migration`;
      const post = (action: string, token: string, extra: Record<string, string> = {}) => this.request(`${base}/${action}`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ machine_id: machine.machine_id, ...extra }), cache: "no-store",
      });
      const result = async (response: Response): Promise<string> => {
        if (!response.ok) {
          const prefix = response.status === 404 ? "公司云端尚未支持自动身份迁移" : "设备身份迁移失败";
          const parsed = parseCloudError(await response.text().catch(() => ""), [legacy, candidate, cloud.data_server_url]);
          throw new CloudHttpError(parsed, response.status, `${prefix}（HTTP ${response.status}）：${parsed.diagnostic}`);
        }
        const body = objectValue(await response.json());
        if (!body || body.device_id !== cloud.device_id || body.machine_id !== machine.machine_id
          || !["pending", "prepared", "completed", "error"].includes(String(body.state))) {
          throw new Error("身份迁移响应与当前设备不一致");
        }
        if (body.state === "error") throw new Error(`设备身份迁移异常：${String(body.error_code)}`);
        return String(body.state);
      };
      // A persisted candidate may already be active when the last confirmation response was lost.
      const status = await post("status", candidate);
      let state = status.status === 401
        ? await result(await post("prepare", legacy, { candidate_token: candidate }))
        : await result(status);
      if (state === "prepared") state = await result(await post("confirm", candidate));
      if (state !== "completed") throw new Error("身份迁移尚未完成，将自动重试");
      if (generation !== this.sessionGeneration) return this.state();
      this.options.config.completeCloudIdentityMigration(legacy, candidate);
      this.options.logger.info("cloud_identity_migration_completed", { device_id: cloud.device_id });
      const target = this.probeTarget();
      if (!target) throw new Error("迁移后的设备身份未能读取");
      return await this.probeStatus(target, this.options.logger);
    } catch (error) {
      if (generation !== this.sessionGeneration) return this.state();
      const message = error instanceof CloudHttpError ? error.message : this.diagnosticError(error);
      this.options.logger.warn("cloud_identity_migration_failed", {
        observed_error: error instanceof CloudHttpError ? error.detail.diagnostic : message,
        ...(error instanceof CloudHttpError ? { http_status: error.httpStatus, error_code: error.detail.code } : {}),
      });
      return this.setConnection("error", limitCloudText(`身份迁移未完成，将自动重试。${message}`, 300), true);
    }
  }

  private async activateOnce(input: DesktopCloudActivationInput): Promise<DesktopCloudState> {
    if (!this.options.supported) throw new Error(this.unsupportedMessage());
    const activationId = randomUUID();
    const startedAt = this.now();
    let logger = this.options.logger.child({ activation_id: activationId });
    let stage = "decrypt_enrollment";
    logger.info("cloud_enrollment_activation_started");
    this.setConnection("provisioning", "");
    let configured = false;
    let switchStarted = false;
    let previousRemoved = false;
    const generation = this.sessionGeneration;
    const previousPermission = this.permissionSnapshot;
    const previousManagedLlmCredential = this.options.config.managedLlmCredential();
    try {
      const payload = this.options.enrollments.decrypt(input.enrollment_id, input.password);
      if (payload.existing_tunnel) {
        const state = await this.activateExistingEnrollment(payload);
        this.options.enrollments.complete(input.enrollment_id);
        configured = true;
        return state;
      }
      if (payload.enrollment_version !== 5) throw new Error("此设备文件使用旧版业务凭据，请在管理后台换发接入凭据后导入");
      const vpnIp = payload.wireguard.address.replace(/\/32$/u, "");
      logger = logger.child({ device_id: payload.device.id, vpn_ip: vpnIp });
      logger.info("cloud_enrollment_decrypted", {
        duration_ms: Math.max(0, this.now() - startedAt),
      });
      const dependency = this.options.provisioner.dependencyStatus?.();
      if (dependency && dependency.state !== "ready" && dependency.state !== "not_required") {
        this.setDependencyStatus(dependency);
        throw new Error("请先安装 Homebrew 和 wireguard-tools");
      }
      const previousWireGuard = this.options.config.cloudWireGuardConfiguration();
      if (this.options.config.cloudConfiguration().managed) {
        stage = "begin_destructive_switch";
        this.options.config.beginCloudEnrollmentSwitch();
        switchStarted = true;
        this.permissionSnapshot = null;
        this.permissionFresh = false;
        this.setConnection("provisioning", "");
        await this.notifySkillPermissions();
        await this.options.onManagedLlmCredentialChanged?.(null);
        await this.options.onConfigured();
      }
      stage = "wireguard_provision";
      await this.options.provisioner.provision(payload, activationId, previousWireGuard);
      if (switchStarted) previousRemoved = true;
      stage = "persist_configuration";
      this.options.config.saveCloudEnrollment({
        deviceId: payload.device.id,
        deviceName: payload.device.name,
        vpnIp,
        dataServerUrl: payload.data_server.url,
        tunnelName: "lxe-agent",
        apiKey: payload.data_server.api_token,
        wireGuard: wireGuardTunnelFromEnrollment(payload),
      });
      const wasDestructiveSwitch = switchStarted;
      switchStarted = false;
      configured = true;
      this.permissionSnapshot = null;
      this.permissionFresh = false;
      if (!wasDestructiveSwitch || this.allowedSkillTypes().length) await this.notifySkillPermissions();
      this.options.enrollments.complete(input.enrollment_id);
      this.setConnection("connecting", "");
      stage = "activate_device";
      return await this.verifyActivation(
        {
          source: "managed",
          dataServerUrl: payload.data_server.url,
          apiToken: payload.data_server.api_token,
          deviceId: payload.device.id,
          deviceName: payload.device.name,
          vpnIp,
        },
        logger,
        { deviceId: payload.device.id, deviceName: payload.device.name, vpnIp },
      );
    } catch (error) {
      previousRemoved ||= switchStarted && previousEnrollmentRemoved(error);
      if (switchStarted) {
        try {
          if (previousRemoved) {
            this.options.config.clearCloudEnrollment();
            this.permissionSnapshot = null;
            this.permissionFresh = false;
          } else {
            this.options.config.abortCloudEnrollmentSwitch();
            if (generation === this.sessionGeneration) {
              this.permissionSnapshot = previousPermission;
              this.permissionFresh = false;
              await this.notifySkillPermissions();
              await this.options.onManagedLlmCredentialChanged?.(previousManagedLlmCredential);
            }
          }
          await this.options.onConfigured();
        } catch (recoveryError) {
          logger.error("cloud_enrollment_switch_recovery_failed", {
            previous_removed: previousRemoved,
            observed_error: this.diagnosticError(recoveryError),
          });
        }
      }
      logger.error("cloud_device_activation_failed", {
        failed_stage: stage,
        previous_removed: previousRemoved,
        duration_ms: Math.max(0, this.now() - startedAt),
        observed_error: this.diagnosticError(error),
      });
      const publicError = this.publicError(error);
      this.setConnection(
        "error",
        previousRemoved ? `旧绑定已移除；${publicError}`.slice(0, 300) : publicError,
      );
      throw new Error(this.lastError);
    } finally {
      if (configured && generation === this.sessionGeneration && !this.stopped) {
        await this.syncSkillPermission();
        if (generation === this.sessionGeneration && !this.stopped) await this.options.onConfigured();
      }
    }
  }

  private async activateExistingEnrollment(payload: import("./rules/cloud-enrollment").ExistingCloudEnrollmentPayload): Promise<DesktopCloudState> {
    const target: ManagedCloudProbeTarget = { source: "managed", dataServerUrl: payload.data_server.url,
      apiToken: payload.data_server.api_token, deviceId: payload.device.id, deviceName: payload.device.name,
      vpnIp: payload.wireguard.address.replace(/\/32$/u, "") };
    const machine = resolveMachineIdentity(join(this.options.dataRoot, "db", "machine_identity.json"));
    const response = await this.request(`${target.dataServerUrl}/api/v1/agent-data/identity/activate`, {
      method: "POST", headers: { authorization: `Bearer ${target.apiToken}`, "content-type": "application/json" },
      body: JSON.stringify({ machine_id: machine.machine_id, hostname: hostname() }),
    });
    if (!response.ok) throw new Error(this.diagnosticError(new Error(`Identity activation HTTP ${response.status}: ${await response.text()}`), target));
    const result = objectValue(await response.json());
    if (!result) throw new Error("Invalid identity activation response");
    this.validatePrincipal(result, target);
    if (result.machine_id !== machine.machine_id || result.wireguard_ip !== target.vpnIp) throw new Error("Identity binding mismatch");
    const previous = this.options.config.cloudConfiguration();
    const tunnel = previous.vpn_ip === target.vpnIp ? this.options.config.cloudWireGuardConfiguration() : null;
    this.options.config.saveCloudEnrollment({ deviceId: target.deviceId, deviceName: String(result.display_name),
      vpnIp: target.vpnIp, dataServerUrl: target.dataServerUrl, apiKey: target.apiToken,
      tunnelName: tunnel?.tunnel_name ?? "", ...(tunnel ? { wireGuard: tunnel } : {}) });
    this.permissionSnapshot = null;
    this.permissionFresh = false;
    await this.notifySkillPermissions();
    return this.setConnection("connected", "", true, result.management_role === "administrator");
  }

  private async probeStatus(
    target: CloudProbeTarget,
    logger: Logger,
  ): Promise<DesktopCloudState> {
    const startedAt = this.now();
    const generation = this.sessionGeneration;
    const statusPath = "identity";
    let response: Response;
    try {
      response = await this.request(
        `${target.dataServerUrl.replace(/\/+$/u, "")}/api/v1/agent-data/${statusPath}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${target.apiToken}`,
            "x-lxe-permission-contract": "2",
          },
          cache: "no-store",
        },
      );
    } catch (error) {
      if (generation !== this.sessionGeneration) return this.state();
      logger.warn("cloud_status_check_failed", {
        duration_ms: Math.max(0, this.now() - startedAt),
        connection: "offline",
        observed_error: this.diagnosticError(error, target),
      });
      return this.setConnection(
        "offline",
        "公司网络暂不可用，Agent 将自动重试",
        true,
      );
    }
    if (generation !== this.sessionGeneration) return this.state();
    if (!response.ok) {
      return this.httpFailure(response, "status", logger, startedAt, target);
    }
    const payload = objectValue(await response.json().catch(() => undefined));
    if (generation !== this.sessionGeneration) return this.state();
    if (!payload || payload.status !== "ok" || typeof payload.activation_required !== "boolean") {
      return this.invalidCloudResponse(logger, startedAt, "invalid device status response");
    }
    const identity = this.responseIdentity(payload);
    if (!identity) {
      return this.invalidCloudResponse(logger, startedAt, "invalid device identity response");
    }
    const expectedIdentity = {
      deviceId: target.deviceId,
      deviceName: target.deviceName,
      vpnIp: target.vpnIp,
    };
    if (!this.targetIdentityMatches(identity, expectedIdentity)) {
      return this.invalidCloudResponse(logger, startedAt, "device identity mismatch");
    }
    if (payload.activation_required) {
      logger.info("cloud_status_activation_required", {
        duration_ms: Math.max(0, this.now() - startedAt),
      });
      return this.verifyActivation(target, logger, identity);
    }
    const machineIdentity = resolveMachineIdentity(join(this.options.dataRoot, "db", "machine_identity.json"));
    if (String(payload.machine_id ?? "") !== machineIdentity.machine_id) {
      return this.invalidCloudResponse(logger, startedAt, "machine identity mismatch");
    }
    try {
      this.validatePrincipal(payload, target);
    } catch (error) {
      return this.invalidCloudResponse(
        logger,
        startedAt,
        error instanceof Error ? error.message : String(error),
      );
    }
    logger.info("cloud_status_check_completed", {
      duration_ms: Math.max(0, this.now() - startedAt),
      http_status: response.status,
      connection: "connected",
    });
    return this.setConnection("connected", "", true, payload.management_role === "administrator");
  }

  private async verifyActivation(
    target: ManagedCloudProbeTarget,
    logger: Logger,
    expectedIdentity: CloudDeviceIdentity,
  ): Promise<DesktopCloudState> {
    const startedAt = this.now();
    const generation = this.sessionGeneration;
    const identity = resolveMachineIdentity(join(this.options.dataRoot, "db", "machine_identity.json"));
    let response: Response;
    try {
      response = await this.request(
        `${target.dataServerUrl.replace(/\/+$/u, "")}/api/v1/agent-data/identity/activate`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${target.apiToken}`,
            "content-type": "application/json",
            "x-lxe-permission-contract": "2",
          },
          body: JSON.stringify({ machine_id: identity.machine_id, hostname: hostname() }),
        },
      );
    } catch (error) {
      if (generation !== this.sessionGeneration) return this.state();
      logger.warn("cloud_device_activation_failed", {
        failed_stage: "activate_device",
        duration_ms: Math.max(0, this.now() - startedAt),
        connection: "offline",
        observed_error: this.diagnosticError(error, target),
      });
      return this.setConnection(
        "offline",
        "公司网络暂不可用，Agent 将自动重试",
        true,
      );
    }
    if (generation !== this.sessionGeneration) return this.state();
    if (!response.ok) {
      return this.httpFailure(response, "activation", logger, startedAt, target);
    }
    const payload = objectValue(await response.json().catch(() => undefined));
    if (generation !== this.sessionGeneration) return this.state();
    const responseIdentity = payload ? this.responseIdentity(payload) : undefined;
    if (!payload || payload.status !== "ok" || !responseIdentity
      || !this.targetIdentityMatches(responseIdentity, expectedIdentity)
      || String(payload.machine_id ?? "") !== identity.machine_id) {
      return this.invalidCloudResponse(logger, startedAt, "activation identity mismatch");
    }
    try {
      this.validatePrincipal(payload, target);
    } catch (error) {
      return this.invalidCloudResponse(
        logger,
        startedAt,
        error instanceof Error ? error.message : String(error),
      );
    }
    logger.info("cloud_device_activation_completed", {
      duration_ms: Math.max(0, this.now() - startedAt),
      http_status: response.status,
      connection: "connected",
    });
    return this.setConnection("connected", "", true, payload.management_role === "administrator");
  }

  private probeTarget(): CloudProbeTarget | undefined {
    const cloud = this.options.config.cloudConfiguration();
    if (!cloud.managed || cloud.switch_in_progress || !cloud.api_key_configured) return undefined;
    const apiToken = this.options.config.cloudIdentityCredential();
    if (!apiToken) return undefined;
    return {
      source: "managed",
      dataServerUrl: cloud.data_server_url,
      apiToken,
      deviceId: cloud.device_id,
      deviceName: cloud.device_name,
      vpnIp: cloud.vpn_ip,
    };
  }

  private responseIdentity(payload: Record<string, unknown>): CloudDeviceIdentity | undefined {
    const deviceId = typeof payload.device_id === "string" ? payload.device_id.trim() : "";
    const deviceName = typeof payload.display_name === "string" ? payload.display_name.trim() : "";
    const vpnIp = typeof payload.wireguard_ip === "string" ? payload.wireguard_ip.trim() : "";
    return deviceId && deviceName && vpnIp ? { deviceId, deviceName, vpnIp } : undefined;
  }

  private targetIdentityMatches(
    left: CloudDeviceIdentity,
    right: CloudDeviceIdentity,
  ): boolean {
    return left.deviceId === right.deviceId
      && left.vpnIp === right.vpnIp;
  }

  private async httpFailure(
    response: Response,
    operation: "status" | "activation",
    logger: Logger,
    startedAt: number,
    target: CloudProbeTarget,
  ): Promise<DesktopCloudState> {
    const generation = this.sessionGeneration;
    const parsed = parseCloudError(await response.text().catch(() => ""), [target.apiToken, target.dataServerUrl]);
    if (generation !== this.sessionGeneration) return this.state();
    const observedError = parsed.diagnostic;
    const offline = response.status >= 500;
    const fallback = offline
      ? "公司云端暂时不可用"
      : operation === "status" && response.status === 404
        ? "公司云端版本不兼容，请联系管理员升级服务"
        : response.status === 409
          ? "该设备文件已绑定到另一台电脑"
          : response.status === 401 || response.status === 403
            ? "设备凭证已失效，请联系管理员"
            : operation === "status"
              ? `公司云端状态检查失败（HTTP ${response.status}）`
              : `公司云端拒绝激活（HTTP ${response.status}）`;
    const lastError = cloudErrorMessage(parsed, response.status, fallback);
    logger.warn(operation === "status" ? "cloud_status_check_failed" : "cloud_device_activation_failed", {
      ...(operation === "activation" ? { failed_stage: "activate_device" } : {}),
      ...(parsed.code ? { error_code: parsed.code } : {}),
      duration_ms: Math.max(0, this.now() - startedAt),
      http_status: response.status,
      connection: offline ? "offline" : "error",
      ...(observedError ? { observed_error: observedError } : {}),
    });
    return this.setConnection(offline ? "offline" : "error", lastError, true);
  }

  private invalidCloudResponse(
    logger: Logger,
    startedAt: number,
    observedError: string,
  ): DesktopCloudState {
    logger.error("cloud_status_response_invalid", {
      duration_ms: Math.max(0, this.now() - startedAt),
      connection: "error",
      observed_error: observedError,
    });
    return this.setConnection(
      "error",
      observedError.includes("identity")
        ? "云端返回的设备身份不一致"
        : `公司云端权限响应无效：${observedError}`.slice(0, 300),
      true,
    );
  }

  private async acceptPermission(next: DesktopCloudPermissionSnapshot, accountToken?: string): Promise<void> {
    const changed = validatePermissionUpdate(this.permissionSnapshot, next);
    this.options.config.saveCloudPermissionSnapshot(next, next.observed_device?.server_url, accountToken);
    this.permissionSnapshot = next;
    this.permissionFresh = true;
    if (changed && !this.refreshAfterCheck) {
      await this.options.onPermissionChanged?.([...next.allowed_skill_types], next.skill_type_catalog?.map(entry => entry.id));
    }
  }

  private permissionState(snapshot: DesktopCloudPermissionSnapshot | null): Pick<
    DesktopCloudState,
    | "permission_status"
    | "permission_profile"
    | "permission_version"
    | "profile_revision"
    | "profile_labels"
    | "desktop_features"
    | "skill_type_catalog"
    | "permission_verified_at"
  > {
    const assigned = snapshot && (snapshot.permission_profile !== null || snapshot.allowed_skill_types.length
      || snapshot.desktop_features.length || snapshot.server_capabilities?.length || snapshot.erp_actions?.length);
    return {
      permission_status: !snapshot
        ? this.permissionFailure ?? "pending_verification"
        : this.permissionFresh
          ? assigned ? "verified" : "unassigned"
          : "cached",
      permission_profile: snapshot?.permission_profile ?? null,
      permission_version: snapshot?.permission_version ?? 0,
      profile_revision: snapshot?.profile_revision ?? 0,
      profile_labels: { ...(snapshot?.profile_labels ?? {}) },
      desktop_features: [...(snapshot?.desktop_features ?? [])],
      ...(snapshot?.skill_type_catalog && { skill_type_catalog: snapshot.skill_type_catalog.map(entry => ({ ...entry })) }),
      permission_verified_at: snapshot?.verified_at ?? 0,
    };
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    if (this.activeMode() !== "device") throw new Error("设备身份验证已取消");
    const controller = new AbortController();
    this.controllers.add(controller);
    const timeout = this.clock.setTimeout(
      () => controller.abort(new Error("cloud request timed out")),
      Math.max(1, Math.trunc(this.options.requestTimeoutMs ?? 10_000)),
    );
    try {
      const response = await this.fetch(url, { ...init, signal: controller.signal });
      controller.signal.throwIfAborted();
      return response;
    } finally {
      this.clock.clearTimeout(timeout);
      this.controllers.delete(controller);
    }
  }

  private setConnection(
    connection: DesktopCloudState["connection"],
    lastError: string,
    checked = false,
    isAdmin = false,
  ): DesktopCloudState {
    this.connection = connection;
    this.isAdmin = isAdmin;
    this.lastError = lastError;
    if (checked) this.lastCheckedAt = Math.floor(this.now() / 1_000);
    return this.publishState();
  }

  private publishState(): DesktopCloudState {
    const state = this.state();
    const serialized = JSON.stringify(state);
    if (serialized !== this.lastPublished) {
      this.lastPublished = serialized;
      this.options.onStateChanged?.(state);
    }
    return state;
  }

  private setDependencyStatus(status: WireGuardDependencyStatus): DesktopCloudState {
    this.dependencyState = status.state;
    this.dependencyError = status.error;
    return this.publishState();
  }

  private async reconnectOnce(): Promise<DesktopCloudState> {
    if (this.activation) return this.activation;
    const cloud = this.options.config.cloudConfiguration();
    if (!cloud.managed) return this.checkConnection(true);
    const configuration = this.options.config.cloudWireGuardConfiguration();
    if (!configuration) {
      // Manually configured administrator tunnels are owned outside this application.
      return this.checkConnection(true);
    }
    this.setConnection("connecting", "");
    try {
      await this.options.provisioner.reconnect!(configuration, randomUUID());
    } catch (error) {
      const message = this.publicError(error);
      this.setConnection("error", message);
      throw new Error(message);
    }
    return this.checkConnection(true);
  }

  private unsupportedMessage(): string {
    return this.options.unsupportedMessage ?? "公司云端仅支持 Windows 10/11 x64 安装包";
  }

  private diagnosticError(error: unknown, target?: CloudProbeTarget): string {
    const message = error instanceof Error ? error.message : String(error);
    const sanitized = message.replace(/\blxe_(?:(?:dev|client|identity)_[A-Za-z0-9]+\.|(?:erp_run|erp_handoff|erp_session|run|handoff|session)_)[A-Za-z0-9_-]+\b/gu, "[redacted]");
    return target ? this.redactSensitiveText(sanitized, target) : sanitized.trim().slice(0, 500);
  }

  private redactSensitiveText(value: string, target: CloudProbeTarget): string {
    let redacted = value.trim();
    for (const sensitive of [target.apiToken, target.dataServerUrl].filter(Boolean)) {
      redacted = redacted.replaceAll(sensitive, "[redacted]");
    }
    return redacted.slice(0, 500);
  }

  private publicError(error: unknown): string {
    return this.diagnosticError(error).slice(0, 300);
  }
}
