import type { DesktopModelProvider } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { ConfirmDialog } from "../shared/ui/dialog";
import type { DesktopIntegrationName } from "./settings-model";

export type DesktopConfirmation =
  | { kind: "diagnostic" }
  | { kind: "discard-settings" }
  | { kind: "switch-provider"; provider: DesktopModelProvider }
  | { kind: "clear-integration"; integration: DesktopIntegrationName; label: string }
  | { kind: "delete-local-model"; provider: DesktopModelProvider; label: string };

export function DesktopConfirmationDialog({
  settingsTheme,
  confirmation,
  onCancel,
  onConfirm,
}: {
  settingsTheme: boolean;
  confirmation: DesktopConfirmation | { kind: "clear-model-cache" };
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useUiText();
  const copy = t.desktop.confirm;
  function labels(): [title: string, description: string, confirmLabel: string] {
    switch (confirmation.kind) {
      case "discard-settings":
        return [copy.discardTitle, copy.discardDescription, copy.discardConfirm];
      case "switch-provider":
        return [copy.switchProviderTitle, copy.switchProviderDescription, copy.switchProviderConfirm];
      case "diagnostic":
        return [copy.diagnosticTitle, copy.diagnosticDescription, copy.diagnosticConfirm];
      case "delete-local-model":
        return [copy.deleteKeyTitle(confirmation.label), copy.deleteKeyDescription, copy.deleteKeyConfirm];
      case "clear-integration":
        return [copy.clearTitle(confirmation.label), copy.clearDescription(confirmation.label), copy.clearConfirm];
      case "clear-model-cache": {
        const access = t.desktop.cloud.nativeAccess;
        return [access.clearCache, access.cacheHint, access.clearConfirm];
      }
    }
  }
  const [title, description, confirmLabel] = labels();
  return <ConfirmDialog className={`desktop-confirm-dialog${settingsTheme ? " desktop-settings-theme" : ""}`}
    title={title} description={description} tone={confirmation.kind === "diagnostic" ? "primary" : "danger"}
    confirmLabel={confirmLabel}
    cancelLabel={t.desktop.cancel} onCancel={onCancel} onConfirm={onConfirm} />;
}
