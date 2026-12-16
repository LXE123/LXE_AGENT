import type { ManagedLlmState } from "@lxe/core";
import type {
  DesktopCloudPermissionSnapshot,
  CredentialSource, MediaSourceId,
  DesktopLocalModelCredentialInput,
  DesktopModelProvider,
  DesktopSetupInput,
  DesktopSetupState,
  ManagedLlmCredential,
  ManagedLlmTarget,
} from "@lxe/desktop-protocol";
import { loadLlmProviderCatalog } from "@lxe/core";
import { join } from "node:path";
import { DesktopCloudConfigService } from "./cloud";
import { DesktopLocalAuthStore } from "./auth-store";
import type {
  DesktopCloudConfiguration,
  DesktopCloudEnrollmentConfig,
  DesktopConfigStoreOptions,
} from "./public-types";
import type { WireGuardTunnelConfiguration } from "../cloud/rules/wireguard-types";
import { DesktopConfigRepository, type SafeStoragePort } from "./repository";
import { DesktopSetupService } from "./setup";
import { DesktopConfigValidation } from "./validation";

export class DesktopConfigStore {
  private readonly repository: DesktopConfigRepository;
  private readonly setup: DesktopSetupService;
  private readonly cloud: DesktopCloudConfigService;

  constructor(
    dataRoot: string,
    defaultWorkspaceRoot: string,
    safeStorage: SafeStoragePort,
    options: DesktopConfigStoreOptions = {},
  ) {
    const validation = new DesktopConfigValidation(options);
    const llmConfigRoot = options.llmConfigRoot ?? join(process.cwd(), "config", "llm");
    const catalog = loadLlmProviderCatalog(llmConfigRoot);
    const repository = new DesktopConfigRepository(dataRoot, safeStorage, validation.platform, catalog);
    this.repository = repository;
    const auth = new DesktopLocalAuthStore(
      dataRoot,
      validation.platform,
      [...catalog.providers.map((provider) => provider.name), "volcengine", "bailian"],
    );
    this.setup = new DesktopSetupService(
      dataRoot,
      defaultWorkspaceRoot,
      repository,
      auth,
      validation,
      catalog,
      options.secretEnvironment,
      llmConfigRoot,
    );
    this.cloud = new DesktopCloudConfigService(repository);
    this.setup.migrateModelCredentialStorage();
    this.cloud.migrateManagedLlmOwner();
    this.setup.initializeMediaSources([]);
  }

  state(): DesktopSetupState {
    return this.setup.state();
  }

  save(input: DesktopSetupInput): DesktopSetupState {
    return this.setup.save(input);
  }

  saveLocalModelCredential(input: DesktopLocalModelCredentialInput): DesktopSetupState {
    return this.setup.saveLocalModelCredential(input);
  }

  deleteLocalModelCredential(provider: DesktopModelProvider): DesktopSetupState {
    return this.setup.deleteLocalModelCredential(provider);
  }

  saveRuntimePreference(
    provider: string,
    model: string,
    thinkingLevel: string,
    credentialSource: CredentialSource = "local",
  ): void {
    this.setup.saveRuntimePreference(provider, model, thinkingLevel, credentialSource);
  }

  deepSeekBalanceCredential() { return this.setup.deepSeekBalanceCredential(); }
  initializeMediaSources(available: readonly MediaSourceId[]) { this.setup.initializeMediaSources(available); }
  selectMediaSource(kind: MediaSourceId, source: CredentialSource) { return this.setup.selectMediaSource(kind, source); }
  mediaSource(kind: MediaSourceId) { return this.setup.mediaSource(kind); }
  personalImageKey(provider: "openai" | "volcengine") { return this.setup.personalImageKey(provider); }
  bailianCredentials() { return this.setup.bailianCredentials(); }

  managedLlmState(): ManagedLlmState { return this.setup.managedLlmState(); }

  saveManagedLlmState(state: ManagedLlmState): void { this.setup.saveManagedLlmState(state); }

  managedLlmCredential(): ManagedLlmCredential | null {
    return this.setup.managedLlmCredential();
  }

  managedLlmTarget(): ManagedLlmTarget {
    return this.setup.managedLlmTarget();
  }

  saveManagedLlmTarget(target: ManagedLlmTarget): void {
    this.setup.saveManagedLlmTarget(target);
  }

  saveManagedLlmCredential(credential: ManagedLlmCredential): void {
    this.setup.saveManagedLlmCredential(credential);
  }

  invalidateManagedLlmCredential(revision: string): void {
    this.setup.invalidateManagedLlmCredential(revision);
  }

  clearManagedLlmCredential(): void {
    this.setup.clearManagedLlmCredential();
  }

  cloudConfiguration(): DesktopCloudConfiguration {
    return this.cloud.configuration();
  }

  cloudIdentityCredential(): string { return this.cloud.identityCredential(); }
  cloudLegacyIdentityCredential(): string { return this.cloud.legacyIdentityCredential(); }
  cloudMigrationCandidate(legacyToken: string): string { return this.cloud.migrationCandidate(legacyToken); }
  completeCloudIdentityMigration(legacyToken: string, candidate: string): void {
    this.cloud.completeIdentityMigration(legacyToken, candidate);
  }
  saveCloudEnrollment(input: DesktopCloudEnrollmentConfig): DesktopCloudConfiguration {
    return this.cloud.saveEnrollment(input);
  }

  beginCloudEnrollmentSwitch(): DesktopCloudConfiguration {
    return this.cloud.beginSwitch();
  }

  abortCloudEnrollmentSwitch(): DesktopCloudConfiguration {
    return this.cloud.abortSwitch();
  }

  clearCloudEnrollment(): DesktopCloudConfiguration {
    return this.cloud.clearEnrollment();
  }

  recoverInterruptedCloudEnrollmentSwitch(): boolean {
    return this.cloud.recoverInterruptedSwitch();
  }

  managedLlmOwner() { return this.cloud.managedLlmOwner(); }
  managedLlmVerifiedAt(): number { return this.cloud.managedLlmVerifiedAt(); }
  saveManagedLlmOwner(owner: import("@lxe/desktop-protocol").DesktopObservedDevice | null, verifiedAt = 0): void { this.cloud.saveManagedLlmOwner(owner, verifiedAt); }

  cloudCacheMatchesAccount(token: string): boolean { return this.cloud.matchesAccountSession(token); }

  cloudObservedDevice() { return this.cloud.observedDevice(); }

  cloudPermissionChecked(): boolean { return this.cloud.permissionChecked(); }

  cloudPermissionSnapshot(expectedServerUrl?: string): DesktopCloudPermissionSnapshot | null {
    return this.cloud.permissionSnapshot(expectedServerUrl);
  }

  cloudWireGuardConfiguration(): WireGuardTunnelConfiguration | null {
    return this.cloud.wireGuardConfiguration();
  }

  clearCloudPermissionSnapshot(clearObserved = false): void { this.cloud.clearPermissionSnapshot(clearObserved); }

  saveCloudPermissionSnapshot(
    snapshot: DesktopCloudPermissionSnapshot,
    expectedServerUrl?: string,
    accountToken?: string,
  ): DesktopCloudPermissionSnapshot {
    return this.cloud.savePermissionSnapshot(snapshot, expectedServerUrl, accountToken);
  }

  environment(): Record<string, string> {
    return this.setup.environment();
  }

  loggingEnvironment(): Record<string, string> {
    return this.setup.loggingEnvironment();
  }
}
