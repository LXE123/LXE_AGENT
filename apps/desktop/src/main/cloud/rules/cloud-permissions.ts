import { isIP } from "node:net";
import type { DesktopObservedDevice } from "@lxe/desktop-protocol";
import type { DesktopCloudPermissionSnapshot } from "@lxe/desktop-protocol";

const PERMISSION_RESPONSE_SCHEMA_V2 = "lxe.device-permission.v2";
const SAFE_PROFILE_ID = /^[a-z][a-z0-9_]{0,31}$/u;
const SAFE_GRANT_NAME = /^[a-z][a-z0-9_]{0,63}$/u;
const MAX_GRANTS = 64;

const isDirectPermissionProfile = (profile: string | null): boolean =>
  profile === "direct" || profile === null;

const LEGACY_PERMISSION_PROFILES = {
  fba: {
    skillTypes: ["amazon_fba", "ziniao_browser", "default"],
    labels: { "zh-CN": "FBA", "en-US": "FBA" },
    desktopFeatures: ["erp_dashboard"],
  },
  replenishment: {
    skillTypes: ["replenishment", "default"],
    labels: { "zh-CN": "备货", "en-US": "Replenishment" },
    desktopFeatures: [],
  },
  full_access: {
    skillTypes: ["*"],
    labels: { "zh-CN": "全部业务", "en-US": "Full access" },
    desktopFeatures: ["erp_dashboard"],
  },
} as const;

const objectValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;

const nonNegativeInteger = (value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return value;
};

const positiveInteger = (value: unknown, label: string): number => {
  const parsed = nonNegativeInteger(value, label);
  if (parsed < 1) throw new Error(`${label} must be a positive integer`);
  return parsed;
};

const legacyProfile = (value: unknown): keyof typeof LEGACY_PERMISSION_PROFILES | null => {
  if (value === null) return null;
  if (value === "fba" || value === "replenishment" || value === "full_access") return value;
  throw new Error("unknown legacy device permission profile");
};

const exactLegacySkillTypes = (
  value: unknown,
  profile: keyof typeof LEGACY_PERMISSION_PROFILES | null,
  storedLegacyType = false,
): string[] => {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    throw new Error("allowed_skill_types must be a string array");
  }
  const actual = value.map((item) => String(item).trim());
  if (new Set(actual).size !== actual.length) {
    throw new Error("allowed_skill_types contains duplicates");
  }
  const expected = profile === null ? [] : LEGACY_PERMISSION_PROFILES[profile].skillTypes.map(
    (type) => storedLegacyType && type === "replenishment" ? "amazon_replenish" : type,
  );
  if (actual.length !== expected.length || expected.some((item) => !actual.includes(item))) {
    throw new Error("allowed_skill_types does not match legacy permission profile");
  }
  return expected;
};

const genericNames = (value: unknown, label: string): string[] => {
  if (!Array.isArray(value) || value.length > MAX_GRANTS) {
    throw new Error(`${label} must be an array with at most ${MAX_GRANTS} entries`);
  }
  const result = value.map((item) => {
    if (typeof item !== "string") throw new Error(`${label} must contain strings`);
    const normalized = item.trim();
    if (normalized !== "*" && !SAFE_GRANT_NAME.test(normalized)) {
      throw new Error(`${label} contains an invalid name`);
    }
    return normalized;
  });
  if (new Set(result).size !== result.length) throw new Error(`${label} contains duplicates`);
  if (result.includes("*") && result.length !== 1) {
    throw new Error(`${label} wildcard must be the only grant`);
  }
  return result;
};

const profileLabels = (value: unknown): Record<string, string> => {
  const labels = objectValue(value);
  if (!labels) throw new Error("profile labels must be an object");
  const result: Record<string, string> = {};
  for (const locale of ["zh-CN", "en-US"] as const) {
    const label = labels[locale];
    if (typeof label !== "string" || !label.trim() || label.trim().length > 64) {
      throw new Error(`profile label ${locale} is invalid`);
    }
    result[locale] = label.trim();
  }
  return result;
};

function parseLegacyPermission(
  value: unknown,
  deviceId: string,
  verifiedAt: number,
  storedLegacyType = false,
): DesktopCloudPermissionSnapshot {
  const object = objectValue(value);
  if (!object) throw new Error("device permission response must be an object");
  const permissionProfile = legacyProfile(object.permission_profile);
  const permissionVersion = nonNegativeInteger(object.permission_version, "permission_version");
  if (permissionProfile === null && permissionVersion !== 0) {
    throw new Error("unassigned device permission version must be zero");
  }
  if (permissionProfile !== null && permissionVersion < 1) {
    throw new Error("assigned device permission version must be positive");
  }
  const legacy = permissionProfile === null ? undefined : LEGACY_PERMISSION_PROFILES[permissionProfile];
  return {
    device_id: deviceId,
    permission_schema: 1,
    permission_profile: permissionProfile,
    permission_version: permissionVersion,
    profile_revision: permissionProfile === null ? 0 : 1,
    profile_labels: legacy ? { ...legacy.labels } : {},
    allowed_skill_types: exactLegacySkillTypes(object.allowed_skill_types, permissionProfile, storedLegacyType),
    desktop_features: legacy ? [...legacy.desktopFeatures] : [],
    verified_at: verifiedAt,
  };
}

