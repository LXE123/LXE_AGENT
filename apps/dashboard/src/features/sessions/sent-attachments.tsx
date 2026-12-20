import { Card, CardLink } from "../../shared/ui/surface";
import { Tooltip } from "../../shared/ui/tooltip";
import { Spinner } from "../../shared/ui/spinner";
import { InlineError } from "../../shared/ui/feedback";
import { ICON } from "../../shared/icon-size";
import { checkFile } from "../file-preview/application-state";
import { FileAvailabilityBadge } from "../file-preview/FileFailure";
import { usePreviewSidebar } from "../file-preview/Sidebar";
import { OpenFileButton } from "../file-preview/OpenFileButton";
import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import type { DesktopDraftAttachmentPayload, DesktopInputAttachmentPayload } from "@lxe/desktop-protocol";
import { queryError, useAttachmentPreviewQuery, useDraftImagePreviewQuery } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { ImageViewer, useImageDialog, type ImageDialogControl } from "../../shared/ui/image-preview-dialog";
import { FileTypeIcon } from "../../shared/ui/file-type-icon";
import { FileAttachmentInfo } from "./file-attachment-display";

export function partitionSentAttachments(items: readonly DesktopInputAttachmentPayload[]) {
  return {
    images: items.filter((item) => item.media_type.startsWith("image/")),
    files: items.filter((item) => !item.media_type.startsWith("image/")),
  };
}

function usePreview(sessionId: string | undefined, id: string, variant: "thumbnail" | "expanded", enabled: boolean) {
  const query = useAttachmentPreviewQuery(sessionId, id, variant, enabled);
  return { url: query.data?.data_url ?? "", source: query.data?.source, loading: query.isFetching, error: queryError(query.error) };
}

function ImagePreview({ attachment, sessionId, thumbnail, dialog }: {
  attachment: DesktopInputAttachmentPayload; sessionId?: string; thumbnail: string; dialog: ImageDialogControl;
}) {
  const preview = usePreview(sessionId, attachment.attachment_id, "expanded", true);
  const t = useUiText();
  const panel = usePreviewSidebar();
  return <ImageViewer loading={preview.loading}
    actions={panel && sessionId && <OpenFileButton viewer file={{ session_id: sessionId, kind: "attachment", id: attachment.attachment_id }} />}
    note={preview.source === "history" ? t.conversation.historicalImage : preview.source === "current_file" ? t.conversation.currentImageFile : undefined} name={attachment.name} url={preview.url || thumbnail} error={preview.error} dialog={dialog} />;
}

export function DraftImagePreview({ attachment, dialog }: { attachment: DesktopDraftAttachmentPayload; dialog: ImageDialogControl }) {
  const preview = useDraftImagePreviewQuery(attachment.attachment_id, "expanded");
  const error = queryError(preview.error);
  return <ImageViewer name={attachment.name} url={preview.data?.data_url || attachment.preview_data_url || ""}
    error={error} loading={preview.isFetching} dialog={dialog} />;
}

function ImageAttachment({ attachment, sessionId, ready }: {
  attachment: DesktopInputAttachmentPayload; sessionId?: string; ready: boolean;
}) {
  const t = useUiText();
  const ref = useRef<HTMLDivElement>(null);
  const panel = usePreviewSidebar();
  const [visible, setVisible] = useState(false);
  const { show, dialog } = useImageDialog();
  useEffect(() => {
    if (!ref.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "160px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!panel || !sessionId || !ready) return;
    let showing = false;
    const check = () => { if (showing) void checkFile({ session_id: sessionId, kind: "attachment", id: attachment.attachment_id }, "fresh").catch(() => {}); };
    const observer = new IntersectionObserver(entries => { showing = entries.some(entry => entry.isIntersecting); check(); }, { rootMargin: "160px" });
    if (ref.current) observer.observe(ref.current);
    window.addEventListener("focus", check);
    return () => { observer.disconnect(); window.removeEventListener("focus", check); };
  }, [sessionId, attachment.attachment_id, ready, !!panel]);
  const preview = usePreview(sessionId, attachment.attachment_id, "thumbnail", ready && visible);
  return <div className="sent-image-item" ref={ref}>
    <button className="sent-image-tile" type="button" title={attachment.name} aria-label={t.conversation.openFile(attachment.name)}
      disabled={!ready || (!preview.url && !preview.error)}
      onClick={show}>
      {preview.url ? <img src={preview.url} alt={attachment.name} /> : <>
        {ready && !preview.error ? <Spinner size="lg" /> : <ImageIcon size={ICON.xl} />}
        <span>{attachment.name}</span>
      </>}
    </button>
    {panel && sessionId ? <FileAvailabilityBadge file={{ session_id: sessionId, kind: "attachment", id: attachment.attachment_id }} history={preview.source === "history"} /> : null}
    {preview.error ? <InlineError>{preview.error}</InlineError> : null}
    {dialog && <ImagePreview attachment={attachment} sessionId={sessionId} thumbnail={preview.url} dialog={dialog} />}
  </div>;
}

export function SentAttachmentList({ attachments, sessionId, ready = true, onOpen }: {
  attachments: DesktopInputAttachmentPayload[]; sessionId?: string; ready?: boolean;
  onOpen(id: string): Promise<void>;
}) {
  const t = useUiText();
  const panel = usePreviewSidebar();
  const { images, files } = partitionSentAttachments(attachments);
  const [error, setError] = useState("");
  const open = async (id: string) => {
    setError("");
    try { if (panel && sessionId) await panel.open({ session_id: sessionId, kind: "attachment", id }, attachments.find(a => a.attachment_id === id)?.name); else await onOpen(id); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return <div className="sent-attachments">
    {images.length ? <div className="sent-image-list">{images.map((attachment) =>
      <ImageAttachment key={attachment.attachment_id} attachment={attachment} sessionId={sessionId}
        ready={ready && !!sessionId} />)}</div> : null}
    {files.length ? <div className="sent-file-list">{files.map((attachment) =>
      <Card padding="none" className="sent-attachment" key={attachment.attachment_id}>
        <div className="sent-file-with-actions conversation-chrome-theme">
          <Tooltip content={t.conversation.openFile(attachment.name)}>
            <CardLink data-testid="sent-file-open" onClick={() => void open(attachment.attachment_id)}>
              <span className="sent-file-card">
                <FileTypeIcon name={attachment.name} />
                <FileAttachmentInfo name={attachment.name} status={panel && sessionId ? <FileAvailabilityBadge file={{ session_id: sessionId, kind: "attachment", id: attachment.attachment_id }} /> : undefined} />
              </span>
            </CardLink>
          </Tooltip>
          {panel && sessionId && ready ? <OpenFileButton file={{ session_id: sessionId, kind: "attachment", id: attachment.attachment_id }} /> : null}
        </div>
      </Card>)}</div> : null}
    {error ? <InlineError>{t.conversation.openFileFailed(error)}</InlineError> : null}
  </div>;
}
