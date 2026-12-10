import { describe, expect, test } from "bun:test";
import {
  parseDeviceContext,
  parseServerDevicePermissionV2,
  parseStoredDevicePermission,
  permissionSnapshotsEqual,
  validatePermissionUpdate,
} from "../src/main/cloud/rules/cloud-permissions";

const catalogEntry = (id: string, sort_order = 0) => ({ id, name_zh: "中文", name_en: "English", description: "", sort_order });
const grantIds = (length: number) => Array.from({ length }, (_, i) => `type_${String(i + 1).padStart(3, "0")}`);

const v2Permission = (patch: Record<string, unknown> = {}) => ({
  response_schema: "lxe.device-permission.v2",
  assignment_version: 3,
  profile: {
    id: "shopee",
    revision: 1,
    labels: { "zh-CN": "Shopee", "en-US": "Shopee" },
  },
  grants: {
    skill_types: ["shopee_operations", "default"],
    desktop_features: [],
  },
  ...patch,
});

describe("device permission snapshots", () => {
  test("renames validated persisted grants only and preserves verification metadata", () => {
    for (const permission_schema of [1, 2]) {
      const old = { device_id: "device-1", permission_schema, permission_profile: "replenishment",
        permission_version: 3, profile_revision: permission_schema === 1 ? 1 : 9,
        profile_labels: { "zh-CN": "备货", "en-US": "Replenishment" },
        allowed_skill_types: ["amazon_replenish", "default"], desktop_features: [], verified_at: 123 };
      const next = parseStoredDevicePermission(old)!;
      expect(next).toEqual({ ...old, allowed_skill_types: ["replenishment", "default"] });
      expect(parseStoredDevicePermission(next)).toEqual(next);
      expect(parseStoredDevicePermission({ ...old, allowed_skill_types: ["amazon_replenish", "amazon_replenish"] })).toBeNull();
      expect(parseStoredDevicePermission({ ...old, allowed_skill_types: ["amazon_replenish", "*"] })).toBeNull();
      expect(parseStoredDevicePermission({ ...old, allowed_skill_types: ["amazon_replenish", "bad-name!"] })).toBeNull();
    }
    expect(parseServerDevicePermissionV2(v2Permission({ grants: { skill_types: ["amazon_replenish"], desktop_features: [] } }), "device-1", 456).allowed_skill_types)
      .toEqual(["amazon_replenish"]); // No online alias can authorize the renamed bundled skills.
    expect(parseStoredDevicePermission({ device_id: "device-1", permission_schema: 2, permission_profile: null,
      permission_version: 3, profile_revision: 0, profile_labels: {}, allowed_skill_types: [], desktop_features: [], verified_at: 123 }))
      .toMatchObject({ allowed_skill_types: [], permission_profile: null });
  });

  test("accepts an unknown server-owned v2 profile without expanding it locally", () => {
    expect(parseServerDevicePermissionV2(v2Permission(), "device-1", 123)).toEqual({
      device_id: "device-1",
      permission_schema: 2,
      permission_profile: "shopee",
      permission_version: 3,
      profile_revision: 1,
      profile_labels: { "zh-CN": "Shopee", "en-US": "Shopee" },
      allowed_skill_types: ["shopee_operations", "default"],
      desktop_features: [],
      verified_at: 123,
    });
  });

  test("accepts a consistent unassigned v2 snapshot", () => {
    expect(parseServerDevicePermissionV2(v2Permission({
      assignment_version: 0,
      profile: null,
      grants: { skill_types: [], desktop_features: [] },
    }), "device-1", 123)).toMatchObject({
      permission_profile: null,
      permission_version: 0,
      allowed_skill_types: [],
    });
  });

  test("defaults optional v2 versions to zero and preserves them in stored snapshots", () => {
    const { response_schema, grants, profile: { id, labels } } = v2Permission();
    for (const assignment of [{}, { assignment_version: null }, { assignment_version: 0 }, { assignment_version: 3 }]) {
      for (const revision of [{}, { revision: null }, { revision: 0 }, { revision: 1 }]) {
        const permission = { response_schema, grants, ...assignment, profile: { id, labels, ...revision } };
        const snapshot = parseServerDevicePermissionV2(permission, "device-1", 123);
        expect(snapshot).toMatchObject({
          permission_version: assignment.assignment_version ?? 0,
          profile_revision: revision.revision ?? 0,
        });
        expect(parseStoredDevicePermission(snapshot)).toEqual(snapshot);
      }
    }
  });

  test.each([-1, true, "1", 1.5])("rejects invalid assignment versions and profile revisions (%p)", value => {
    expect(() => parseServerDevicePermissionV2(v2Permission({ assignment_version: value }), "device-1", 123))
      .toThrow("assignment_version");
    expect(() => parseServerDevicePermissionV2(v2Permission({ profile: { ...v2Permission().profile, revision: value } }), "device-1", 123))
      .toThrow("profile revision");
  });

  test.each([
    { version: 0, profile: null },
    { version: 5, profile: null },
    { version: 5, profile: { id: "direct", revision: 1, labels: { "zh-CN": "直接授权", "en-US": "Direct grants" } } },
  ])("preserves direct grants in responses, contexts and stored snapshots (%o)", ({ version, profile }) => {
    const grants = { skill_types: ["default", "temu_operations", "amazon_replenish"], desktop_features: ["erp_dashboard"],
      server_capabilities: ["mabang_read"], erp_actions: ["purchase_import"] };
    const skill_type_catalog = ["default", "temu_operations", "amazon_fba"].map(catalogEntry);
    const permission = v2Permission({ profile, assignment_version: version, grants, skill_type_catalog });
    const snapshot = parseServerDevicePermissionV2(permission, "device-1", 123);
    expect(snapshot).toMatchObject({
      permission_profile: profile?.id ?? null, permission_version: version,
      profile_revision: profile?.revision ?? 0, profile_labels: profile?.labels ?? {},
      allowed_skill_types: grants.skill_types, desktop_features: grants.desktop_features,
      skill_type_catalog,
      server_capabilities: grants.server_capabilities, erp_actions: grants.erp_actions,
    });
    expect(parseStoredDevicePermission(snapshot)).toEqual(snapshot);
    const device = { id: "device-1", kind: "managed_device", display_name: "Device", wireguard_ip: "10.88.0.8" };
    const context = parseDeviceContext({ response_schema: "lxe.device-context.v1", device, permission }, device.id, device.wireguard_ip, 123);
    expect(context).toEqual({ ...snapshot, observed_device: { ...device, server_url: "" } });
    context.observed_device!.server_url = "http://10.88.0.1:8000";
    expect(parseStoredDevicePermission(context)).toEqual(context);
  });

  test.each([64, 65, 256])("preserves %i skill type grants in live and stored snapshots", count => {
    const skill_types = grantIds(count);
    const snapshot = parseServerDevicePermissionV2(v2Permission({ grants: { skill_types, desktop_features: [] } }), "device-1", 123);
    expect(snapshot.allowed_skill_types).toEqual(skill_types);
    expect(parseStoredDevicePermission(snapshot)).toEqual(snapshot);
  });

  test.each([
    ["skill_types", 256],
    ["desktop_features", 64],
    ["server_capabilities", 64],
    ["erp_actions", 64],
  ] as const)("rejects %s grants above the %i-entry limit", (key, limit) => {
    const grants = { ...v2Permission().grants, [key]: grantIds(limit + 1) };
    expect(() => parseServerDevicePermissionV2(v2Permission({ grants }), "device-1", 123))
      .toThrow(`${key} must be an array with at most ${limit} entries`);
  });

  test("rejects malformed v2 grants, mixed wildcards, and unknown schemas", () => {
    const cases = [
      v2Permission({ response_schema: "lxe.device-permission.v3" }),
      v2Permission({ profile: { id: "Shopee", revision: 1, labels: { "zh-CN": "Shopee", "en-US": "Shopee" } } }),
      v2Permission({ grants: { skill_types: ["default", "default"], desktop_features: [] } }),
      v2Permission({ grants: { skill_types: ["*", "default"], desktop_features: [] } }),
      v2Permission({ grants: { skill_types: [], desktop_features: ["*", "erp_dashboard"] } }),
      v2Permission({ profile: null, assignment_version: -1 }),
      v2Permission({ profile: undefined }),
      v2Permission({ profile: null, grants: { ...v2Permission().grants, server_capabilities: ["bad-name!"] } }),
      v2Permission({ profile: null, grants: { ...v2Permission().grants, erp_actions: ["*", "purchase_import"] } }),
    ];
    for (const value of cases) {
      expect(() => parseServerDevicePermissionV2(value, "device-1", 123)).toThrow();
    }
  });

  test("validates the full catalog on the wire and in stored snapshots", () => {
    const parse = (skill_type_catalog: unknown) => parseServerDevicePermissionV2(v2Permission({ skill_type_catalog }), "device-1", 123);
    const old = parse(undefined);
    expect(parse(null)).toEqual(old);
    expect(old.skill_type_catalog).toBeUndefined();
    const entries = Array.from({ length: 256 }, (_, i) => catalogEntry(`skill_${i}`, i));
    expect(parseStoredDevicePermission(parse(entries))?.skill_type_catalog).toEqual(entries);
    const entry = catalogEntry("default", -1);
    expect(parse([{ ...entry, name_zh: " 中文 ", name_en: " English " }]).skill_type_catalog).toEqual([entry]);
    for (const invalid of ["default", [null], ["default"], [entry, entry], [...entries, entry],
      ...[{ id: "*" }, { id: "a-b" }, { id: "a".repeat(65) }, { id: " default " }, { name_en: 1 },
        { name_zh: "  " }, { name_en: "x".repeat(129) }, { description: null }, { sort_order: 1.5 },
        { sort_order: true }].map(patch => [{ ...entry, ...patch }]),
    ]) {
      expect(() => parse(invalid)).toThrow("skill_type_catalog");
      expect(parseStoredDevicePermission({ ...old, skill_type_catalog: invalid })).toBeNull();
    }
    const empty = parse([]);
    expect(parseStoredDevicePermission(empty)?.skill_type_catalog).toEqual([]);
    expect(validatePermissionUpdate(old, empty)).toBe(true);
    expect(validatePermissionUpdate(empty, old)).toBe(true);
    expect(validatePermissionUpdate(empty, parse(entries))).toBe(true);
    expect(validatePermissionUpdate(parse(entries), parse(entries.slice(1)))).toBe(true);
    expect(validatePermissionUpdate(parse(entries), parse([...entries].reverse()))).toBe(true);
    for (const patch of [{ name_en: "Renamed" }, { name_zh: "改名" }, { description: "new" }, { sort_order: 2 }]) {
      expect(validatePermissionUpdate(parse([entry]), parse([{ ...entry, ...patch }]))).toBe(true);
    }
    expect(validatePermissionUpdate(parse([entry]), parse([entry]))).toBe(false);
  });

  test("accepts a wildcard when it is the only grant", () => {
    expect(parseServerDevicePermissionV2(v2Permission({
      grants: { skill_types: ["*"], desktop_features: ["*"] },
    }), "device-1", 123)).toMatchObject({
      allowed_skill_types: ["*"],
      desktop_features: ["*"],
    });
  });

  test("round-trips v2 encrypted snapshots and rejects malformed stored data", () => {
    const snapshot = parseServerDevicePermissionV2(v2Permission(), "device-1", 123);
    expect(parseStoredDevicePermission(snapshot)).toEqual(snapshot);
    expect(parseStoredDevicePermission({ ...snapshot, allowed_skill_types: ["bad-type!"] }))
      .toBeNull();
  });

  test("accepts profile and schema changes at the same assignment version", () => {
    const fba = parseServerDevicePermissionV2(v2Permission({
      assignment_version: 1,
      profile: { id: "fba", revision: 1, labels: { "zh-CN": "FBA", "en-US": "FBA" } },
      grants: { skill_types: ["amazon_fba", "ziniao_browser", "default"], desktop_features: ["erp_dashboard"] },
    }), "device-1", 123);
    expect(validatePermissionUpdate(fba, { ...fba, permission_profile: "direct" })).toBe(true);
    expect(validatePermissionUpdate(fba, { ...fba, permission_schema: 1 })).toBe(true);
    expect(validatePermissionUpdate(fba, { ...fba, profile_labels: { ...fba.profile_labels, "en-US": "Updated label" } })).toBe(true);
  });

  test("only reports effective changes across repeat verifications and version changes", () => {
    const snapshot = parseServerDevicePermissionV2(v2Permission({
      assignment_version: 5,
      profile: { ...v2Permission().profile, revision: 5 },
    }), "device-1", 123);
    for (const metadata of [{ verified_at: 999 }, { permission_version: 6 }, { permission_version: 1 }, { profile_revision: 0 }]) {
      const next = { ...snapshot, ...metadata };
      expect(validatePermissionUpdate(snapshot, next)).toBe(false);
      expect(validatePermissionUpdate(snapshot, { ...next, allowed_skill_types: [] })).toBe(true);
    }
    expect(validatePermissionUpdate(snapshot, { ...snapshot, allowed_skill_types: [...snapshot.allowed_skill_types].reverse() })).toBe(false);
  });

  test("can retire the direct compatibility profile without bumping the assignment version", () => {
    const direct = parseServerDevicePermissionV2(v2Permission({
      profile: { id: "direct", revision: 1, labels: { "zh-CN": "直接授权", "en-US": "Direct grants" } },
    }), "device-1", 123);
    const profileless = parseServerDevicePermissionV2(v2Permission({ profile: null }), "device-1", 124);
    expect(validatePermissionUpdate(direct, profileless)).toBe(true);
    expect(validatePermissionUpdate(profileless, { ...profileless, verified_at: 125 })).toBe(false);
  });

  test("compares business grants when both snapshots provide them", () => {
    const old = parseStoredDevicePermission(parseServerDevicePermissionV2(v2Permission(), "device-1", 123))!;
    const next = { ...old, server_capabilities: ["mabang_read"], erp_actions: [], verified_at: 124 };
    expect(permissionSnapshotsEqual(old, next)).toBe(true);
    expect(permissionSnapshotsEqual(next, old)).toBe(true);
    expect(validatePermissionUpdate(next, { ...next, server_capabilities: [] })).toBe(true);
    expect(validatePermissionUpdate(next, { ...next, erp_actions: ["purchase_import"] })).toBe(true);
  });
});