export function parseServerDevicePermission(value: unknown, deviceId: string, verifiedAt: number): DesktopCloudPermissionSnapshot {
  return parseLegacyPermission(value, deviceId, verifiedAt);
}

function parseV2Profile(value: unknown, assignmentVersion: number) {
  if (value === null) {
    return { permission_profile: null, profile_revision: 0, profile_labels: {} };
  }
  const profile = objectValue(value);
  if (!profile || typeof profile.id !== "string" || !SAFE_PROFILE_ID.test(profile.id)) {
    throw new Error("device permission profile id is invalid");
  }
  if (assignmentVersion < 1) throw new Error("assigned permission version must be positive");
  return {
    permission_profile: profile.id,
    profile_revision: positiveInteger(profile.revision, "profile revision"),
    profile_labels: profileLabels(profile.labels),
  };
}

export function parseServerDevicePermissionV2(
  value: unknown,
  deviceId: string,
  verifiedAt: number,
  requireContextGrants = false,
): DesktopCloudPermissionSnapshot {
  const object = objectValue(value);
  if (!object) throw new Error("device permission v2 response must be an object");
  if (object.response_schema !== PERMISSION_RESPONSE_SCHEMA_V2) {
    throw new Error("unsupported device permission response schema");
  }
  const assignmentVersion = nonNegativeInteger(object.assignment_version, "assignment_version");
  const grants = objectValue(object.grants);
  if (!grants) throw new Error("device permission grants must be an object");
  const snapshot: DesktopCloudPermissionSnapshot = {
    device_id: deviceId,
    permission_schema: 2,
    permission_version: assignmentVersion,
    ...parseV2Profile(object.profile, assignmentVersion),
    allowed_skill_types: genericNames(grants.skill_types, "skill_types"),
    desktop_features: genericNames(grants.desktop_features, "desktop_features"),
    verified_at: verifiedAt,
  };
  if (requireContextGrants || grants.server_capabilities !== undefined) {
    snapshot.server_capabilities = genericNames(grants.server_capabilities, "server_capabilities");
  }
  if (requireContextGrants || grants.erp_actions !== undefined) {
    snapshot.erp_actions = genericNames(grants.erp_actions, "erp_actions");
  }
  return snapshot;
}

// Only validated persisted snapshots receive the historical name conversion.
function renamedStoredSnapshot(snapshot: DesktopCloudPermissionSnapshot): DesktopCloudPermissionSnapshot {
  const types = snapshot.allowed_skill_types.map(type => type === "amazon_replenish" ? "replenishment" : type);
  if (new Set(types).size !== types.length) throw new Error("stored skill types collide after rename");
  return { ...snapshot, allowed_skill_types: types };
}

export function parseStoredDevicePermission(value: unknown): DesktopCloudPermissionSnapshot | null {
  if (value === null || value === undefined) return null;
  try {
    const object = objectValue(value);
    if (!object || typeof object.device_id !== "string" || !object.device_id.trim()) return null;
    const verifiedAt = nonNegativeInteger(object.verified_at, "verified_at");
    if (verifiedAt < 1) return null;
    if (object.permission_schema === 2) {
      const snapshot = parseServerDevicePermissionV2({
        response_schema: PERMISSION_RESPONSE_SCHEMA_V2,
        assignment_version: object.permission_version,
        profile: object.permission_profile === null ? null : {
          id: object.permission_profile,
          revision: object.profile_revision,
          labels: object.profile_labels,
        },
        grants: {
          skill_types: object.allowed_skill_types,
          desktop_features: object.desktop_features,
          server_capabilities: object.server_capabilities,
          erp_actions: object.erp_actions,
        },
      }, object.device_id.trim(), verifiedAt, object.observed_device !== undefined);
      if (object.observed_device !== undefined) {
        const observed = parseObservedDevice(object.observed_device);
        if (!observed || observed.id !== snapshot.device_id) return null;
        snapshot.observed_device = observed;
      }
      return isDirectPermissionProfile(snapshot.permission_profile) ? snapshot : renamedStoredSnapshot(snapshot);
    }
    return renamedStoredSnapshot(parseLegacyPermission({
      permission_profile: object.permission_profile,
      permission_version: object.permission_version,
      allowed_skill_types: object.allowed_skill_types,
    }, object.device_id.trim(), verifiedAt, Array.isArray(object.allowed_skill_types) && object.allowed_skill_types.includes("amazon_replenish")));
  } catch {
    return null;
  }
}

const sameStrings = (left: string[] | undefined, right: string[] | undefined): boolean =>
  left === right || (left !== undefined && right !== undefined
    && left.length === right.length && left.every((item, index) => item === right[index]));

const sameLabels = (left: Record<string, string>, right: Record<string, string>): boolean =>
  left["zh-CN"] === right["zh-CN"] && left["en-US"] === right["en-US"];

