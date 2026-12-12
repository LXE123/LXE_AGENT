import { useState } from "react";
import type {
  DesktopCloudDestination, DesktopCloudEnrollmentSelection, DesktopCloudState, LxeDesktopBridge,
} from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { cloudIdentity } from "./cloud-identity";

export function useCloudEnrollment({ desktop, cloud, setCloud, setError, showSuccessNotice }: {
  desktop: LxeDesktopBridge["desktop"] | undefined;
  cloud: DesktopCloudState | null;
  setCloud: (next: DesktopCloudState) => void;
  setError: (message: string) => void;
  showSuccessNotice: (message: string) => void;
}) {
  const t = useUiText();
  const [cloudActivating, setCloudActivating] = useState(false);
  const [cloudEnrollment, setCloudEnrollment] = useState<DesktopCloudEnrollmentSelection | null>(null);
  const [cloudPassword, setCloudPassword] = useState("");
  const [cloudBindingDialogOpen, setCloudBindingDialogOpen] = useState(false);
  const [cloudEnrollmentError, setCloudEnrollmentError] = useState("");
  if (!desktop) return null;

  const reset = () => {
    setCloudBindingDialogOpen(false);
    setCloudEnrollment(null);
    setCloudPassword("");
    setCloudEnrollmentError("");
  };
  const selectCloudEnrollment = async (): Promise<void> => {
    setCloudEnrollmentError("");
    try {
      const selection = await desktop.selectCloudEnrollment();
      if (selection) setCloudEnrollment(selection);
    } catch (cause) {
      setCloudEnrollmentError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const activateCloudEnrollment = async (): Promise<void> => {
    if (!cloudEnrollment) return;
    const switchingBinding = cloudBindingDialogOpen;
    setCloudActivating(true);
    setCloudEnrollmentError("");
    try {
      const nextCloud = await desktop.activateCloudEnrollment({
        enrollment_id: cloudEnrollment.enrollment_id,
        password: cloudPassword,
      });
      setCloud(nextCloud);
      if (nextCloud.configured) {
        setCloudEnrollment(null);
        setCloudPassword("");
        setCloudBindingDialogOpen(false);
        showSuccessNotice(switchingBinding
          ? nextCloud.connection === "connected"
            ? t.desktop.cloud.bindingDialog.switchedConnected(nextCloud.device_name)
            : t.desktop.cloud.bindingDialog.switchedRetry(nextCloud.device_name)
          : nextCloud.connection === "connected"
            ? t.desktop.cloud.activatedConnected
            : t.desktop.cloud.activatedRetry);
      }
    } catch (cause) {
      setCloud(await desktop.getCloudState());
      setCloudEnrollmentError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCloudActivating(false);
    }
  };
  const openCloudBindingDialog = (): void => {
    setError("");
    setCloudEnrollment(null);
    setCloudPassword("");
    setCloudEnrollmentError("");
    setCloudBindingDialogOpen(true);
  };
  const closeCloudBindingDialog = (): void => {
    if (cloudActivating) return;
    reset();
  };
  const retryCloudConnection = async (): Promise<void> => {
    setCloudActivating(true);
    setError("");
    try {
      setCloud(await desktop.retryCloudConnection());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCloudActivating(false);
    }
  };
  const queryCloudContext = async (confirm = false): Promise<void> => {
    setCloudActivating(true);
    setError("");
    try { setCloud(await (confirm ? desktop.confirmCloudDevice() : desktop.refreshCloudContext())); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setCloudActivating(false); }
  };
  const prepareCloudDependencies = async (): Promise<void> => {
    setCloudActivating(true);
    setCloudEnrollmentError("");
    try {
      setCloud(await desktop.prepareCloudDependencies());
    } catch (cause) {
      setCloudEnrollmentError(cause instanceof Error ? cause.message : String(cause));
      setCloud(await desktop.getCloudState());
    } finally {
      setCloudActivating(false);
    }
  };
  const openCloudDestination = async (destination: DesktopCloudDestination): Promise<void> => {
    if (!cloud || !cloudIdentity(cloud).usable) return;
    setError("");
    try {
      await desktop.openCloudDestination(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return {
    reset,
    state: {
      cloudActivating, cloudEnrollment, cloudEnrollmentError, cloudPassword, cloudBindingDialogOpen,
    },
    actions: {
      selectCloudEnrollment, activateCloudEnrollment, openCloudBindingDialog, closeCloudBindingDialog,
      setCloudPassword, retryCloudConnection, queryCloudContext, prepareCloudDependencies, openCloudDestination,
    },
  };
}
