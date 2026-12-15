import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  DesktopCloudState, DesktopHealth,
  DesktopModelProvider, DesktopSetupState,
} from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { focusSetting, type SettingTarget } from "./settings-search";
import { firstRunState } from "./model-access";
import { useCloudEnrollment } from "./use-cloud-enrollment";
import { clearIntegrationInput, desktopSettingsInput, settingsSaveAction, type SettingsSaveTarget } from "./settings-input";
import type { DesktopConfirmation } from "./confirmation-dialog";
import { desktopSuccessNotice, type DesktopNoticeState } from "./notice-model";
import { initialOnboardingDismissed, storeOnboardingDismissed } from "./onboarding-preference";
import { useLogisticsSettings } from "./use-logistics-settings";
import {
  withCredentialDraft, type CredentialDraft, type ModelProviderInfo,
  desktopSettingsForm, resetSettingsSection, hasLocalCredentialDraft, hasSettingsDraft,
  type DesktopIntegrationName, type DesktopSettingsFormSection, type DesktopSettingsFormValue, type DesktopSettingsSection, type ErpIntegrationName,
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
  const runtime = useRef({ ready: false, recoveries: 0 });
  const [cloud, setCloud] = useState<DesktopCloudState | null>(null);
  const [form, setForm] = useState<DesktopSettingsFormValue | null>(null);
  const [expandedProvider, setExpandedProvider] = useState<DesktopModelProvider | null>(null);
  const [activeErp, setActiveErp] = useState<ErpIntegrationName>("mabangTms");
  const [activeSettingsSection, setActiveSettingsSection] = useState<DesktopSettingsSection>("general");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const logistics = useLogisticsSettings(desktop, settingsOpen || (!setup?.complete && !onboardingDismissed && activeSettingsSection === "logistics"));
  const [logisticsLeave, setLogisticsLeave] = useState<(() => void) | null>(null);
  const [updateCheckRequest, setUpdateCheckRequest] = useState(0);
  const [pendingSave, setPendingSave] = useState<SettingsSaveTarget | null>(null);
  const saving = pendingSave !== null;
  const credentialBusy = pendingSave === "credential" || pendingSave === "deleteCredential";
  const [restarting, setRestarting] = useState(false);
  const [confirmation, setConfirmation] = useState<DesktopConfirmation | null>(null);
  const feedbackSection = activeSettingsSection === "erp" ? activeErp
    : activeSettingsSection === "models" && expandedProvider ? expandedProvider : activeSettingsSection;
  const [notice, setNotice] = useState<(DesktopNoticeState & { section: typeof feedbackSection }) | null>(null);
  const [failure, setFailure] = useState<{ message: string; section?: typeof feedbackSection; source?: "restart" } | null>(null);
  const setError = (message: string, section?: typeof feedbackSection): void =>
    setFailure(message ? { message, section } : null);
  const error = failure && (!failure.section || failure.section === feedbackSection) ? failure.message : "";
  const [selectingMedia, setSelectingMedia] = useState(false);
  const [appGeneration, setAppGeneration] = useState(0);
  const sectionHeadingRef = useRef<HTMLHeadingElement>(null);
  const noticeSequence = useRef(0);
  const showSuccessNotice = (message: string): void => {
    noticeSequence.current += 1;
    setNotice({ ...desktopSuccessNotice(noticeSequence.current, message), section: feedbackSection });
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
  const confirmLogisticsLeave = (): void => {
    if (!logisticsLeave) return;
    logistics.discard();
    setLogisticsLeave(null);
    logisticsLeave();
  };
  const enrollment = useCloudEnrollment({ desktop, cloud, setCloud, setError, showSuccessNotice });

  function updateHealth(next: DesktopHealth) {
    const ready = next.gateway === "ready" && next.agent_cli === "ready";
    if (ready && !runtime.current.ready) {
      runtime.current.recoveries++;
      setFailure(current => current?.source === "restart" ? null : current);
    }
    runtime.current.ready = ready;
    setHealth(next);
  }

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    let receivedStatus = false;
    void Promise.all([desktop.getSetupState(), desktop.getHealth(), desktop.getCloudState()]).then(([
      nextSetup,
      nextHealth,
      nextCloud,
    ]) => {
      if (cancelled) return;
      setSetup(nextSetup);
      if (!receivedStatus) updateHealth(nextHealth);
      // A live identity change may arrive while the initial health or setup read is pending.
      setCloud(current => current ?? nextCloud);
      setForm(desktopSettingsForm(nextSetup));
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
    });
    const unsubscribeHealth = desktop.onStatusChanged((nextHealth) => {
      if (cancelled) return;
      receivedStatus = true;
      updateHealth(nextHealth);
      void desktop.getSetupState().then((nextSetup) => {
        if (cancelled) return;
        // Health updates can arrive during a credential save. Only an explicit action resets drafts.
        setSetup(nextSetup);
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

  const firstRun = setup && cloud ? firstRunState(setup, cloud) : "login";
  // A late company sync must not dismiss an API key being edited.
  const skipWelcome = firstRun === "ready" && !credentialBusy && !(form && hasLocalCredentialDraft(form));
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

  const clearFeedback = () => {
    setNotice(null);
    setError("");
  };
  const updateForm = (patch: Partial<DesktopSettingsFormValue>): void => {
    clearFeedback();
    setForm(current => current ? { ...current, ...patch } : current);
  };
  const cancelSection = (section: DesktopSettingsFormSection) => {
    if (saving) return;
    clearFeedback();
    setForm(current => current && resetSettingsSection(current, setup, section));
  };
  const baseline = desktopSettingsForm(setup);
  const keyDraft = hasLocalCredentialDraft(form);
  const { cloudEnrollment, cloudPassword, cloudBindingDialogOpen } = enrollment.state;
  const enrollmentDraft = !cloudBindingDialogOpen && (cloudEnrollment !== null || cloudPassword.length > 0);
  const closeBlocked = saving || (enrollment.state.cloudActivating && enrollmentDraft) || (activeSettingsSection === "logistics" && logistics.mutating);
  const dismissSettings = (): void => {
    setConfirmation(null);
    setNotice(null);
    setExpandedProvider(null);
    enrollment.reset();
    setSettingsOpen(false);
    setUpdateCheckRequest(0);
  };
  const closeSettings = (): void => {
    if (closeBlocked) return;
    leaveLogistics(() => {
      if (keyDraft || enrollmentDraft || hasSettingsDraft(form, baseline)) {
        setConfirmation({ kind: "discard-settings" });
        return;
      }
      dismissSettings();
    });
  };
  const selectProvider = (provider: DesktopModelProvider | null) => {
    if (saving) return;
    clearFeedback();
    setExpandedProvider(provider);
  };
  const editCredential = (info: ModelProviderInfo, patch: Partial<CredentialDraft> | null) => {
    if (saving) return;
    clearFeedback();
    setForm(current => current && withCredentialDraft(current, info, patch));
  };
  const persist = async (
    target: DesktopSettingsFormSection | { action: "credential" | "deleteCredential"; info: ModelProviderInfo },
    submit: () => Promise<DesktopSetupState>, success?: string,
  ): Promise<void> => {
    if (saving) return;
    setPendingSave(typeof target === "string" ? target : target.action);
    clearFeedback();
    try {
      const next = await submit();
      queryClient.clear();
      setSetup(next);
      setForm(current => {
        if (!current) return desktopSettingsForm(next);
        return typeof target === "string"
          ? resetSettingsSection(current, next, target)
          : withCredentialDraft(current, target.info, null);
      });
      updateHealth(await desktop.getHealth());
      setAppGeneration(value => value + 1);
      if (!onboardingDismissed && typeof target !== "string" && target.action === "credential") {
        dismissOnboarding();
      } else if (success) showSuccessNotice(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause), feedbackSection);
    } finally {
      setPendingSave(null);
    }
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
  const selectMediaSource = async (kind: "image" | "video", source: "local" | "cloud") => {
    if (saving || selectingMedia) return;
    setSelectingMedia(true);
    clearFeedback();
    try { setSetup(await desktop.selectMediaSource(kind, source)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e), feedbackSection); }
    finally { setSelectingMedia(false); }
  };
  const saveLocalCredential = (info: ModelProviderInfo): void => {
    const { provider, label } = info;
    const draft = form.credentialDrafts[provider];
    if (!draft?.apiKey.trim() || (provider === "bailian" && !draft.workspaceId.trim())) return;
    void persist({ action: "credential", info }, () => desktop.saveLocalModelCredential({
      provider, api_key: draft.apiKey.trim(),
      ...(provider === "bailian" && { workspace_id: draft.workspaceId.trim() }),
    }), t.desktop.base.savedLocalKey(label));
  };
  const persistSection = (section: DesktopSettingsFormSection): void => {
    const label = section === "general" ? t.desktop.base.workspace : t.desktop.sectionTitles[section];
    void persist(section, () => desktop.saveSetup(desktopSettingsInput(section, form, setup, desktop.platform)),
      t.desktop.settings.saved(label));
  };
  const saveAction = (section: DesktopSettingsFormSection) =>
    settingsSaveAction({ section, form, baseline, pending: pendingSave });
  const save = (section: DesktopSettingsFormSection): void => {
    const action = saveAction(section);
    if (action === "confirmDiagnostic") setConfirmation({ kind: "diagnostic" });
    if (action === "save") persistSection(section);
  };
  const clearIntegration = (name: DesktopIntegrationName): void => {
    setConfirmation({ kind: "clear-integration", integration: name, label: t.desktop.integrationNames[name] });
  };
  const deleteLocalCredential = (info: ModelProviderInfo): void => {
    if (saving || form.credentialDrafts[info.provider]) return;
    setConfirmation({ kind: "delete-local-model", provider: info.provider, label: info.label });
  };
  const confirmPendingAction = (): void => {
    const pending = confirmation;
    if (!pending) return;
    setConfirmation(null);
    if (pending.kind === "discard-settings") {
      setForm(baseline);
      dismissSettings();
    } else if (pending.kind === "diagnostic") {
      persistSection("logging");
    } else if (pending.kind === "clear-integration") {
      void persist(pending.integration, () => desktop.saveSetup(clearIntegrationInput(setup, pending.integration)));
    } else {
      const info = setup.local_model_providers.find(item => item.provider === pending.provider);
      if (!info) return;
      void persist({ action: "deleteCredential", info }, () => desktop.deleteLocalModelCredential(pending.provider),
        t.desktop.base.deletedLocalKey(pending.label));
    }
  };
  const restart = async (): Promise<void> => {
    setRestarting(true);
    setError("");
    const recoveries = runtime.current.recoveries;
    try {
      updateHealth(await desktop.restartAgent());
      queryClient.clear();
      setAppGeneration((value) => value + 1);
    } catch (cause) {
      // The IPC rejection can arrive after the runtime has already recovered.
      if (runtime.current.recoveries === recoveries) {
        setFailure({ source: "restart", section: "status", message: cause instanceof Error ? cause.message : String(cause) });
      }
    } finally {
      setRestarting(false);
    }
  };
  const selectSettingsSection = (section: DesktopSettingsSection, target?: SettingTarget): void => {
    const applySection = () => {
      if (target?.provider) setExpandedProvider(target.provider);
      if (target?.erp) setActiveErp(target.erp);
      if (section !== activeSettingsSection || target?.provider || target?.erp) {
        clearFeedback();
      }
      if (section !== "about") setUpdateCheckRequest(0);
      setActiveSettingsSection(section);
      const origin = document.activeElement;
      window.requestAnimationFrame(() => {
        // Don't take focus back if the user has already moved on.
        if (document.activeElement === origin || document.activeElement === document.body) {
          focusSetting(sectionHeadingRef.current, target);
        }
      });
    };
    if (section === activeSettingsSection) {
      applySection();
      return;
    }
    leaveLogistics(applySection);
  };
  const openSettings = (section: DesktopSettingsSection = "general"): void => {
    if (settingsOpen) return selectSettingsSection(section);
    setForm(desktopSettingsForm(setup));
    setNotice(null);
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
    clearFeedback();
    setForm(current => current && { ...current, credentialDrafts: {} });
    storeOnboardingDismissed();
    setOnboardingDismissed(true);
  });

  return {
    status: "ready" as const, desktop, setup, form, baseline, enrollmentDraft, expandedProvider, health, cloud,
    onboarding: !skipWelcome && !onboardingDismissed, firstRun,
    appGeneration, settingsOpen, activeSettingsSection, activeErp, sectionHeadingRef,
    logistics, logisticsLeavePending: logisticsLeave !== null,
    updateCheckRequest, saveAction, saving, selectingMedia, credentialBusy, restarting, confirmation, closeBlocked, error,
    notice: notice?.section === feedbackSection ? notice : null,
    ...enrollment.state,
    actions: {
      openSettings, closeSettings, selectSettingsSection,
      confirmLogisticsLeave, cancelLogisticsLeave: () => setLogisticsLeave(null),
      selectErp: (name: ErpIntegrationName) => {
        if (name === activeErp) return;
        clearFeedback();
        setActiveErp(name);
      },
      requestUpdateCheck: () => {
        selectSettingsSection("about");
        setUpdateCheckRequest(value => value + 1);
      },
      clearFeedback, updateForm, save, cancelSection, cancelEnrollment: enrollment.reset, selectWorkspace, selectZiniaoApp, selectZiniaoWebDriverDirectory, openLogsDirectory,
      selectMediaSource, selectProvider, editCredential, saveLocalCredential, deleteLocalCredential, clearIntegration,
      confirmPendingAction, cancelConfirmation: () => setConfirmation(null),
      dismissOnboarding, dismissNotice: () => setNotice(null),
      ...enrollment.actions,
      restart: () => { void restart(); },
    },
  };
}

export type DesktopSettings = Extract<ReturnType<typeof useDesktopSettings>, { status: "ready" }>;