test("complete context cache preserves business grants, rejects partial metadata and keeps legacy grants unknown", () => {
  const context = { response_schema: "lxe.device-context.v1", device: { id: "device-1", kind: "managed_device", display_name: "Device", wireguard_ip: "10.88.0.8" },
    permission: { ...v2Permission(), grants: { skill_types: ["replenishment"], desktop_features: [], server_capabilities: ["mabang_read"], erp_actions: [] } } };
  const snapshot = parseDeviceContext(context, undefined, undefined, 123);
  snapshot.observed_device!.server_url = "http://10.88.0.1:8000";
  expect(parseStoredDevicePermission(snapshot)).toEqual(snapshot);
  expect(parseStoredDevicePermission({ ...snapshot, erp_actions: undefined })).toBeNull();
  expect(parseStoredDevicePermission({ ...snapshot, observed_device: { ...snapshot.observed_device, id: "other" } })).toBeNull();
  expect(parseStoredDevicePermission(parseServerDevicePermissionV2(v2Permission(), "device-1", 123))?.server_capabilities).toBeUndefined();
  expect(() => parseDeviceContext({ ...context, device: { ...context.device, wireguard_ip: "garbage" } }, undefined, undefined, 123)).toThrow("identity");
});

test.each(["feishu_user", "account_user", "managed_device", "system_administrator"])("%s validates both live and stored principal addresses", kind => {
  const account = kind === "feishu_user" || kind === "account_user";
  const device = { kind, id: "principal", display_name: "Principal", wireguard_ip: account ? "" : "fd00::1" };
  const context = { response_schema: "lxe.device-context.v1", device,
    permission: v2Permission({ grants: { skill_types: [], desktop_features: [], server_capabilities: [], erp_actions: [] } }) };
  const snapshot = parseDeviceContext(context, undefined, undefined, 123);
  snapshot.observed_device!.server_url = "https://company.test";
  expect(parseStoredDevicePermission(snapshot)).toEqual(snapshot);
  for (const invalid of [null, " ", "invalid", account ? "10.88.0.1" : ""]) {
    expect(() => parseDeviceContext({ ...context, device: { ...device, wireguard_ip: invalid } }, undefined, undefined, 123)).toThrow("identity");
    expect(parseStoredDevicePermission({ ...snapshot, observed_device: { ...snapshot.observed_device, wireguard_ip: invalid } })).toBeNull();
  }
});
