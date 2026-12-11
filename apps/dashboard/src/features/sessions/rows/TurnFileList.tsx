import { useState } from "react";
import { FolderOpen } from "lucide-react";
import type { SessionArtifactPayload } from "../../../api/payloads";
import { formatNumber } from "../../../shared/format";
import { useUiText } from "../../../shared/i18n";
import { IconButton } from "../../../shared/ui/button";
import { InlineError } from "../../../shared/ui/feedback";
import { Spinner } from "../../../shared/ui/spinner";
import { Tooltip } from "../../../shared/ui/tooltip";
import { FileAvailabilityBadge } from "../../file-preview/FileFailure";
import { OpenFileButton } from "../../file-preview/OpenFileButton";
import { usePreviewSidebar } from "../../file-preview/Sidebar";
import { FILE_TYPE_ICONS, fileExtensionLabel } from "../file-attachment-display";

export function TurnFileList({
  sessionId,
  files,
  onOpenFile,
  onRevealFile,
}: {
  sessionId?: string;
  files: SessionArtifactPayload[];
  onOpenFile: (artifactId: string) => Promise<void>;
  onRevealFile: (artifactId: string) => Promise<void>;
}) {
  const t = useUiText();
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  const [opening, setOpening] = useState<Set<string>>(() => new Set());
  // Both actions land in the same busy and error slots: only one of them runs
  // at a time per file, and either failure belongs on the same row.
  const run = async (artifactId: string, action: (id: string) => Promise<void>) => {
    setErrors((current) => {
      const next = new Map(current);
      next.delete(artifactId);
      return next;
    });
    setOpening((current) => new Set(current).add(artifactId));
    try {
      await action(artifactId);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setErrors((current) => new Map(current).set(artifactId, message));
    } finally {
      setOpening((current) => {
        const next = new Set(current);
        next.delete(artifactId);
        return next;
      });
    }
  };
  const panel = usePreviewSidebar();
  const open = (artifactId: string) => run(artifactId, id => panel && sessionId ? panel.open({ session_id: sessionId, kind: "artifact", id }, files.find(file => file.artifact_id === id)?.name) : onOpenFile(id));
  const reveal = (artifactId: string) => run(artifactId, onRevealFile);
  // The type marker stays on every row even when the whole set shares a type:
  // it doubles as the anchor the eye lands on, and without it the list reads as
  // a wall of text. It earns that by being quiet - the extension itself still
  // leaves the name, which is where the width was going.
  return (
    <section className="turn-file-section conversation-chrome-theme" aria-label={t.conversation.files(formatNumber(files.length))}>
      <div className="turn-file-grid">
        {files.map((file) => {
          const extension = fileExtensionLabel(file.name);
          const isOpening = opening.has(file.artifact_id);
          const error = errors.get(file.artifact_id) ?? "";
          return (
            <div className="turn-file-item" key={file.artifact_id}>
              <Tooltip content={t.conversation.openFile(file.name)}>
                <button
                  aria-busy={isOpening}
                  aria-label={t.conversation.openFile(file.name)}
                  className="turn-file-card"
                  disabled={isOpening}
                  onClick={() => void open(file.artifact_id)}
                  type="button"
                >
                  <span aria-hidden="true" className="turn-file-extension">
                    {FILE_TYPE_ICONS[extension]
                      ? <img alt="" draggable={false} src={FILE_TYPE_ICONS[extension]} />
                      : extension}
                  </span>
                  <span className="file-card-title"><span className="turn-file-name" title={file.name}>{file.name}</span>{panel && sessionId ? <FileAvailabilityBadge file={{ session_id: sessionId, kind: "artifact", id: file.artifact_id }} /> : null}</span>
                  {isOpening
                    ? <Spinner size="sm" className="turn-file-action" />
                    : null}
                </button>
              </Tooltip>
              {/* Preview and native open are sibling buttons inside one card. */}
              {panel && sessionId ? <OpenFileButton file={{ session_id: sessionId, kind: "artifact", id: file.artifact_id }} /> : <IconButton
                size="sm" icon={FolderOpen}
                label={t.conversation.revealFile(file.name)}
                className="turn-file-reveal"
                disabled={isOpening}
                onClick={() => void reveal(file.artifact_id)} />}
              {error ? (
                <InlineError className="turn-file-card-error">{t.conversation.openFileFailed(error)}</InlineError>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
