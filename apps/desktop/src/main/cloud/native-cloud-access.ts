import type { Logger, ManagedLlmState } from "@lxe/core";
import { managedTargetKey, parseManagedManifest } from "@lxe/core";
import { MANAGED_EXEC_KEYS, managedExecEnvironment } from "@lxe/desktop-protocol";
import type { DesktopNativeCloudAccess, DesktopObservedDevice, ManagedLlmCredential } from "@lxe/desktop-protocol";
import type { DesktopConfigStore } from "../config-store";
import { workbenchUrl } from "./cloud-destinations";
import { CloudHttpError } from "./cloud-errors";
import { CloudContextError, contextDiagnostic } from "./cloud-context";
import { sameObservedDevice } from "./rules/cloud-permissions";
import { managedLlmTargetSupported, parseManagedLlmCredential } from "./rules/managed-llm";
import { type MediaTarget, publishedMedia } from "./media";
import type { NativeCloudClient } from "./native-cloud-client";

export class NativeIdentityChanged extends Error {}
export function isNativeIdentityFailure(error: unknown): boolean {
  return error instanceof NativeIdentityChanged || (error instanceof CloudHttpError &&
    (error.httpStatus === 401 || (error.httpStatus === 403 &&
      (error.detail.code === "business_device_denied" || error.detail.code === "business_device_ambiguous"))));
}
const record = (v: unknown): Record<string, any> | undefined =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, any> : undefined;

export class NativeCloudAccess {
  private value: DesktopNativeCloudAccess = { status: "pending", model_status: "pending", last_error: "", verified_at: 0, is_admin: false };
  private controller: AbortController | undefined;
  private device: DesktopObservedDevice | null = null;
  private epoch = 0;
  private targets: MediaTarget[] = [];
  private execCache: { owner: DesktopObservedDevice; verifiedAt: number; values: Record<string, string> } | undefined;
  constructor(private readonly options: {
    config: DesktopConfigStore; client: NativeCloudClient; logger: Logger; llmConfigRoot: string;
    now: () => number; changed: (value: ManagedLlmCredential | null) => Promise<void> | void;
  }) {
    this.value.verified_at = options.config.managedLlmVerifiedAt();
  }

  state(): DesktopNativeCloudAccess { return { ...this.value }; }
  cancel(keepExecCache = false): void {
    this.epoch++; this.controller?.abort(); this.controller = undefined;
    this.targets = [];
    if (!keepExecCache) this.clearExecEnvironment();
    this.value = { ...this.value, media: [], status: "pending", is_admin: false };
  }
  private async save(state: ManagedLlmState, device: DesktopObservedDevice): Promise<void> {
    const previous = this.options.config.managedLlmState();
    const before = JSON.stringify(previous);
    this.options.config.saveManagedLlmOwner(device, Math.floor(this.options.now() / 1000));
    if (before !== JSON.stringify(state)) {
      this.options.config.saveManagedLlmState(state);
      await this.options.changed(this.options.config.managedLlmCredential());
    }
  }
  async clear(): Promise<void> {
    this.cancel(); this.device = null;
    this.options.config.clearManagedLlmCredential();
    this.options.config.saveManagedLlmOwner(null);
    this.value = { ...this.value, model_status: "unavailable", verified_at: 0, last_error: "" };
    await this.options.changed(null);
  }
  private assertDevice(value: unknown, expected: DesktopObservedDevice): void {
    const d = record(value);
    if (!d || !sameObservedDevice({ ...d, server_url: expected.server_url } as DesktopObservedDevice, expected)) {
      throw new NativeIdentityChanged("Device identity changed during cloud access");
    }
  }

  clearExecEnvironment(): void { this.execCache = undefined; }

  execEnvironment(owner: DesktopObservedDevice): Record<string, string> | undefined {
    const cache = this.execCache;
    if (!cache || !sameObservedDevice(cache.owner, owner)) return undefined;
    // A new manifest alone must not extend the lifetime of an old key.
    const age = this.options.now() / 1000 - cache.verifiedAt;
    return age >= 0 && age < 120 ? { ...cache.values } : undefined;
  }

  private async refreshExecEnvironment(device: DesktopObservedDevice, advertised: unknown, signal: AbortSignal) {
    if (!Array.isArray(advertised) || !MANAGED_EXEC_KEYS.some(name => advertised.includes(name))) return;
    try {
      const response = await this.options.client.request(device.server_url, "/api/v1/device-access/exec-environment", signal);
      if (signal.aborted) return;
      this.assertDevice(response?.device, device);
      const values = managedExecEnvironment(response?.environment);
      const allowed = Object.fromEntries(Object.entries(values).filter(([name]) => advertised.includes(name)));
      this.execCache = { owner: device, verifiedAt: Math.floor(this.options.now() / 1000), values: allowed };
      if (!Object.keys(allowed).length) this.options.logger.warn("invalid_exec_environment_response", {});
    } catch (error) {
      if (signal.aborted) return;
      this.clearExecEnvironment();
      if (isNativeIdentityFailure(error)) throw error;
      this.options.logger.warn("exec_environment_unavailable", {
        http_status: error instanceof CloudHttpError ? error.httpStatus : undefined,
      });
    }
  }

