import { Notice } from "./notice";
import { IconButton } from "./button";
import type { ReactNode } from "react";
import { LoaderCircle, X } from "lucide-react";
import type { DesktopInputAttachmentPayload } from "@lxe/desktop-protocol";
import { ICON } from "../icon-size";
import { useUiText } from "../i18n";
import { Dialog } from "./dialog";

export function ImagePreviewDialog({ attachment, url = "", error = "", loading = false, note, children, onClose }: {
  attachment: Pick<DesktopInputAttachmentPayload, "name">; url?: string; error?: string; children?: ReactNode; loading?: boolean; note?: string; onClose(): void;
}) {
  const t = useUiText();
  const { name } = attachment;
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;
  return <Dialog bare dismissOnBackdrop className={`sent-image-dialog tool-sidebar-theme${children ? " file-image-dialog" : ""}`}
    aria-label={name} onClose={onClose}>
    <header className="image-preview-toolbar">
      <span className="image-preview-info">
        <span className="image-preview-name" title={name}>
          <span>{hasExtension ? name.slice(0, dot) : name}</span>
          {hasExtension && <span>{name.slice(dot)}</span>}
        </span>
        {note && <span className="image-preview-source">{note}</span>}
        {loading && <LoaderCircle className="conversation-spinner" role="status" aria-label={t.sessionDetail.loading} size={ICON.md} />}
      </span>
      <IconButton variant="secondary" icon={X} className="image-preview-close" label={t.detailModal.close} onClick={onClose} />
    </header>
    {children ?? <div className="image-preview-stage">
      {url && <img src={url} alt={name} aria-busy={loading} />}
    </div>}
    {error && <Notice tone="danger" className="image-preview-error">{error}</Notice>}
  </Dialog>;
}