export function permissionSnapshotsEqual(
  left: DesktopCloudPermissionSnapshot,
  right: DesktopCloudPermissionSnapshot,
): boolean {
  return left.device_id === right.device_id
    && left.permission_schema === right.permission_schema
    && left.permission_profile === right.permission_profile
    && left.permission_version === right.permission_version
    && left.profile_revision === right.profile_revision
    && sameLabels(left.profile_labels, right.profile_labels)
    && sameStrings(left.allowed_skill_types, right.allowed_skill_types)
    && sameStrings(left.desktop_features, right.desktop_features)
    && sameStrings(left.server_capabilities, right.server_capabilities)
    && sameStrings(left.erp_actions, right.erp_actions);
}

export function legacySnapshotCanUpgrade(
  previous: DesktopCloudPermissionSnapshot,
  next: DesktopCloudPermissionSnapshot,
): boolean {
  // Early v2 snapshots did not include the two device-context grant lists.
  if (previous.permission_schema === 2 && !previous.server_capabilities && !previous.erp_actions
    && next.server_capabilities && next.erp_actions) {
    return permissionSnapshotsEqual({
      ...previous,
      server_capabilities: next.server_capabilities,
      erp_actions: next.erp_actions,
    }, next);
  }
  return previous.permission_schema === 1
    && next.permission_schema === 2
    && previous.permission_profile === next.permission_profile
    && previous.permission_version === next.permission_version
    && sameStrings(previous.allowed_skill_types, next.allowed_skill_types);
}

/** True for a changed snapshot, false for a repeat verification. Reject stale or inconsistent updates. */
export function validatePermissionUpdate(previous: DesktopCloudPermissionSnapshot | null, next: DesktopCloudPermissionSnapshot): boolean {
  if (!previous || previous.device_id !== next.device_id || next.permission_version > previous.permission_version) return true;
  if (next.permission_version < previous.permission_version) {
    throw new Error(`device permission version regressed from ${previous.permission_version} to ${next.permission_version}`);
  }
  if (permissionSnapshotsEqual(previous, next)) return false;
  if (previous.permission_schema === 2 && next.permission_schema === 1) {
    throw new Error("device permission contract regressed from v2 to v1");
  }
  // The direct profile is compatibility metadata. It can disappear while the grants stay current.
  if (isDirectPermissionProfile(previous.permission_profile) && isDirectPermissionProfile(next.permission_profile)) return true;
  if (legacySnapshotCanUpgrade(previous, next)) return true;
  if (next.permission_profile !== previous.permission_profile) {
    throw new Error("device permission profile changed without an assignment version increase");
  }
  if (next.profile_revision < previous.profile_revision) {
    throw new Error(`device permission profile revision regressed from ${previous.profile_revision} to ${next.profile_revision}`);
  }
  if (next.profile_revision === previous.profile_revision) {
    throw new Error("device permission content changed without a profile revision increase");
  }
  return true;
}

export function parseDeviceContext(value: unknown, deviceId: string | undefined, vpnIp: string | undefined, verifiedAt: number): DesktopCloudPermissionSnapshot {
  const context = objectValue(value);
  const device = objectValue(context?.device);
  if (context?.response_schema !== "lxe.device-context.v1" || !device
    || !["managed_device", "system_administrator"].includes(String(device.kind))
    || typeof device.display_name !== "string" || !device.display_name.trim()) {
    throw new Error("Invalid device context schema or device fields");
  }
  if (typeof device.id !== "string" || !device.id.trim() || typeof device.wireguard_ip !== "string" || !isIP(device.wireguard_ip)) throw new Error("Invalid device identity");
  if ((deviceId !== undefined && device.id !== deviceId) || (vpnIp !== undefined && device.wireguard_ip !== vpnIp)) {
    throw new Error("Device context identity mismatch");
  }
  const permission = objectValue(context.permission);
  if (!permission) throw new Error("Invalid device context permission");
  return { ...parseServerDevicePermissionV2({ ...permission, response_schema: PERMISSION_RESPONSE_SCHEMA_V2 }, device.id, verifiedAt, true),
    observed_device: { server_url: "", id: device.id, kind: device.kind as DesktopObservedDevice["kind"], display_name: device.display_name, wireguard_ip: device.wireguard_ip },
  };
}

export function parseObservedDevice(value: unknown): DesktopObservedDevice | null {
  const v = objectValue(value);
  if (!v || typeof v.server_url !== "string" || typeof v.id !== "string" || !v.id.trim()
    || typeof v.display_name !== "string" || !v.display_name.trim()
    || typeof v.wireguard_ip !== "string" || !isIP(v.wireguard_ip)
    || !["managed_device", "system_administrator"].includes(String(v.kind))) return null;
  try { const url = new URL(v.server_url); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null; } catch { return null; }
  return { server_url: v.server_url, id: v.id, kind: v.kind as DesktopObservedDevice["kind"], display_name: v.display_name, wireguard_ip: v.wireguard_ip };
}
export function sameObservedDevice(a: DesktopObservedDevice, b: DesktopObservedDevice): boolean {
  return a.server_url === b.server_url && a.id === b.id && a.wireguard_ip === b.wireguard_ip && a.kind === b.kind;
}