  async sync(device: DesktopObservedDevice, freshGateway: boolean, ready: { media(): void; exec(): void }): Promise<void> {
    this.cancel(!!this.execCache && sameObservedDevice(this.execCache.owner, device));
    const epoch = this.epoch;
    const controller = new AbortController(); this.controller = controller;
    const current = () => epoch === this.epoch && !controller.signal.aborted;
    const assertCurrent = () => { if (!current()) throw new Error("Native cloud request cancelled"); };
    this.device = device;
    this.value.status = "checking";
    try {
      const owner = this.options.config.managedLlmOwner();
      if (owner && !sameObservedDevice(owner, device)) {
        this.options.config.clearManagedLlmCredential();
        this.options.config.saveManagedLlmOwner(null);
        await this.options.changed(null); assertCurrent();
      }
      const status = await this.options.client.request(device.server_url, "/api/v1/device-access", controller.signal);
      assertCurrent(); this.assertDevice(status?.device, device);
      const advertised = status.managed_exec_env_v1;
      if (this.execCache && (!Array.isArray(advertised) || Object.keys(this.execCache.values).some(name => !advertised.includes(name)))) {
        this.clearExecEnvironment();
      }
      if (status.response_schema !== "lxe.device-access.v1"
        || !["administrator", "member"].includes(status.management_role)
        || !Number.isSafeInteger(status.management_version) || status.management_version < 1) throw new Error("Invalid native cloud status");
      const targets = publishedMedia(status.managed_media_v1);
      const media = [...new Set(targets.map(t => t.id))];
      if (media.length) this.options.config.rememberCompanyMedia(media);
      const manifest = parseManagedManifest(status.managed_llm_v3 ?? status.managed_llm_v2);
      const cached = this.options.config.managedLlmState();
      const next: ManagedLlmState = { ...manifest, credentials: cached.credentials.filter(c =>
        manifest.models.some(m => m.available && managedTargetKey(m) === managedTargetKey(c)
          && m.credential_revision === c.credential_revision && managedLlmTargetSupported(this.options.llmConfigRoot, m, { ...manifest, credentials: [] }))) };
      // A newly started Gateway has an empty model cache. Publish its first manifest
      // with the fetched credentials. Other syncs must revoke stale revisions immediately.
      const deferManifest = freshGateway && !cached.credentials.length;
      this.targets = targets;
      this.value = { ...this.value, media, status: "connected", is_admin: status.management_role === "administrator",
        verified_at: Math.floor(this.options.now() / 1000), last_error: "", model_status: "unavailable" };
      ready.media();
      let modelError: unknown;
      const refreshModels = async () => {
        if (!deferManifest) {
          await this.save(next, device); assertCurrent();
        }
        for (const model of manifest.models) {
          if (!model.available || !model.credential_revision || !managedLlmTargetSupported(this.options.llmConfigRoot, model, { ...manifest, credentials: [] })
            || next.credentials.some(c => managedTargetKey(c) === managedTargetKey(model))) continue;
          const query = new URLSearchParams({ provider: model.provider, model: model.model, model_schema: String(manifest.model_schema ?? 2) });
          try {
            const result = await this.options.client.request(device.server_url, "/api/v1/device-access/llm-credential?" + query, controller.signal);
            assertCurrent(); this.assertDevice(result?.device, device);
            const credential = parseManagedLlmCredential(result.credential, { ...model, available: true, credential_revision: model.credential_revision }, this.options.now());
            next.credentials.push(credential);
            await this.save(next, device); assertCurrent();
          } catch (error) {
            assertCurrent();
            if (error instanceof NativeIdentityChanged || (error instanceof CloudHttpError && [401, 403].includes(error.httpStatus))) throw error;
            modelError ??= error;
            this.logFailure(error);
          }
        }
        if (deferManifest && !next.credentials.length) {
          await this.save(next, device); assertCurrent();
        }
      };
      await Promise.all([
        this.refreshExecEnvironment(device, advertised, controller.signal).then(ready.exec),
        refreshModels(),
      ]);
      assertCurrent();
      if (modelError) {
        this.value.last_error = modelError instanceof Error ? modelError.message : contextDiagnostic(String(modelError));
      }
      this.value.model_status = next.credentials.length ? (modelError ? "cached" : "ready") :
        modelError instanceof CloudHttpError && modelError.detail.code === "agent_upgrade_required" ? "upgrade_required" :
        manifest.models.some(m => m.unavailable_reason === "agent_upgrade_required") ? "upgrade_required" : "unavailable";
    } catch (error) {
      if (!current()) return;
      // Stop concurrent requests now. The desktop clears the permission snapshot and calls failed().
      if (isNativeIdentityFailure(error)) {
        this.cancel();
        throw error;
      }
      await this.failed(error);
    }
  }

