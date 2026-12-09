import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopCloudPanel } from "../../src/desktop/cloud-panel";
import { AccountPanel } from "../../src/desktop/account-panel";
import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { NativeCloudPanel } from "../../src/desktop/native-cloud-panel";
import { I18nContext, UI_TEXT } from "../../src/shared/i18n";
import { cloudState } from "./settings-fixture-data";
test.each(["zh", "en"] as const)("native access separates directory binding and renders messages as text (%s)", language => {
  const t = UI_TEXT[language];
  const html = renderToStaticMarkup(<I18nContext.Provider value={t}><NativeCloudPanel cloud={cloudState({
    configured: false, connection: "unsupported", native_access: { status: "offline", model_status: "cached",
      is_admin: false, verified_at: 100, last_error: "<script>bad()</script>" },
  })} /></I18nContext.Provider>);
  expect(html).toContain(t.desktop.cloud.nativeAccess.models.cached);
  expect(html).toContain(t.desktop.cloud.nativeAccess.clearCache);
  expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
  expect(html).not.toContain("<script>");
  expect(html).not.toContain(t.desktop.cloud.unsupportedHint);
});

test.each(["zh", "en"] as const)("account model assignment guidance depends on the sync error (%s)", language => {
  const t = UI_TEXT[language];
  const render = (last_error: string) => renderToStaticMarkup(<I18nContext.Provider value={t}>
    <NativeCloudPanel cloud={cloudState({ auth_mode: "account", native_access: {
      status: "connected", model_status: "unavailable", last_error, verified_at: 1, is_admin: false,
    } })} />
  </I18nContext.Provider>);
  expect(render("")).toContain(t.desktop.account.noModel);
  const error = "HTTP 503: temporary outage";
  const html = render(error);
  expect(html).toContain(error);
  expect(html).toContain(t.desktop.cloud.nativeAccess.models.unavailable);
  expect(html).not.toContain(t.desktop.account.noModel);
});

function renderSettings(cloud: DesktopCloudState, language: "zh" | "en") {
  const t = UI_TEXT[language];
  const noop = () => {};
  const desktop = { getAccount: async () => null, signOutAccount: async () => {}, cancelAccountLogin: async () => {},
    signInAccount: async () => ({ name: "User", departments: [], department_sync_status: "ok" as const }) };
  return renderToStaticMarkup(<I18nContext.Provider value={t}><DesktopCloudPanel cloud={cloud}
    headingRef={{current:null}} activating={false} enrollment={null} password="" enrollmentError=""
    onActivate={noop} onOpenDestination={noop} onPasswordChange={noop} onPrepareDependencies={noop} onRetry={noop}
    onRefreshContext={noop} onConfirmDevice={noop} onSelect={noop} onSwitchBinding={noop}>
    <AccountPanel desktop={desktop} cloud={cloud} />
  </DesktopCloudPanel></I18nContext.Provider>);
}

test.each(["zh", "en"] as const)("expired accounts retain binding details and lose all shortcuts (%s)", language => {
  const t = UI_TEXT[language];
  const html = renderSettings(cloudState({ auth_mode: "account", account_role: "admin", configured: true,
    account_expired: true, permission_status: "denied" }), language);
  expect(html).not.toContain("desktop-cloud-shortcuts");
  expect(html).not.toContain("desktop-cloud-activation");
  expect(html).toContain(t.desktop.account.expired);
  expect(html).toContain(t.desktop.account.identity);
  expect(html).toContain(t.desktop.account.deviceFallback);
  expect(html).toContain('<details class="desktop-cloud-advanced">');
  expect(html).toContain("Finance-PC-01");
});

test.each(["account", "device"] as const)("unified settings show only granted cards in %s mode", auth_mode => {
  const t = UI_TEXT.en.desktop;
  const accountMode = auth_mode === "account";
  const cloud = cloudState({ auth_mode, configured: !accountMode, account_role: "member" });
  const html = renderSettings(cloud, "en");
  for (const label of ["Account &amp; Cloud", t.account.identity, t.cloud.nativeAccess.title,
    t.cloud.shortcuts.title, t.cloud.permission.contextTitle]) expect(html).toContain(label);
  expect(html).toContain('data-destination="erp_dashboard"');
  expect(html).not.toContain('data-destination="agent_dashboard"');
  expect(html).not.toContain('data-destination="admin_dashboard"');
  expect(html.includes('<details class="desktop-cloud-advanced">')).toBe(accountMode);
  expect(html.includes(t.cloud.switchBinding)).toBe(!accountMode);
  expect(renderSettings({ ...cloud, desktop_features: [] }, "en")).not.toContain("desktop-cloud-shortcuts");
  const offline = renderSettings({ ...cloud, account_role: "admin",
    native_access: { ...cloud.native_access!, status: "offline", is_admin: !accountMode } }, "en");
  expect(offline).toContain(t.cloud.shortcuts.unavailable);
  const cards = offline.match(/<button\b[^>]*\bdata-destination="[^"]+"[^>]*>/g) ?? [];
  expect(cards).toHaveLength(3);
  for (const card of cards) expect(card).toContain("disabled");
});
