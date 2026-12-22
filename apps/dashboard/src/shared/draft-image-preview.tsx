import type { ComponentProps } from "react";
import type { DesktopDraftAttachmentPayload } from "@lxe/desktop-protocol";
import { queryError, useDraftImagePreviewQuery } from "../api/queries";
import { ImageViewer, type ImageDialogControl } from "./ui/image-preview-dialog";

export function useDraftThumbnail(attachment: DesktopDraftAttachmentPayload) {
  const preview = useDraftImagePreviewQuery(attachment.attachment_id, "thumbnail", !attachment.preview_data_url);
  return {
    url: attachment.preview_data_url || preview.data?.data_url,
    loading: preview.isFetching,
    error: queryError(preview.error),
  };
}

export function DraftImagePreview({ attachment, dialog, gallery }: {
  attachment: DesktopDraftAttachmentPayload;
  dialog: ImageDialogControl;
  gallery?: ComponentProps<typeof ImageViewer>["gallery"];
}) {
  const preview = useDraftImagePreviewQuery(attachment.attachment_id, "expanded");
  return <ImageViewer name={attachment.name} url={preview.data?.data_url || attachment.preview_data_url}
    error={queryError(preview.error)} loading={preview.isFetching} dialog={dialog} gallery={gallery} />;
}
