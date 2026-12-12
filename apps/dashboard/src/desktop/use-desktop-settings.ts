import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  DesktopCloudState, DesktopHealth,
  DesktopModelProvider, DesktopSetupState,
} from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { useCloudEnrollment } from "./use-cloud-enrollment";
import { clearIntegrationInput, desktopSettingsInput, settingsSaveAction } from "./settings-input";
import type { DesktopConfirmation } from "./confirmation-dialog";
import { desktopSuccessNotice, type DesktopNoticeState } from "./notice-model";
import { initialOnboardingDismissed, storeOnboardingDismissed } from "./onboarding-preference";
import {
  desktopSettingsForm, desktopSettingsFormAfterClear,
  type DesktopIntegrationName, type DesktopSettingsFormValue, type DesktopSettingsSection, type ErpIntegrationName,
} from "./settings-model";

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
  const [updateCheckRequest, setUpdateCheckRequest] = useState(0);
  const [saving, setSaving] = useState(false);
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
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
  const enrollment = useCloudEnrollment({ desktop, cloud, setCloud, setError, showSuccessNotice });
  const closeSettings = (): void => {
    setConfirmation(null);
    enrollment?.reset();
    setSettingsOpen(false);
    setUpdateCheckRequest(0);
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
      // A live identity change may arrive while the initial health or setup read is pending.
      setCloud(current => current ?? nextCloud);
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

  const cloudVerified = cloud && !cloud.account_expired && !cloud.device_context?.pending_device
    && (cloud.permission_status === "verified" || cloud.permission_status === "unassigned");
  const skipWelcome = setup?.complete || cloudVerified;
  useEffect(() => {
    if (!settingsOpen || !notice?.autoDismissMs) return;
    const noticeId = notice.id;
    const timer = window.setTimeout(() => {
      setNotice((current) => current?.id === noticeId ? null : current);
    }, notice.autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [notice, settingsOpen]);

  useEffect(() => {
    if (!skipWelcome || onboardingDismissed) return;
    storeOnboardingDismissed();
    setOnboardingDismissed(true);
  }, [skipWelcome, onboardingDismissed]);
  if (!desktop || !enrollment) return { status: "fatal" as const };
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
    setForm((current) => current ? { ...current, localApiKey: "",
      bailianWorkspaceId: next.local_model_providers.find(item => item.provider === "bailian")?.workspace_id ?? "" } : desktopSettingsForm(next));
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
  const saveLocalCredential = async (): Promise<void> => {
    const apiKey = form.localApiKey.trim();
    if (!apiKey || credentialBusy) return;
    const provider = form.localProvider;
    setCredentialBusy(true);
    setError("");
    try {
      await refreshCredentialSetup(await desktop.saveLocalModelCredential({ provider, api_key: apiKey,
        ...(provider === "bailian" && { workspace_id: form.bailianWorkspaceId.trim() }) }));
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
      await refreshSetup(await desktop.saveSetup(desktopSettingsInput(form, setup, desktop.platform)));
      closeSettings();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };
  const saveAction = settingsSaveAction({ section: activeSettingsSection, form, setup, saving, credentialBusy });
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (saveAction === "confirmDiagnostic") setConfirmation({ kind: "diagnostic" });
    if (saveAction === "save") void persistSetup();
  };
  const performClearIntegration = async (name: DesktopIntegrationName): Promise<void> => {
    setSaving(true);
    setError("");
    try {
      const input = clearIntegrationInput(form, setup, name);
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
    setActiveSettingsSection(section);
    window.requestAnimationFrame(() => sectionHeadingRef.current?.focus());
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
  const dismissOnboarding = (): void => {
    storeOnboardingDismissed();
    setOnboardingDismissed(true);
  };

  return {
    status: "ready" as const, desktop, setup, form, health, cloud,
    onboarding: !skipWelcome && !onboardingDismissed,
    appGeneration, settingsOpen, activeSettingsSection, activeErp, sectionHeadingRef,
    updateCheckRequest, saveAction, saving, credentialBusy, restarting, confirmation, notice, error,
    ...enrollment.state,
    actions: {
      openSettings, closeSettings, selectSettingsSection, selectErp: setActiveErp,
      requestUpdateCheck: () => setUpdateCheckRequest(value => value + 1),
      updateForm, save, selectWorkspace, selectZiniaoApp, selectZiniaoWebDriverDirectory, openLogsDirectory,
      saveLocalCredential, deleteLocalCredential, clearIntegration,
      confirmPendingAction, cancelConfirmation: () => setConfirmation(null),
      dismissOnboarding, dismissNotice: () => setNotice(null),
      ...enrollment.actions,
      restart: () => { void restart().catch(cause => setError(cause instanceof Error ? cause.message : String(cause))); },
    },
  };
}

export type DesktopSettings = Extract<ReturnType<typeof useDesktopSettings>, { status: "ready" }>;
