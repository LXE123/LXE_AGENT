import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopCloudPanel } from "../../src/desktop/cloud-panel";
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

test.each(["zh", "en"] as const)("enrolled account mode hides portals and displays the active and expired identity (%s)", language => {
  const t = UI_TEXT[language];
  const cloud = cloudState({auth_mode:"account", configured:true, account_expired:true, permission_status:"denied",
    device_context:{server_url:"https://company.test",device:null,pending_device:null,skill_types:[],erp_actions:null,server_capabilities:null}});
  const noop = () => {};
  const html = renderToStaticMarkup(<I18nContext.Provider value={t}><DesktopCloudPanel cloud={cloud}
    headingRef={{current:null}} activating={false} enrollment={null} password="" enrollmentError=""
    onActivate={noop} onOpenDestination={noop} onPasswordChange={noop} onPrepareDependencies={noop} onRetry={noop}
    onRefreshContext={noop} onConfirmDevice={noop} onSelect={noop} onSwitchBinding={noop} /></I18nContext.Provider>);
  expect(html).not.toContain("desktop-cloud-shortcuts");
  expect(html).not.toContain("desktop-cloud-activation");
  expect(html).toContain(t.desktop.account.expired);
  expect(html).toContain(t.desktop.account.identity);
  expect(html).toContain(t.desktop.account.deviceFallback);
});
