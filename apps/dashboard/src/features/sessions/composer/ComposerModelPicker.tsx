import { useMemo } from "react";
import { ChevronDown, Cloud, KeyRound } from "lucide-react";
import type { ModelPayload } from "../../../api/payloads";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { EmptyState } from "../../../shared/ui/feedback";
import { Menu, MenuItem, MenuItemRadio, MenuLabel, useMenu } from "../../../shared/ui/menu";
import { ProviderBrandMark } from "../../../shared/ui/provider-brand-mark";
import { Spinner } from "../../../shared/ui/spinner";
import { Tooltip } from "../../../shared/ui/tooltip";
import { conversationModelChoices, currentModelDisplayName, missingPersonalSelection, modelDisabledReasonLabel } from "../../models/model";

export type ModelSetup = {
  signedIn: boolean;
  mediaKeysOnly: boolean;
  openSettings: (section: "account" | "models") => void;
};

export function ComposerModelPicker({
  current,
  lastModel,
  disabled,
  loading,
  models,
  saving,
  setup,
  onChange,
}: {
  current: ModelPayload | null;
  lastModel?: string;
  disabled: boolean;
  loading: boolean;
  models: ModelPayload[];
  saving: boolean;
  setup?: ModelSetup;
  onChange: (provider: string, model: string, credentialSource: "local" | "cloud") => void;
}) {
  const t = useUiText();
  const { triggerProps, menuProps } = useMenu({ placement: "top-end" });
  const missing = loading ? null : missingPersonalSelection(current, lastModel);
  const choices = useMemo(() => conversationModelChoices(
    // The session and catalog can refresh separately after a key is removed.
    missing ? models.filter(row => row.credential_source !== "local" || row.provider !== missing.provider) : models,
    t.models.credentialCloud,
  ), [models, missing, t.models.credentialCloud]);
  const canChoose = current && choices.some(choice => choice.selectable);
  const triggerLabel = loading ? t.common.loading
    : missing ? currentModelDisplayName(missing)
    : setup ? t.models.setup
    : !current?.selectable ? (canChoose ? t.models.choose : t.models.pickerUnavailable)
    : current.credential_source === "cloud" ? t.models.credentialCloud : currentModelDisplayName(current);

  const buttonLabel = missing ? `${triggerLabel} · ${t.models.keyDeleted}`
    : !setup && current?.selectable ? `${t.models.currentModel}: ${triggerLabel}` : triggerLabel;
  const missingIcon = missing
    ? <ProviderBrandMark className="conversation-model-missing-mark" provider={missing.provider} size={ICON.sm} />
    : undefined;
  const missingItem = missing && (
    <MenuItemRadio checked disabled icon={missingIcon} description={t.models.keyDeleted} onSelect={() => {}}>
      {triggerLabel}
    </MenuItemRadio>
  );

  return (
    <div className="conversation-model-picker">
      <Tooltip content={missing ? triggerLabel : !setup && canChoose ? t.models.effectiveNextTurn : null}>
        <button
          {...triggerProps}
          data-key-missing={missing ? true : undefined}
          aria-label={buttonLabel}
          className="composer-toolbar-control conversation-model-trigger"
          disabled={disabled || loading || (!setup && !canChoose && !missing)}
          type="button"
        >
          {missingIcon ?? (!setup && current?.selectable && <ProviderBrandMark provider={current.provider} size={ICON.sm} />)}
          <span className="conversation-model-name">{triggerLabel}</span>
          {missing && <span className="conversation-model-key-status">{t.models.keyDeleted}</span>}
          {setup && <ChevronDown aria-hidden size={ICON.xs} />}
          {saving ? <Spinner size="sm" /> : null}
        </button>
      </Tooltip>
      {setup ? (
        <Menu {...menuProps} label={t.models.setup}>
          <MenuLabel>{t.models.noneAvailable}</MenuLabel>
          {missingItem}
          <MenuItem icon={Cloud} onSelect={() => setup.openSettings("account")}>
            {setup.signedIn ? t.models.viewCloud : t.models.signInForCloud}
          </MenuItem>
          <MenuItem icon={KeyRound} onSelect={() => setup.openSettings("models")}>{t.models.setupPersonalKey}</MenuItem>
        </Menu>
      ) : <Menu {...menuProps} label={t.models.model} className="conversation-model-menu">
        <MenuLabel>{t.models.model}</MenuLabel>
        <div className="conversation-model-options">
          {missingItem}
          {choices.length ? choices.map(choice => {
            const selected = current?.provider === choice.provider && current.model === choice.model
              && current.credential_source === choice.credentialSource;
            return <MenuItemRadio key={`${choice.provider}:${choice.model}:${choice.credentialSource}`}
              checked={selected} disabled={saving || !choice.selectable}
              icon={<ProviderBrandMark provider={choice.provider} size={ICON.sm} />}
              description={choice.subtitle}
              detail={choice.credentialSource === "cloud" ? <Cloud aria-hidden size={ICON.sm} /> : undefined}
              title={!choice.selectable && choice.disabledReason ? modelDisabledReasonLabel(t, choice.disabledReason) : undefined}
              onSelect={() => { if (!selected) onChange(choice.provider, choice.model, choice.credentialSource); }}>
              {choice.title}
            </MenuItemRadio>;
          }) : !missing && <EmptyState layout="inline">{t.models.modelOptionUnavailable}</EmptyState>}
        </div>
        <p className="conversation-model-menu-footer">{t.models.effectiveNextTurn}</p>
      </Menu>}
    </div>
  );
}
