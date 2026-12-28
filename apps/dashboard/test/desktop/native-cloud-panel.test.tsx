import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopAccountProfile, DesktopCloudState } from "@lxe/desktop-protocol";
import { CloudIdentityCard } from "../../src/desktop/cloud-identity-card";
import { cloudIdentity } from "../../src/desktop/cloud-identity";
import { I18nContext, UI_TEXT } from "../../src/shared/i18n";
import { cloudState } from "./settings-fixture-data";
import { renderCloudSettings } from "./render-cloud-settings";

function renderIdentity(cloud: DesktopCloudState, profile: DesktopAccountProfile | null = null, language: "zh" | "en" = "zh") {
  const account = { profile, getAccountAvatar: async () => null, busy: null, readFailed: false, error: "", run: async () => {}, cancel: async () => {} };
  return renderToStaticMarkup(<I18nContext.Provider value={UI_TEXT[language]}>
    <CloudIdentityCard account={account} cloud={cloud} identity={cloudIdentity(cloud, profile)} busy={false}
      onRefresh={() => {}} onConfirm={() => {}} onOpenEnrollment={() => {}} />
  </I18nContext.Provider>);
}
test.each(["zh", "en"] as const)("native access separates directory binding and renders messages as text (%s)", language => {
  const t = UI_TEXT[language];
  const cloud = cloudState({
    configured: false, connection: "unsupported", native_access: { status: "offline", model_status: "cached",
      is_admin: false, verified_at: 100, last_error: "<script>bad()</script>" },
  });
  const html = renderIdentity(cloud, null, language);
  expect(html).toContain(t.desktop.cloud.nativeAccess.models.cached);
  expect(html).not.toContain(t.desktop.cloud.nativeAccess.clearCache);
  expect(renderCloudSettings(cloud, language)).not.toContain(t.desktop.cloud.nativeAccess.clearCache);
  expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
  expect(html).not.toContain("<script>");
  expect(html).not.toContain(t.desktop.cloud.unsupportedHint);
});

test.each(["zh", "en"] as const)("account model assignment guidance depends on the sync error (%s)", language => {
  const t = UI_TEXT[language];
  const render = (last_error: string) => renderIdentity(cloudState({ auth_mode: "account", native_access: {
      status: "connected", model_status: "unavailable", last_error, verified_at: 1, is_admin: false,
    } }), null, language);
  expect(render("")).toContain(renderToStaticMarkup(<>{t.desktop.account.noModel}</>));
  const error = "HTTP 503: temporary outage";
  const html = render(error);
  expect(html).toContain(error);
  expect(html).toContain(t.desktop.cloud.nativeAccess.models.unavailable);
  expect(html).not.toContain(renderToStaticMarkup(<>{t.desktop.account.noModel}</>));
});

test("a loaded Feishu profile takes precedence over the recognized device", () => {
  const html = renderIdentity(cloudState(), { name: "Sales user", departments: ["Sales"], department_sync_status: "ok" });
  expect(html).toContain("Sales user");
  expect(html).toContain("退出登录");
  expect(html).not.toContain("Finance-PC-01");
  expect(html).not.toContain("使用飞书登录");
});

test("profile expiry suppresses the native error even before the cloud state reports expiry", () => {
  const last_error = "Fixture native access error";
  const cloud = cloudState({ auth_mode: "account", account_expired: false,
    native_access: { ...cloudState().native_access!, last_error } });
  const profile: DesktopAccountProfile = { name: "Sales user", departments: [], department_sync_status: "ok" };
  expect(renderIdentity(cloud, profile, "en")).toContain(last_error);
  const expired = renderIdentity(cloud, { ...profile, expired: true }, "en");
  expect(expired).not.toContain(last_error);
  expect(expired).toContain(UI_TEXT.en.desktop.account.expired);
});

test.each([true, false])("a recognized device offers secondary Feishu sign-in (enrolled: %s)", configured => {
  const html = renderIdentity(cloudState({ configured }));
  expect(html).toContain("Finance-PC-01");
  expect(html).toContain(configured ? "通过 WireGuard 设备接入" : "通过公司内网识别此设备");
  expect(html).toMatch(/data-variant="ghost"[^>]*>改用飞书账号登录</);
  expect(html).not.toContain('data-variant="primary"');
});

