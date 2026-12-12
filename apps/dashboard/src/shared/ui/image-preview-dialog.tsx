import { Spinner } from "./spinner";
import { Notice } from "./notice";
import { IconButton } from "./button";
import { useState, type ReactNode, type Ref } from "react";
import { useExitPresence } from "./use-exit-presence";
import { X } from "lucide-react";
import type { DesktopInputAttachmentPayload } from "@lxe/desktop-protocol";
import { useUiText } from "../i18n";
import { Dialog } from "./dialog";

export interface ImageDialogControl {
  open: boolean;
  ref: Ref<HTMLDialogElement>;
  onClose(): void;
}

export function useImageDialog() {
  const [open, setOpen] = useState(false);
  const { ref, present } = useExitPresence<HTMLDialogElement>(open);
  return {
    show: () => setOpen(true),
    dialog: present ? { open, ref, onClose: () => setOpen(false) } : null,
  };
}

export function ImagePreviewDialog({ attachment, url = "", error = "", loading = false, note, children, dialog }: {
  attachment: Pick<DesktopInputAttachmentPayload, "name">; url?: string; error?: string; children?: ReactNode; loading?: boolean; note?: string; dialog: ImageDialogControl;
}) {
  const t = useUiText();
  const { name } = attachment;
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;
  return <Dialog bare dismissOnBackdrop className={`sent-image-dialog tool-sidebar-theme${children ? " file-image-dialog" : ""}`}
    aria-label={name} {...dialog}>
    <header className="image-preview-toolbar">
      <span className="image-preview-info">
        <span className="image-preview-name" title={name}>
          <span>{hasExtension ? name.slice(0, dot) : name}</span>
          {hasExtension && <span>{name.slice(dot)}</span>}
        </span>
        {note && <span className="image-preview-source">{note}</span>}
        {loading && <Spinner label={t.sessionDetail.loading} />}
      </span>
      <IconButton variant="secondary" icon={X} className="image-preview-close" label={t.detailModal.close} onClick={dialog.onClose} />
    </header>
    {children ?? <div className="image-preview-stage">
      {url && <img src={url} alt={name} aria-busy={loading} />}
    </div>}
    {error && <Notice tone="danger" className="image-preview-error">{error}</Notice>}
  </Dialog>;
}
