import { useState } from "react";
import { useUiText } from "../shared/i18n";
import { Button } from "../shared/ui/button";
import { Notice } from "../shared/ui/notice";
import { DesktopConfirmationDialog } from "./confirmation-dialog";

export function CloudModelCache() {
  const t = useUiText().desktop.cloud.nativeAccess;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function clearCache() {
    setConfirming(false);
    setBusy(true);
    setError("");
    try { await window.lxe?.desktop.clearCloudModelCache(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <>
    <div className="desktop-cloud-cache" data-setting="cache" tabIndex={-1}>
      <p className="desktop-form-hint">{t.cacheHint}</p>
      <Button variant="danger-soft" disabled={busy} onClick={() => setConfirming(true)}>{t.clearCache}</Button>
    </div>
    {error && <Notice tone="danger">{error}</Notice>}
    {confirming && <DesktopConfirmationDialog settingsTheme confirmation={{ kind: "clear-model-cache" }}
      onCancel={() => setConfirming(false)} onConfirm={clearCache} />}
  </>;
}
