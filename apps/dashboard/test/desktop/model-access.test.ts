import { expect, test } from "bun:test";
import { firstRunState, hasOnlyMediaKeys, supportsChat } from "../../src/desktop/model-access";
import { cloudState, setupState } from "./settings-fixture-data";

test("a provider with chat and generation stays in chat, tool-only keys cannot enable chat", () => {
  const providers = setupState().local_model_providers;
  const media = providers.filter(info => !supportsChat(info));
  expect(media.map(info => info.provider)).toEqual(["volcengine", "bailian"]);
  expect(providers.filter(supportsChat).map(info => info.provider)).toContain("openai");
  expect(hasOnlyMediaKeys([])).toBe(false);
  expect(hasOnlyMediaKeys(media)).toBe(true);
  expect(hasOnlyMediaKeys(providers)).toBe(false);
});

test("device identity and permission status do not imply a model is available", () => {
  const fresh = setupState({ complete: false });
  const cloud = cloudState();
  const access = cloud.native_access!;
  for (const permission_status of ["verified", "unassigned"] as const) {
    for (const model_status of ["unavailable", "upgrade_required"] as const) {
      const unavailable = { ...cloud, permission_status, native_access: { ...access, model_status } };
      expect(firstRunState(fresh, unavailable)).toBe("unavailable");
      expect(firstRunState(setupState({ credential_source: "cloud", managed_model_configured: true }), unavailable)).toBe("unavailable");
    }
  }
  expect(firstRunState(fresh, { ...cloud, native_access: { ...access, status: "checking", model_status: "pending" } })).toBe("syncing");
  expect(firstRunState(fresh, cloud)).toBe("ready");
  expect(firstRunState(fresh, { ...cloud, account_expired: true })).toBe("login");
  expect(firstRunState(setupState(), { ...cloud, account_expired: true })).toBe("ready");
});
