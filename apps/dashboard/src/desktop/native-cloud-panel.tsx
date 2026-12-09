import { Panel } from "../shared/ui/surface";
import { Notice } from "../shared/ui/notice";
import { Button } from "../shared/ui/button";
import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { useState } from "react";
import { useUiText } from "../shared/i18n";

export function NativeCloudPanel({ cloud }: { cloud: DesktopCloudState }) {
  const desktop = useUiText().desktop;
  const t = desktop.cloud.nativeAccess;
  const access = cloud.native_access;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!access) return null;
  const modelStatus = cloud.auth_mode === "account" && access.status === "connected"
    && access.model_status === "unavailable" && !access.last_error
    ? desktop.account.noModel : t.models[access.model_status];
  const accessError = error || (!cloud.account_expired && access.last_error);
  return <Panel title={t.title} headingLevel={3}><div className="desktop-device-context native-cloud-access">
    <p className="device-permission-note" role="status">{t.states[access.status]} · {modelStatus}</p>
    {access.verified_at > 0 ? <p className="device-permission-checked">{t.checked} · {new Date(access.verified_at * 1000).toLocaleString(t.locale)}</p> : null}
    {accessError ? <Notice tone="danger">{accessError}</Notice> : null}
    <p className="device-permission-note">{t.cacheHint}</p>
    <Button variant="danger" className="native-cloud-clear" disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try { await window.lxe?.desktop.clearCloudModelCache(); }
      catch (e) { setError(e instanceof Error ? e.message : String(e)); }
      finally { setBusy(false); }
    }}>{t.clearCache}</Button>
  </div></Panel>;
}
