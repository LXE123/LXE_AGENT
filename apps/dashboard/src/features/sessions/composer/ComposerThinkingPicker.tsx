import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CircleHelp } from "lucide-react";
import type { ModelPayload } from "../../../api/payloads";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { Popover } from "../../../shared/ui/popover";
import { Spinner } from "../../../shared/ui/spinner";
import { Tooltip } from "../../../shared/ui/tooltip";
import { modelThinkingLevelLabel } from "../../models/model";

export function ComposerThinkingPicker({
  current,
  disabled,
  saving,
  onChange,
}: {
  current: ModelPayload | null;
  disabled: boolean;
  saving: boolean;
  onChange: (level: string) => void;
}) {
  const t = useUiText();
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const panelId = React.useId();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const levels = current?.thinking_levels ?? [];
  const selectedLevel = current?.thinking_state?.level || current?.thinking_default || levels[0] || "";
  const selectedLabel = current ? modelThinkingLevelLabel(current, selectedLevel) : "-";
  const editable = Boolean(current?.thinking_state?.editable && levels.length > 1);

  useLayoutEffect(() => {
    if (open) trackRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!editable) setOpen(false);
  }, [editable]);

  useEffect(() => {
    if (!open) setDragging(false);
  }, [open]);

  useEffect(() => {
    if (!dragging) setDragRatio(null);
  }, [dragging]);

  if (!current || levels.length === 0) return null;

  const selectedIndex = Math.max(0, levels.indexOf(selectedLevel));

  // Notches are pinned to the rail's two ends: the first level sits at 0% and
  // the last at 100%, so the extremes stay close to the track edges.
  const notchPosition = (index: number): number => (
    levels.length > 1 ? (index / (levels.length - 1)) * 100 : 50
  );

  // Keep the panel open while the user tries different levels.
  const applyLevel = (level: string) => {
    if (level !== selectedLevel) onChange(level);
  };

  const ratioAtClientX = (clientX: number): number | null => {
    const rail = trackRef.current;
    if (!rail || levels.length === 0) return null;
    const rect = rail.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  // While dragging, the knob tracks the pointer locally. Persisting only on
  // release avoids starting one request per pointer move and lets the gesture
  // reach its intended notch before the saving state disables the control.
  const slideToClientX = (event: React.PointerEvent<HTMLDivElement>): number | null => {
    if (disabled || saving) return null;
    const ratio = ratioAtClientX(event.clientX);
    if (ratio === null) return null;
    setDragRatio(ratio);
    return ratio;
  };

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || saving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    slideToClientX(event);
  };

  const handleTrackPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    slideToClientX(event);
  };

  const cancelDragging = () => setDragging(false);

  const finishDragging = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const ratio = slideToClientX(event);
    setDragging(false);
    if (ratio === null) return;
    const level = levels[Math.round(ratio * (levels.length - 1))];
    if (level) applyLevel(level);
  };

  return (
    <div className="conversation-thinking-picker">
      <Tooltip content={editable ? t.models.thinkingEffectiveNextTurn : t.models.providerManaged}>
        <button
          aria-controls={panelId}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`${t.models.thinkingEffort}: ${selectedLabel}`}
          className="composer-toolbar-control conversation-thinking-trigger"
          disabled={disabled || saving || !editable}
          popoverTarget={panelId}
          onClick={event => { event.preventDefault(); setOpen(!open); }}
          ref={setTrigger}
          type="button"
        >
          <span>{selectedLabel}</span>
          {saving ? <Spinner size="sm" /> : null}
        </button>
      </Tooltip>
      <Popover id={panelId} open={open} onOpenChange={setOpen} anchor={trigger} placement="top-end"
        aria-label={t.models.thinkingEffort} className="conversation-thinking-menu" role="dialog">
        <div className="conversation-thinking-content">
          <div className="conversation-thinking-heading">
            <span>
              {t.models.thinkingEffort} <strong>{selectedLabel}</strong>
            </span>
            <Tooltip content={<>{t.models.thinkingEffortHint}<br />{t.models.thinkingEffectiveNextTurn}</>}>
              <button aria-label={t.models.thinkingEffortHelp} className="conversation-thinking-help" type="button">
                <CircleHelp aria-hidden size={ICON.sm} />
              </button>
            </Tooltip>
          </div>
          <div aria-hidden className="conversation-thinking-scale-labels">
            <span>{t.models.faster}</span>
            <span>{t.models.smarter}</span>
          </div>
          <div
            className={dragging ? "conversation-thinking-levels dragging" : "conversation-thinking-levels"}
            onLostPointerCapture={cancelDragging}
            onPointerCancel={cancelDragging}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={finishDragging}
          >
            <div className="conversation-thinking-cells" role="radiogroup" aria-label={t.models.thinkingEffort} ref={trackRef}>
              {levels.map((level, index) => {
                const selected = level === selectedLevel;
                const label = modelThinkingLevelLabel(current, level);
                return (
                  <Tooltip key={level} content={label}>
                    <button
                      aria-checked={selected}
                      aria-label={label}
                      className={selected ? "conversation-thinking-level selected" : "conversation-thinking-level"}
                      disabled={saving}
                      onClick={(event) => {
                        // Pointer activation is committed by finishDragging;
                        // detail=0 preserves keyboard and assistive activation.
                        if (event.detail === 0) applyLevel(level);
                      }}
                      role="radio"
                      style={{ left: `${notchPosition(index)}%` }}
                      type="button"
                    >
                      <span aria-hidden className="conversation-thinking-dot" />
                    </button>
                  </Tooltip>
                );
              })}
              <span
                aria-hidden
                className={dragging && dragRatio !== null
                  ? "conversation-thinking-knob dragging"
                  : "conversation-thinking-knob"}
                style={{
                  left: `${dragging && dragRatio !== null ? dragRatio * 100 : notchPosition(selectedIndex)}%`,
                }}
              />
            </div>
          </div>
        </div>
      </Popover>
    </div>
  );
}
