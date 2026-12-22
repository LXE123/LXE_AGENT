import { Spinner } from "../../shared/ui/spinner";
import { InlineError } from "../../shared/ui/feedback";
import { useImageDialog } from "../../shared/ui/image-preview-dialog";
import { Image as ImageIcon, X } from "lucide-react";
import type { DesktopDraftAttachmentPayload } from "@lxe/desktop-protocol";
import { ICON } from "../../shared/icon-size";
import { DraftImagePreview, useDraftThumbnail } from "../../shared/draft-image-preview";
import { useUiText } from "../../shared/i18n";

export function DraftImageAttachment({ attachment, onRemove }: {
  attachment: DesktopDraftAttachmentPayload; onRemove?: (id: string) => void;
}) {
  const t = useUiText();
  const { show, dialog } = useImageDialog();
  const { url, error, loading } = useDraftThumbnail(attachment);
  return <>
    <span className="input-attachment-chip input-attachment-image">
      <button className="turn-file-chip" type="button" title={attachment.name} aria-label={attachment.name}
        aria-busy={loading} onClick={show}>
        {url ? <img className="input-attachment-preview" src={url} alt={attachment.name} />
          : loading ? <Spinner size="md" /> : <ImageIcon size={ICON.md} />}
      </button>
      {onRemove ? <button type="button" className="input-attachment-remove input-attachment-overlay-remove" aria-label={t.conversation.removeAttachment(attachment.name)}
        onClick={() => onRemove(attachment.attachment_id)}><X size={ICON.xs} /></button> : null}
    </span>
    {error ? <InlineError className="turn-file-error">{attachment.name}: {error}</InlineError> : null}
    {dialog && <DraftImagePreview attachment={attachment} dialog={dialog} />}
  </>;
}
