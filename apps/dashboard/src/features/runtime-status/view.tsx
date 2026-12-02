import { Button } from "../../shared/ui/button";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DesktopCloudState, DesktopHealth } from "@lxe/desktop-protocol";
import { Activity, Bot, Cloud, Radio, Server, X } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import "./theme.css";

import { useChannelHealthQuery } from "../../api/queries";
import type { ModelPayload } from "../../api/payloads";
import type { DesktopSettingsSection } from "../../desktop/settings-model";
import { formatDate } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import { currentModelDisplayName } from "../models/model";
import {
  aggregateAgentState,
  aggregateRuntimeTone,
  channelTone,
  cloudAggregateTone,
  cloudTone,
  componentTone,
  summarizeChannelState,
  type RuntimeTone,
} from "./model";

function RuntimeStatusItem({
  icon,
  label,
  meta,
  provider,
  tone,
  value,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  meta?: string;
  provider?: string;
  tone: RuntimeTone;
  value: string;
  onClick: () => void;
}) {
  const accessibleLabel = `${label}：${value}${meta ? `，${meta}` : ""}`;
  return (
    <button
      aria-label={accessibleLabel}
      className={`runtime-status-item tone-${tone}`}
      data-provider={provider}
      onClick={onClick}
      title={accessibleLabel}
      type="button"
    >
      <span className="runtime-status-icon" aria-hidden="true">{icon}</span>
      <span className="runtime-status-copy">
        <span className="runtime-status-label">{label}</span>
        <span className="runtime-status-value-line">
          <strong>{value}</strong>
          {meta ? <span className="runtime-status-meta">· {meta}</span> : null}
        </span>
      </span>
      <span className="runtime-status-dot" aria-hidden="true" />
    </button>
  );
}

export function RuntimeStatusPopover({
  currentModel,
  desktopCloud,
  desktopHealth,
  enabled,
  navigationKey,
  onOpenModels,
  onOpenSettings,
}: {
  currentModel: ModelPayload | null;
  desktopCloud: DesktopCloudState;
  desktopHealth: DesktopHealth;
  enabled: boolean;
  navigationKey: string;
  onOpenModels: () => void;
  onOpenSettings: (section: DesktopSettingsSection) => void;
}) {
  const t = useUiText();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const channelsQuery = useChannelHealthQuery(enabled);
  const agentState = aggregateAgentState(desktopHealth);
  const modelTone: RuntimeTone = currentModel?.configured ? "healthy" : currentModel ? "warning" : "neutral";
  const channelUnavailable = channelsQuery.isError && !channelsQuery.data;
  const channelState = summarizeChannelState(channelsQuery.data, channelUnavailable);
  const componentStates = t.home.componentStates;
  const channelStates = t.home.channelStates;
  const cloudRuntimeTone = desktopCloud.device_context
    ? (["verified", "unassigned"].includes(desktopCloud.permission_status) ? "healthy" : "warning") as RuntimeTone
    : cloudAggregateTone(desktopCloud.connection);
  const runtimeTone = aggregateRuntimeTone([
    modelTone,
    componentTone(desktopHealth.gateway),
    componentTone(agentState),
    channelTone(channelState),
    ...(cloudRuntimeTone ? [cloudRuntimeTone] : []),
  ]);
  const cloudCheckedAt = desktopCloud.device_context ? desktopCloud.permission_verified_at : desktopCloud.last_checked_at;
  const cloudChecked = cloudCheckedAt
    ? t.home.lastChecked(formatDate(cloudCheckedAt))
    : undefined;
  const triggerLabel = `${open ? t.home.closeRuntimeStatus : t.home.openRuntimeStatus}：${
    t.home.runtimeTones[runtimeTone]
  }`;

  useEffect(() => {
    setOpen(false);
  }, [navigationKey]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const closeAndRun = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div className="runtime-status-floating runtime-status-theme" ref={rootRef}>
      {open ? (
        <section
          aria-labelledby="runtime-status-popover-title"
          className="runtime-status-popover"
          id="runtime-status-popover"
          role="dialog"
        >
          <div className="runtime-status-popover-heading">
            <h3 id="runtime-status-popover-title">{t.home.runtimeStatus}</h3>
            <Button
              variant="ghost" size="sm"
              className="home-panel-link"
              onClick={() => closeAndRun(() => onOpenSettings("status"))}
            >
              {t.home.openStatusSettings}
            </Button>
          </div>
          <div aria-label={t.home.runtimeStatusAria} className="runtime-status-list" role="group">
            <RuntimeStatusItem
              icon={<ProviderBrandMark provider={currentModel?.provider} size={ICON.md} />}
              label={t.home.currentModel}
              meta={currentModelDisplayName(currentModel) || t.home.channelStates.unavailable}
              onClick={() => closeAndRun(onOpenModels)}
              provider={currentModel?.provider}
              tone={modelTone}
              value={currentModel?.label || t.home.channelStates.unavailable}
            />
            <RuntimeStatusItem
              icon={<Server size={ICON.md} />}
              label={t.home.gateway}
              onClick={() => closeAndRun(() => onOpenSettings("status"))}
              tone={componentTone(desktopHealth.gateway)}
              value={componentStates[desktopHealth.gateway]}
            />
            <RuntimeStatusItem
              icon={<Bot size={ICON.md} />}
              label={t.home.agent}
              onClick={() => closeAndRun(() => onOpenSettings("status"))}
              tone={componentTone(agentState)}
              value={componentStates[agentState]}
            />
            <RuntimeStatusItem
              icon={<Radio size={ICON.md} />}
              label={t.home.feishu}
              onClick={() => closeAndRun(() => onOpenSettings("feishu"))}
              tone={channelTone(channelState)}
              value={channelStates[channelState]}
            />
            <RuntimeStatusItem
              icon={<Cloud size={ICON.md} />}
              label={t.home.companyCloud}
              meta={cloudChecked}
              onClick={() => closeAndRun(() => onOpenSettings("cloud"))}
              tone={desktopCloud.device_context ? (["verified", "unassigned"].includes(desktopCloud.permission_status) ? "healthy" : "warning") : cloudTone(desktopCloud.connection)}
              value={desktopCloud.device_context ? t.desktop.cloud.permission.status[desktopCloud.permission_status] : t.home.cloudStates[desktopCloud.connection]}
            />
          </div>
        </section>
      ) : null}
      <button
        aria-controls="runtime-status-popover"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        className={`runtime-status-trigger tone-${runtimeTone}${open ? " is-open" : ""}`}
        onClick={() => setOpen((current) => !current)}
        ref={triggerRef}
        title={triggerLabel}
        type="button"
      >
        <span className="runtime-status-trigger-icons" aria-hidden="true">
          <Activity className="runtime-status-trigger-activity" size={ICON.lg} />
          <X className="runtime-status-trigger-close" size={ICON.lg} />
        </span>
        <span className="runtime-status-trigger-dot" aria-hidden="true" />
      </button>
    </div>
  );
}
