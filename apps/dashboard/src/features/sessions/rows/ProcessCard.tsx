import { useId, type AnimationEvent, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { Tooltip } from "../../../shared/ui/tooltip";
import type { DisplayToolStep } from "../conversation";

export function ProcessChevron({ expanded }: { expanded: boolean }) {
  return <ChevronRight size={ICON.sm} aria-hidden="true" style={{transform: expanded ? "rotate(90deg)" : undefined}} />;
}

// Share the working companion's clock. Otherwise staggered 24 Hz animations
// require multiple compositor frames per tick even on a static line.
function alignSweep(event: AnimationEvent<HTMLSpanElement>) {
  if (event.target !== event.currentTarget) return;
  for (const animation of event.currentTarget.getAnimations({ subtree: true })) {
    if (animation instanceof CSSAnimation && animation.animationName === event.animationName) animation.startTime = 0;
  }
}

// Clip the moving mask independently of a long argument's own edge fade.
export function ProcessSweep({ active, label, children }: {
  active?: boolean; label?: boolean; children: ReactNode;
}) {
  if (!active) return children;
  return <span className={label ? "process-sweep progress-sweep" : "process-sweep"}>
    <span className="process-sweep-mask" onAnimationStart={alignSweep}>{children}</span>
  </span>;
}

export function ProcessCard({ kind, label, preview, previewTitle, trailing, status, standalone, expanded, onToggle, children }: {
  kind: "tool" | "thinking";
  trailing?: ReactNode;
  standalone?: boolean;
  label: string;
  preview?: string;
  previewTitle?: string;
  status?: DisplayToolStep["status"];
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useUiText();
  const textId = useId();
  const name = kind === "tool" ? "tool-op" : kind;
  const statusLabel = status && t.message.toolStatuses[status];
  const heading = <span className={`${name}-name process-name`}>{label}</span>;
  const title = kind === "tool" && statusLabel ? <Tooltip content={statusLabel}>{heading}</Tooltip> : heading;
  const card = standalone ? `${kind}-standalone` : "process-card";
  const rowClass = kind === "tool" ? "tool-op-list" : "thinking-card";
  const fullThought = kind === "thinking" && expanded;
  const toggle = <button className={`${name}-summary process-summary${standalone ? " tool-summary-toggle" : ""}`} type="button"
    aria-expanded={expanded} aria-label={kind === "thinking" ? label : undefined}
    aria-describedby={kind === "thinking" && (preview || expanded) ? textId : undefined}
    onClick={event => {
      if (fullThought && event.detail && window.getSelection()?.isCollapsed === false) return;
      onToggle();
    }}
    data-tool-status={kind === "tool" ? status : undefined} aria-description={statusLabel}>
    {fullThought ? <span id={textId} className="thinking-body">{children}</span> :
      <ProcessSweep active={status === "running"}>
        <span className="process-summary-line">
          {(kind === "tool" || !preview) && title}
          {preview && <span id={textId} className={kind === "tool" ? "tool-op-argument" : "thinking-preview"}
            dir="auto" title={previewTitle}>
            <span>{preview}</span>
          </span>}
        </span>
      </ProcessSweep>}
    {standalone && kind === "tool" && status === "error" && <span className="tool-batch-failures">{t.message.toolBatchFailures(1)}</span>}
    {standalone && kind === "tool" && <ProcessChevron expanded={expanded} />}
  </button>;
  return <section className={`${card} conversation-chrome-theme ${rowClass}`}>
    <div className={status ? `${name} state-${status}` : name}>
      {trailing ? <div className="process-with-image">{toggle}{trailing}</div> : toggle}
      {expanded && kind === "tool" && <div className="tool-op-body">{children}</div>}
    </div>
  </section>;
}
