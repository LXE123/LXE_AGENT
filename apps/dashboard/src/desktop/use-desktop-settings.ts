import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  DesktopCloudDestination, DesktopCloudEnrollmentSelection, DesktopCloudState, DesktopHealth,
  DesktopModelProvider, DesktopSetupInput, DesktopSetupState,
} from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { cloudIdentity } from "./cloud-identity";
import type { DesktopConfirmation } from "./confirmation-dialog";
import { desktopSuccessNotice, type DesktopNoticeState } from "./notice-model";
import { initialOnboardingDismissed, storeOnboardingDismissed } from "./onboarding-preference";
import { useLogisticsSettings } from "./use-logistics-settings";
import {
  desktopSettingsForm, desktopSettingsFormAfterClear, desktopSettingsSectionHasForm, desktopYacangCredentialsChanged,
  type DesktopIntegrationName, type DesktopSettingsFormValue, type DesktopSettingsSection, type ErpIntegrationName,
} from "./settings-model";

const hasText = (...values: string[]): boolean => values.some((value) => value.trim().length > 0);

export function useDesktopSettings() {
  const queryClient = useQueryClient();
  const t = useUiText();
  const desktop = window.lxe?.desktop;
  const [setup, setSetup] = useState<DesktopSetupState | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(
    () => initialOnboardingDismissed(),
  );
  const [health, setHealth] = useState<DesktopHealth | null>(null);
  const [cloud, setCloud] = useState<DesktopCloudState | null>(null);
  const [form, setForm] = useState<DesktopSettingsFormValue | null>(null);
  const [activeErp, setActiveErp] = useState<ErpIntegrationName>("mabangTms");
  const [activeSettingsSection, setActiveSettingsSection] = useState<DesktopSettingsSection>("account");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const logistics = useLogisticsSettings(desktop, settingsOpen || (!setup?.complete && !onboardingDismissed && activeSettingsSection === "logistics"));
  const [logisticsLeave, setLogisticsLeave] = useState<(() => void) | null>(null);
  const [updateCheckRequest, setUpdateCheckRequest] = useState(0);
  const [saving, setSaving] = useState(false);
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [cloudActivating, setCloudActivating] = useState(false);
  const [cloudEnrollment, setCloudEnrollment] = useState<DesktopCloudEnrollmentSelection | null>(null);
  const [cloudPassword, setCloudPassword] = useState("");
  const [cloudBindingDialogOpen, setCloudBindingDialogOpen] = useState(false);
  const [cloudEnrollmentError, setCloudEnrollmentError] = useState("");
  const [confirmation, setConfirmation] = useState<DesktopConfirmation | null>(null);
  const [notice, setNotice] = useState<DesktopNoticeState | null>(null);
  const [error, setError] = useState("");
  const [appGeneration, setAppGeneration] = useState(0);
  const sectionHeadingRef = useRef<HTMLHeadingElement>(null);
  const noticeSequence = useRef(0);
  const setupComplete = useRef<boolean | null>(null);
  const showSuccessNotice = (message: string): void => {
    noticeSequence.current += 1;
    setNotice(desktopSuccessNotice(noticeSequence.current, message));
  };
  const closeSettingsNow = (): void => {
    setConfirmation(null);
    setCloudBindingDialogOpen(false);
    setCloudEnrollment(null);
    setCloudPassword("");
    setCloudEnrollmentError("");
    setSettingsOpen(false);
    setUpdateCheckRequest(0);
  };
  const leaveLogistics = (proceed: () => void): void => {
    if (activeSettingsSection === "logistics" && logistics.mutating) return;
    if (logistics.dirty) {
      setLogisticsLeave(() => proceed);
      return;
    }
    logistics.discard();
    proceed();
  };
  const closeSettings = (): void => leaveLogistics(closeSettingsNow);
  const confirmLogisticsLeave = (): void => {
    if (!logisticsLeave) return;
    logistics.discard();
    setLogisticsLeave(null);
    logisticsLeave();
  };

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void Promise.all([desktop.getSetupState(), desktop.getHealth(), desktop.getCloudState()]).then(([
      nextSetup,
      nextHealth,
      nextCloud,
    ]) => {
      if (cancelled) return;
      setSetup(nextSetup);
      setupComplete.current = nextSetup.complete;
      setHealth(nextHealth);
      setCloud(nextCloud);
      setForm(desktopSettingsForm(nextSetup));
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
    });
    const unsubscribeHealth = desktop.onStatusChanged((nextHealth) => {
      if (cancelled) return;
      setHealth(nextHealth);
      void desktop.getSetupState().then((nextSetup) => {
        if (cancelled) return;
        const completeChanged = setupComplete.current !== nextSetup.complete;
        setupComplete.current = nextSetup.complete;
        setSetup(nextSetup);
        if (completeChanged) setForm(desktopSettingsForm(nextSetup));
      }).catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      });
    });
    const unsubscribeCloud = desktop.onCloudStateChanged((nextCloud) => {
      if (!cancelled) setCloud(nextCloud);
    });
    return () => {
      cancelled = true;
      unsubscribeCloud();
      unsubscribeHealth();
    };
  }, [desktop]);

  const inlineNotice = settingsOpen || (!setup?.complete && !onboardingDismissed);
  useEffect(() => {
    if (!inlineNotice || !notice?.autoDismissMs) return;
    const noticeId = notice.id;
    const timer = window.setTimeout(() => {
      setNotice((current) => current?.id === noticeId ? null : current);
    }, notice.autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [notice, inlineNotice]);

  useEffect(() => {
    if (!setup?.complete) return;
    storeOnboardingDismissed();
    setOnboardingDismissed(true);
  }, [setup?.complete]);
  if (!desktop) return { status: "fatal" as const };
  if (!setup || !form || !health || !cloud) return { status: "loading" as const, desktop, error };

  const updateForm = (patch: Partial<DesktopSettingsFormValue>): void => setForm((current) => current ? { ...current, ...patch } : current);
  const refreshSetup = async (next: DesktopSetupState, clearedIntegration?: DesktopIntegrationName): Promise<void> => {
    queryClient.clear();
    setupComplete.current = next.complete;
    setSetup(next);
    setForm((current) => current && clearedIntegration
      ? desktopSettingsFormAfterClear(current, next, clearedIntegration)
      : desktopSettingsForm(next));
    setHealth(await desktop.getHealth());
    setAppGeneration((value) => value + 1);
  };
  const refreshCredentialSetup = async (next: DesktopSetupState): Promise<void> => {
    queryClient.clear();
    setupComplete.current = next.complete;
    setSetup(next);
    setForm((current) => current ? { ...current, localApiKey: "" } : desktopSettingsForm(next));
    setHealth(await desktop.getHealth());
    setAppGeneration((value) => value + 1);
  };
  const selectWorkspace = async (): Promise<void> => {
    const selected = await desktop.selectWorkspace();
    if (selected) updateForm({ workspaceRoot: selected });
  };
  const selectZiniaoApp = async (): Promise<void> => {
    const selected = await desktop.selectZiniaoApp();
    if (selected) updateForm({ ziniaoAppPath: selected });
  };
  const selectZiniaoWebDriverDirectory = async (): Promise<void> => {
    const selected = await desktop.selectZiniaoWebDriverDirectory();
    if (selected) updateForm({ ziniaoWebDriverPath: selected });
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
    setCloudBindingDialogOpen(false);
    setCloudEnrollment(null);
    setCloudPassword("");
    setCloudEnrollmentError("");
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
    if (!cloudIdentity(cloud).usable) return;
    setError("");
    try {
      await desktop.openCloudDestination(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const baseInput = (): DesktopSetupInput => ({
    workspace_root: form.workspaceRoot,
    logging: { profile: form.logProfile, retention_days: form.logRetentionDays },
  });
  const formInput = (): DesktopSetupInput => {
    const ziniaoTouched = hasText(
      form.ziniaoCompany,
      form.ziniaoUsername,
      form.ziniaoPassword,
      form.ziniaoAppPath,
      form.ziniaoWebDriverPath,
    ) || setup.ziniao.configured;
    const mabangTmsTouched = hasText(form.mabangTmsAccount, form.mabangTmsPassword) || setup.mabangTms.configured;
    const yacangTouched = desktopYacangCredentialsChanged(form, setup);
    const shangmanTouched = hasText(form.shangmanTenantId, form.shangmanUsername, form.shangmanPassword) || setup.shangman.configured;
    const mabangTouched = hasText(form.mabangAccount, form.mabangPassword) || setup.mabang.configured;
    const feishuTouched = hasText(form.feishuAppId, form.feishuAppSecret) || setup.feishu.configured;
    return {
      ...baseInput(),
      ...(ziniaoTouched ? {
        ziniao: {
          action: "save" as const,
          company: form.ziniaoCompany,
          username: form.ziniaoUsername,
          ...(form.ziniaoPassword ? { password: form.ziniaoPassword } : {}),
          app_version: desktop.platform === "darwin" ? "v6" : form.ziniaoVersion,
          app_path: form.ziniaoAppPath,
          webdriver_path: form.ziniaoWebDriverPath,
        },
      } : {}),
      ...(mabangTmsTouched ? {
        mabangTms: { action: "save" as const, account: form.mabangTmsAccount,
          ...(form.mabangTmsPassword ? { password: form.mabangTmsPassword } : {}) },
      } : {}),
      ...(yacangTouched ? {
        yacang: { action: "save" as const, mobile: form.yacangMobile,
          ...(form.yacangPassword ? { password: form.yacangPassword } : {}) },
      } : {}),
      ...(shangmanTouched ? {
        shangman: { action: "save" as const, tenant_id: form.shangmanTenantId, username: form.shangmanUsername,
          ...(form.shangmanPassword ? { password: form.shangmanPassword } : {}),
        },
      } : {}),
      ...(mabangTouched ? {
        mabang: {
          action: "save" as const,
          account: form.mabangAccount,
          ...(form.mabangPassword ? { password: form.mabangPassword } : {}),
        },
      } : {}),
      ...(feishuTouched ? {
        feishu: {
          action: "save" as const,
          app_id: form.feishuAppId,
          ...(form.feishuAppSecret ? { app_secret: form.feishuAppSecret } : {}),
        },
      } : {}),
    };
  };
  const saveLocalCredential = async (): Promise<void> => {
    const apiKey = form.localApiKey.trim();
    if (!apiKey || credentialBusy) return;
    const provider = form.localProvider;
    setCredentialBusy(true);
    setError("");
    try {
      await refreshCredentialSetup(await desktop.saveLocalModelCredential({ provider, api_key: apiKey }));
      showSuccessNotice(t.desktop.base.savedLocalKey(
        setup.local_model_providers.find((item) => item.provider === provider)?.label ?? provider,
      ));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCredentialBusy(false);
    }
  };
  const performDeleteLocalCredential = async (provider: DesktopModelProvider): Promise<void> => {
    if (credentialBusy) return;
    setCredentialBusy(true);
    setError("");
    try {
      await refreshCredentialSetup(await desktop.deleteLocalModelCredential(provider));
      showSuccessNotice(t.desktop.base.deletedLocalKey(
        setup.local_model_providers.find((item) => item.provider === provider)?.label ?? provider,
      ));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCredentialBusy(false);
    }
  };
  const persistSetup = async (): Promise<void> => {
    setSaving(true);
    setError("");
    try {
      await refreshSetup(await desktop.saveSetup(formInput()));
      closeSettings();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (!desktopSettingsSectionHasForm(activeSettingsSection)) return;
    if (form.logProfile === "diagnostic" && setup.logging.profile !== "diagnostic") {
      setConfirmation({ kind: "diagnostic" });
      return;
    }
    void persistSetup();
  };
  const performClearIntegration = async (name: DesktopIntegrationName): Promise<void> => {
    setSaving(true);
    setError("");
    try {
      const input: DesktopSetupInput = {
        ...(setup.complete ? {
          workspace_root: setup.workspace_root,
          logging: {
            profile: setup.logging.profile,
            retention_days: setup.logging.retention_days,
          },
        } : {
          ...baseInput(),
          logging: {
            profile: setup.logging.profile,
            retention_days: setup.logging.retention_days,
          },
        }),
        [name]: { action: "clear" },
      };
      await refreshSetup(await desktop.saveSetup(input), name);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };
  const clearIntegration = (name: DesktopIntegrationName): void => {
    setConfirmation({ kind: "clear-integration", integration: name, label: t.desktop.integrationNames[name] });
  };
  const deleteLocalCredential = (provider: DesktopModelProvider): void => {
    if (credentialBusy) return;
    const label = setup.local_model_providers.find((item) => item.provider === provider)?.label ?? provider;
    setConfirmation({ kind: "delete-local-model", provider, label });
  };
  const confirmPendingAction = (): void => {
    const pending = confirmation;
    if (!pending) return;
    setConfirmation(null);
    if (pending.kind === "diagnostic") {
      void persistSetup();
    } else if (pending.kind === "clear-integration") {
      void performClearIntegration(pending.integration);
    } else {
      void performDeleteLocalCredential(pending.provider);
    }
  };
  const restart = async (): Promise<void> => {
    setRestarting(true);
    setError("");
    try {
      setHealth(await desktop.restartAgent());
      queryClient.clear();
      setAppGeneration((value) => value + 1);
    } finally {
      setRestarting(false);
    }
  };
  const selectSettingsSection = (section: DesktopSettingsSection): void => {
    if (section === activeSettingsSection) return;
    leaveLogistics(() => {
      setActiveSettingsSection(section);
      window.requestAnimationFrame(() => sectionHeadingRef.current?.focus());
    });
  };
  const openSettings = (section: DesktopSettingsSection = "status"): void => {
    setForm(desktopSettingsForm(setup));
    setActiveSettingsSection(section);
    setConfirmation(null);
    setError("");
    setSettingsOpen(true);
  };
  const openLogsDirectory = (): void => {
    void desktop.openLogsDirectory().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    });
  };
  const dismissOnboarding = (): void => leaveLogistics(() => {
    storeOnboardingDismissed();
    setOnboardingDismissed(true);
  });

  return {
    status: "ready" as const, desktop, setup, form, health, cloud,
    onboarding: !setup.complete && !onboardingDismissed,
    appGeneration, settingsOpen, activeSettingsSection, activeErp, sectionHeadingRef,
    logistics, logisticsLeavePending: logisticsLeave !== null,
    updateCheckRequest, saving, credentialBusy, restarting, confirmation, notice, error,
    cloudActivating, cloudEnrollment, cloudEnrollmentError, cloudPassword, cloudBindingDialogOpen,
    actions: {
      openSettings, closeSettings, selectSettingsSection, selectErp: setActiveErp,
      confirmLogisticsLeave, cancelLogisticsLeave: () => setLogisticsLeave(null),
      requestUpdateCheck: () => setUpdateCheckRequest(value => value + 1),
      updateForm, save, selectWorkspace, selectZiniaoApp, selectZiniaoWebDriverDirectory, openLogsDirectory,
      saveLocalCredential, deleteLocalCredential, clearIntegration,
      confirmPendingAction, cancelConfirmation: () => setConfirmation(null),
      dismissOnboarding, dismissNotice: () => setNotice(null),
      selectCloudEnrollment, activateCloudEnrollment, openCloudBindingDialog, closeCloudBindingDialog,
      setCloudPassword, retryCloudConnection, queryCloudContext, prepareCloudDependencies, openCloudDestination,
      restart: () => { void restart().catch(cause => setError(cause instanceof Error ? cause.message : String(cause))); },
    },
  };
}

export type DesktopSettings = Extract<ReturnType<typeof useDesktopSettings>, { status: "ready" }>;
