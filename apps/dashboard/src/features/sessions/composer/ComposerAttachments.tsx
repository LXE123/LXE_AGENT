import { useState } from "react";
import { X } from "lucide-react";
import { useUiText } from "../../../shared/i18n";
import { IconButton } from "../../../shared/ui/button";
import { Tooltip } from "../../../shared/ui/tooltip";
import type { ComposerAttachment } from "../attachment-draft";
import { DraftImageAttachment } from "../draft-image-attachment";
import { FileTypeIcon } from "../../../shared/ui/file-type-icon";
import { FileAttachmentInfo } from "../file-attachment-display";
import { PastedTextPreview } from "../pasted-text-preview";

export function ComposerAttachments({ attachments, onRemove }: {
  attachments: readonly ComposerAttachment[];
  onRemove?: (attachmentId: string) => void;
}) {
  const t = useUiText();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = previewId ? attachments.find(item => item.attachment_id === previewId) : undefined;

  return (
    <div className="turn-file-list input-attachment-list input-attachment-draft" role="group" aria-label={t.conversation.attachments}>
      {attachments.map(attachment => {
        if (attachment.media_type.startsWith("image/")) {
          return <DraftImageAttachment key={attachment.attachment_id} attachment={attachment} onRemove={onRemove} />;
        }
        const hasTextPreview = attachment.pastedText !== undefined;
        return (
          <span className="input-attachment-chip input-attachment-file" key={attachment.attachment_id}>
            <Tooltip content={hasTextPreview ? t.conversation.openFile(attachment.name) : attachment.name}>
              <button
                aria-haspopup={hasTextPreview ? "dialog" : undefined}
                className="turn-file-chip"
                disabled={!hasTextPreview}
                onClick={() => setPreviewId(attachment.attachment_id)}
                type="button"
              >
                <FileTypeIcon name={attachment.name} />
                <FileAttachmentInfo name={attachment.name} />
              </button>
            </Tooltip>
            {onRemove && (
              <IconButton
                size="sm" icon={X}
                label={t.conversation.removeAttachment(attachment.name)}
                className="input-attachment-remove"
                onClick={() => onRemove(attachment.attachment_id)} />
            )}
          </span>
        );
      })}
      {preview?.pastedText !== undefined && (
        <PastedTextPreview name={preview.name} text={preview.pastedText} onClose={() => setPreviewId(null)} />
      )}
    </div>
  );
}
