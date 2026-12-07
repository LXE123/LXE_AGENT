import type { DesktopModelProvider } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { ConfirmDialog } from "../shared/ui/dialog";
import type { DesktopIntegrationName } from "./settings-model";

export type DesktopConfirmation =
  | { kind: "diagnostic" }
  | { kind: "clear-integration"; integration: DesktopIntegrationName; label: string }
  | { kind: "delete-local-model"; provider: DesktopModelProvider; label: string };

export function DesktopConfirmationDialog({
  settingsTheme,
  confirmation,
  onCancel,
  onConfirm,
}: {
  settingsTheme: boolean;
  confirmation: DesktopConfirmation;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useUiText();
  const diagnostic = confirmation.kind === "diagnostic";
  const deletingKey = confirmation.kind === "delete-local-model";
  const title = diagnostic
    ? t.desktop.confirm.diagnosticTitle
    : deletingKey
      ? t.desktop.confirm.deleteKeyTitle(confirmation.label)
      : t.desktop.confirm.clearTitle(confirmation.label);
  const description = diagnostic
    ? t.desktop.confirm.diagnosticDescription
    : deletingKey
      ? t.desktop.confirm.deleteKeyDescription
      : t.desktop.confirm.clearDescription(confirmation.label);
  return <ConfirmDialog className={`desktop-confirm-dialog${settingsTheme ? " desktop-settings-theme" : ""}`}
    title={title} description={description} tone={diagnostic ? "primary" : "danger"}
    confirmLabel={diagnostic ? t.desktop.confirm.diagnosticConfirm : deletingKey ? t.desktop.confirm.deleteKeyConfirm : t.desktop.confirm.clearConfirm}
    cancelLabel={t.desktop.cancel} onCancel={onCancel} onConfirm={onConfirm} />;
}
