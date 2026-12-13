import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Images } from "lucide-react";
import { queryError, useImageViewPreviewQuery } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { ImageViewer, useImageDialog, type ImageDialogControl } from "../../shared/ui/image-preview-dialog";
import { Tooltip } from "../../shared/ui/tooltip";
import type { ImageSelection } from "./image-view-groups";

const GalleryContext = createContext<{ sessionId?: string; open(selection: ImageSelection): void } | null>(null);

// The opener can be virtualized away or auto-folded while the viewer is open.
// Keep a snapshot of its group, independent of subsequent streaming updates.
export function ImageViewGallery({ sessionId, children }: { sessionId?: string; children: ReactNode }) {
  const [selection, setSelection] = useState<ImageSelection>();
  const { show, dialog } = useImageDialog();
  const gallery = useMemo(() => ({
    sessionId,
    open(next: ImageSelection) { setSelection(next); show(); },
  }), [sessionId, show]);
  return <GalleryContext.Provider value={gallery}>
    {children}
    {sessionId && selection && dialog && <ExpandedImage sessionId={sessionId} dialog={dialog} selection={selection}
      onChange={index => setSelection({ views: selection.views, index })} />}
  </GalleryContext.Provider>;
}

function ExpandedImage({ selection: { views, index }, sessionId, dialog, onChange }: {
  selection: ImageSelection; sessionId: string; dialog: ImageDialogControl; onChange(index: number): void;
}) {
  const view = views[index]!;
  const preview = useImageViewPreviewQuery(sessionId, view.view_id, "expanded", true);
  const t = useUiText();
  return <ImageViewer name={view.name} url={preview.data?.data_url ?? ""} error={queryError(preview.error)}
    loading={preview.isLoading} note={preview.data?.source === "history" ? t.conversation.historicalImage : preview.data?.source === "current_file" ? t.conversation.currentImageFile : undefined}
    gallery={{ index, count: views.length, onChange }} dialog={dialog} />;
}

export function ImageViewThumbnail({ selection }: { selection: ImageSelection }) {
  const gallery = useContext(GalleryContext);
  const { views, index } = selection;
  const view = views[index]!;
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "160px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const preview = useImageViewPreviewQuery(gallery?.sessionId, view.view_id, "thumbnail", visible);
  const url = preview.data?.data_url;
  const error = queryError(preview.error);
  const content = url ? <span className="image-view-hover">
    <img src={url} alt="" />
    <span><bdi>{view.name}</bdi>{views.length > 1 && <span>{index + 1} / {views.length}</span>}</span>
  </span> : error || view.name;
  return <Tooltip preview={!!url} content={content}>
    <button ref={ref} type="button" className="image-view-thumbnail" aria-label={view.name} data-error={error ? true : undefined}
      aria-haspopup="dialog" disabled={!gallery?.sessionId} onClick={() => gallery?.open(selection)}>
      {url ? <img src={url} draggable={false} alt="" /> : <Images size={ICON.sm} aria-hidden="true" />}
    </button>
  </Tooltip>;
}