test("a disconnected identity offers primary login and a device file, with company pages and permissions hidden", () => {
  const cloud = cloudState({ configured: false, connection: "not_configured", native_access: undefined });
  const html = renderIdentity(cloud);
  expect(html).toContain("未连接云端");
  expect(html).toMatch(/data-variant="primary"[^>]*>使用飞书登录</);
  expect(html).toContain("在公司内网？导入设备文件");
  const page = renderCloudSettings(cloud);
  expect(page).not.toContain("desktop-cloud-shortcuts");
  expect(page).not.toContain("desktop-cloud-permissions");
  expect(page).not.toContain("desktop-cloud-cache");
  const withContext = renderCloudSettings({ ...cloud, device_context: {
    server_url: "", device: null, pending_device: null, skill_types: [], server_capabilities: null, erp_actions: null,
  } });
  expect(withContext).toContain("desktop-cloud-permissions");
  expect(withContext).not.toContain("desktop-cloud-shortcuts");
});

test.each(["zh", "en"] as const)("expired accounts retain binding details and lose all shortcuts (%s)", language => {
  const t = UI_TEXT[language];
  const cloud = cloudState({ auth_mode: "account", account_role: "admin", configured: true,
    account_expired: true, connection: "error", last_error: "Account expired", permission_status: "denied",
    native_access: { status: "denied", model_status: "unavailable", verified_at: 0, last_error: "Account expired", is_admin: false } });
  const html = renderCloudSettings(cloud, language);
  expect(html).not.toContain("desktop-cloud-shortcuts");
  expect(html).not.toContain("desktop-cloud-activation");
  expect(html).toContain(t.desktop.account.expired);
  expect(html).toContain(t.desktop.account.identity);
  expect(html).toContain(t.desktop.account.deviceFallback);
  expect(html).toContain('<details class="desktop-cloud-advanced">');
  expect(html).toContain("Finance-PC-01");
  expect(renderCloudSettings({ ...cloud, configured: false }, language)).toContain('<details class="desktop-cloud-advanced">');
  expect(html).not.toContain("Account expired");
});

test.each(["account", "device"] as const)("unified settings show only granted cards in %s mode", auth_mode => {
  const t = UI_TEXT.en.desktop;
  const accountMode = auth_mode === "account";
  const cloud = cloudState({ auth_mode, configured: !accountMode, account_role: "member" });
  const html = renderCloudSettings(cloud, "en");
  for (const label of ["Account &amp; Cloud", t.cloud.nativeAccess.states.connected,
    t.cloud.shortcuts.title, t.cloud.permission.details]) expect(html).toContain(label);
  expect(html).toContain('data-destination="erp_dashboard"');
  expect(html).not.toContain('data-destination="agent_dashboard"');
  expect(html).not.toContain('data-destination="admin_dashboard"');
  expect(html).toContain('<details class="desktop-cloud-advanced">');
  expect(html.includes(t.cloud.switchBinding)).toBe(!accountMode);
  expect(renderCloudSettings({ ...cloud, desktop_features: [] }, "en")).not.toContain("desktop-cloud-shortcuts");
  const offline = renderCloudSettings({ ...cloud, account_role: "admin",
    native_access: { ...cloud.native_access!, status: "offline", is_admin: !accountMode } }, "en");
  expect(offline).toContain(t.cloud.shortcuts.unavailable);
  const cards = offline.match(/<button\b[^>]*\bdata-destination="[^"]+"[^>]*>/g) ?? [];
  expect(cards).toHaveLength(3);
  for (const card of cards) expect(card).toContain("disabled");
});

test("Advanced opens for enrollment problems and stays closed for a healthy connection", () => {
  for (const patch of [{ configured: true, connection: "offline" }, { dependency_error: "Missing tool" },
    { dependency_state: "error" }, { configured: false, last_error: "Invalid file" }] satisfies Partial<DesktopCloudState>[]) {
    expect(renderCloudSettings(cloudState(patch))).toMatch(/<details class="desktop-cloud-advanced" open/);
  }
  expect(renderCloudSettings(cloudState(), "en", "Invalid enrollment")).toMatch(/<details class="desktop-cloud-advanced" open/);
  expect(renderCloudSettings(cloudState())).toContain('<details class="desktop-cloud-advanced">');
});
