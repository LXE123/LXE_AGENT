import { createHash } from "node:crypto";
import type { DesktopLogisticsProfile, DesktopLogisticsSettingsState } from "@lxe/desktop-protocol";
import { LxeSkillError, redactAndBound, settingsPayload, type LxeSkillClient } from "./lxeskill/lxeskill-client";
import { validateLogisticsProfileId, validateLogisticsProfileInput, validateLogisticsRevision } from "./ipc-validation";
import type { SafeStoragePort } from "./config-store/repository";
import { DesktopLogisticsCredentialStore } from "./logistics-credentials";

type Options = {
  lxeskill: LxeSkillClient;
  dataRoot: string;
  safeStorage: SafeStoragePort;
  clearBrowserProfile?: (partition: string) => Promise<void>;
};
type StoredProfile = Omit<DesktopLogisticsProfile, "password_configured"> & { credential_id: string | null };
type StoredState = Omit<DesktopLogisticsSettingsState, "profiles"> & { profiles: StoredProfile[] };

export function logisticsPartition(profile: StoredProfile): string {
  const identity = [profile.profile_id, profile.provider_id, profile.login_username, profile.credential_id];
  return "persist:lxe-logistics-" + createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

/** Fixed internal CLI contract; Python owns business input storage. */
export class DesktopLogisticsSettingsService {
  private readonly credentials: DesktopLogisticsCredentialStore;
  constructor(private readonly options: Options) {
    this.credentials = new DesktopLogisticsCredentialStore(options.dataRoot, options.safeStorage);
  }

  private async call(action: "read" | "snapshot" | "save" | "delete", request?: object): Promise<StoredState> {
    const args = ["logistics", "settings", "--action", action,
      ...(request ? ["--request", JSON.stringify(request)] : [])];
    const result = await this.options.lxeskill.run(args, { timeoutMs: 260_000, maxOutputBytes: 2 * 1024 * 1024 });
    const state = settingsPayload(result) as StoredState;
    if (state.schema_version !== 3 || !Number.isSafeInteger(state.revision) || state.revision < 0
      || !Array.isArray(state.profiles) || !Array.isArray(state.providers)) {
      throw new LxeSkillError(redactAndBound(`Invalid logistics settings result: ${JSON.stringify(result.record)}`));
    }
    return state;
  }
  private publicState(state: StoredState): DesktopLogisticsSettingsState {
    return { schema_version: state.schema_version, revision: state.revision, providers: state.providers,
      profiles: state.profiles.map(profile => ({
        profile_id: profile.profile_id, display_name: profile.display_name, provider_id: profile.provider_id,
        enabled: profile.enabled, account_name: profile.account_name,
        login_username: profile.login_username, created_at: profile.created_at, updated_at: profile.updated_at,
        password_configured: profile.credential_id !== null && this.credentials.has(profile.credential_id),
      })) };
  }
  private async cleanup(before: StoredState, after: StoredState): Promise<void> {
    const retained = new Set(after.profiles.map(profile => profile.credential_id));
    const activePartitions = new Set(after.profiles.filter(profile => profile.enabled).map(logisticsPartition));
    for (const profile of before.profiles) {
      if (profile.credential_id && !retained.has(profile.credential_id)) this.credentials.remove(profile.credential_id);
      if (profile.enabled && (profile.provider_id === "wesa" || profile.provider_id === "tiantai" || profile.provider_id === "yuntuo")) {
        const partition = logisticsPartition(profile);
        if (!activePartitions.has(partition)) await this.options.clearBrowserProfile?.(partition);
      }
    }
  }
  async read(): Promise<DesktopLogisticsSettingsState> { return this.publicState(await this.call("read")); }
  async browserProfile(provider: string, id: unknown, revision: unknown) {
    const identifier = validateLogisticsProfileId(id);
    const snapshot = await this.call("snapshot");
    if (snapshot.revision !== validateLogisticsRevision(revision)) throw new Error("Revision conflict: reload logistics profiles");
    const profile = snapshot.profiles.find(item => item.profile_id === identifier);
    if (!profile?.enabled || profile.provider_id !== provider) throw new Error("Logistics profile is missing, disabled or belongs to another provider");
    return {
      partition: logisticsPartition(profile),
      hasMultipleEnabledProfiles: snapshot.profiles.filter(item => item.enabled && item.provider_id === provider).length > 1,
      credential: (): { login_username: string; password: string } | null => {
        if (!profile.credential_id) return null;
        const credential = this.credentials.read(profile.credential_id);
        if (credential.provider_id !== profile.provider_id || credential.login_username !== profile.login_username) {
          throw new Error("Encrypted credential identity does not match the logistics profile");
        }
        return credential;
      },
    };
  }
  async save(raw: unknown, expectedRevision: unknown): Promise<DesktopLogisticsSettingsState> {
    const { password, ...input } = validateLogisticsProfileInput(raw);
    const revision = validateLogisticsRevision(expectedRevision);
    try {
      const before = await this.call("snapshot");
      if (before.revision !== revision) throw new Error("Revision conflict: reload logistics settings before saving");
      const existing = before.profiles.find(profile => profile.profile_id === input.profile_id);
      if (input.profile_id && !existing) throw new Error("Logistics profile does not exist; reload settings");
      const username = input.login_username === undefined ? existing?.login_username ?? null : input.login_username;
      const legacyCompany = input.account_name === undefined
        ? existing?.provider_id === input.provider_id ? existing.account_name : null : input.account_name;
      let credential = existing?.credential_id ?? null;
      if (password === undefined && credential && (username !== existing?.login_username || input.provider_id !== existing?.provider_id)) {
        throw new Error("Enter a new password when changing the login account or provider, or clear the saved password");
      }
      if (password === null) credential = null;
      else if (typeof password === "string") {
        if (!username) throw new Error("A login username is required when saving a password");
        credential = this.credentials.write({ provider_id: input.provider_id, login_username: username, password });
      }
      // Never pass the password to Python, argv, environment, or public JSON.
      // If the child outcome is uncertain, retain the new encrypted entry: it
      // may already be referenced by an atomically committed profile revision.
      const after = await this.call("save", { input: { ...input, account_name: legacyCompany, login_username: username, credential_id: credential }, expected_revision: revision });
      await this.cleanup(before, after);
      return this.publicState(after);
    } catch (error) {
      const actual = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      throw new Error(redactAndBound(typeof password === "string" ? actual.replaceAll(password, "[redacted]") : actual));
    }
  }
  async delete(id: unknown, expectedRevision: unknown): Promise<DesktopLogisticsSettingsState> {
    const identifier = validateLogisticsProfileId(id), revision = validateLogisticsRevision(expectedRevision);
    const before = await this.call("snapshot");
    if (before.revision !== revision) throw new Error("Revision conflict: reload logistics settings before saving");
    const after = await this.call("delete", { profile_id: identifier, expected_revision: revision });
    await this.cleanup(before, after);
    return this.publicState(after);
  }
}