  async failed(error: unknown): Promise<void> {
    const http = error instanceof CloudHttpError ? error.httpStatus : error instanceof CloudContextError ? error.httpStatus : undefined;
    const denied = http === 401 || http === 403 || error instanceof NativeIdentityChanged;
    if (denied) {
      const cleared = this.clear();
      const epoch = this.epoch;
      await cleared;
      if (epoch !== this.epoch) return;
    } else this.cancel();
    const temporary = http !== undefined ? http >= 500 :
      error instanceof CloudContextError ? ["cloud_connection_failed", "cloud_context_timeout"].includes(error.code) :
        error instanceof Error && /ECONN|ENET|EHOST|ENOTFOUND|timed out|offline|fetch failed/i.test(error.message);
    this.value = { ...this.value, status: denied ? "denied" : temporary ? "offline" : "error", is_admin: false,
      model_status: !denied && this.options.config.managedLlmState().credentials.length ? "cached" :
        error instanceof CloudHttpError && error.detail.code === "agent_upgrade_required" ? "upgrade_required" : "unavailable",
      last_error: error instanceof CloudHttpError ? error.message : contextDiagnostic(error instanceof Error ? error.message : String(error)) };
    this.logFailure(error);
  }

  private logFailure(error: unknown): void {
    this.options.logger.warn("native_cloud_access_failed", {
      http_status: error instanceof CloudHttpError || error instanceof CloudContextError ? error.httpStatus : undefined, error_code: error instanceof CloudHttpError ? error.detail.code : undefined,
      observed_error: error instanceof CloudHttpError ? error.detail.diagnostic : contextDiagnostic(error instanceof Error ? error.message : String(error)),
    });
  }

  async mediaCredential(target: MediaTarget, owner: DesktopObservedDevice, signal: AbortSignal) {
    const device = this.device;
    if (!device || !sameObservedDevice(device, owner) || !this.controller || this.value.status !== "connected") {
      throw new Error("公司连接未就绪，请刷新权限后重试。");
    }
    const { kind, provider, model } = target;
    if (!this.targets.some(t => t.kind === kind && t.provider === provider && t.model === model)) throw new Error("公司模型未发布或当前身份未授权，请刷新权限。");
    const epoch = this.epoch;
    const active = AbortSignal.any([signal, this.controller.signal]);
    const query = new URLSearchParams({ kind, provider, model });
    const result = record(await this.options.client.request(device.server_url,
      "/api/v1/device-access/media-credential?" + query, active));
    active.throwIfAborted();
    if (this.epoch !== epoch) throw new NativeIdentityChanged("Media identity changed");
    this.assertDevice(result?.device, device);
    const item = record(result?.credential);
    if (!item || item.kind !== kind || item.provider !== provider || item.model !== model || typeof item.api_key !== "string"
      || !/^[!-~]{1,4096}$/u.test(item.api_key)
      || (kind === "video" && (typeof item.workspace_id !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(item.workspace_id)))) {
      throw new Error("Invalid company media credential response");
    }
    return { apiKey: item.api_key as string, workspaceId: kind === "video" ? item.workspace_id as string : "" };
  }

  async handoff(target: "admin" | "erp"): Promise<string> {
    const device = this.device;
    if (!device || this.value.status !== "connected" || (target === "admin" && !this.value.is_admin)) {
      throw new Error("请先连接公司 VPN 并验证设备权限");
    }
    const epoch = this.epoch;
    const controller = this.controller!;
    try {
      const result = await this.options.client.request(device.server_url, "/api/v1/device-access/browser-handoff", controller.signal, { target });
      if (epoch !== this.epoch || controller.signal.aborted) throw new Error("Native cloud request cancelled");
      this.assertDevice(result?.device, device);
      const pattern = target === "erp" ? /^lxe_erp_handoff_[A-Za-z0-9_-]{32,}$/u : /^lxe_handoff_[A-Za-z0-9_-]{32,}$/u;
      if (!pattern.test(result.code) || !Number.isFinite(result.expires_at)) throw new Error("Invalid browser handoff response");
      return workbenchUrl(device.server_url, target, result.code);
    } catch (error) {
      if (epoch === this.epoch) {
        const code = error instanceof CloudHttpError ? error.detail.code : undefined;
        if (code && ["administrator_required", "administrator_revoked", "erp_device_access_denied"].includes(code)) {
          this.value.last_error = (error as Error).message;
          if (code.startsWith("administrator")) this.value.is_admin = false;
        } else await this.failed(error);
      }
      throw error;
    }
  }
}
