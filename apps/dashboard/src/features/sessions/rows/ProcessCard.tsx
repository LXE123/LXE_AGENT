import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { Tooltip } from "../../../shared/ui/tooltip";
import type { DisplayToolStep } from "../conversation";

// React attaches this ref only while a folded preview is streaming. ResizeObserver
// supplies both sizes after layout, including when the chat column changes width.
function followLatest(viewport: HTMLSpanElement | null) {
  if (!viewport) return;
  const line = viewport.firstElementChild as HTMLSpanElement;
  let width = 0, length = 0;
  const observer = new ResizeObserver(entries => {
    const oldWidth = width, oldLength = length;
    for (const { target, contentRect } of entries) {
      if (target === viewport) width = contentRect.width;
      else length = contentRect.width;
    }
    const offset = Math.max(0, length - width);
    viewport.toggleAttribute("data-clipped", offset > 0);
    // Snap on mount, resize, or replacement of a whole window of text.
    const added = length - oldLength;
    line.toggleAttribute("data-slide", offset > 0 && width === oldWidth && added > 0 && added < width);
    line.style.setProperty("--preview-offset", `${offset}px`);
  });
  observer.observe(viewport);
  observer.observe(line);
  return () => observer.disconnect();
}

export function ProcessChevron({ expanded }: { expanded: boolean }) {
  return <ChevronRight size={ICON.sm} aria-hidden="true" style={{transform: expanded ? "rotate(90deg)" : undefined}} />;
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
  const followPreview = kind === "thinking" && status === "running";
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
      <span className="process-summary-line">
        {(kind === "tool" || !preview) && title}
        {preview && <span id={textId} className={kind === "tool" ? "tool-op-argument" : "thinking-preview"} dir="auto" title={previewTitle}
          key={followPreview ? "latest" : "start"} data-follow={followPreview || undefined} ref={followPreview ? followLatest : undefined}>
          <span>{preview}</span>
        </span>}
      </span>}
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
