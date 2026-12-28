import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopCloudPanel } from "../../src/desktop/cloud-panel";
import { I18nContext, UI_TEXT } from "../../src/shared/i18n";

const noop = () => {};
const desktop = { platform: "darwin" as const, getAccount: async () => null, getAccountAvatar: async () => null,
  signOutAccount: async () => {},
  cancelAccountLogin: async () => {}, signInAccount: async () => ({ name: "User", departments: [], department_sync_status: "ok" as const }) };

export function renderCloudSettings(cloud: DesktopCloudState, language: "zh" | "en" = "zh", enrollmentError = "") {
  return renderToStaticMarkup(<I18nContext.Provider value={UI_TEXT[language]}>
    <DesktopCloudPanel desktop={desktop} cloud={cloud} headingRef={{current:null}} activating={false}
      enrollment={null} password="" enrollmentError={enrollmentError} onActivate={noop} onOpenDestination={noop}
      onPasswordChange={noop} onPrepareDependencies={noop} onRetry={noop} onRefreshContext={noop}
      onConfirmDevice={noop} onSelect={noop} onSwitchBinding={noop} onCancelEnrollment={noop} />
  </I18nContext.Provider>);
}
