import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ChevronLeft, ChevronRight, Maximize, Minus, Plus, X } from "lucide-react";
import { useUiText } from "../i18n";
import { Button, IconButton } from "./button";
import { Dialog } from "./dialog";
import { constrainImage, fitImage, nextScale, zoomAt, zoomSteps, type Point, type Size, type View } from "./image-zoom";
import { Menu, MenuItemRadio, useMenu } from "./menu";
import { Notice } from "./notice";
import { Spinner } from "./spinner";
import { useExitPresence } from "./use-exit-presence";

export interface ImageDialogControl {
  open: boolean;
  ref: Ref<HTMLDialogElement>;
  onClose(): void;
}

export function useImageDialog() {
  const [open, setOpen] = useState(false);
  const { ref, present } = useExitPresence<HTMLDialogElement>(open);
  const show = useCallback(() => setOpen(true), []);
  return {
    show,
    dialog: present ? { open, ref, onClose: () => setOpen(false) } : null,
  };
}

function useIdle(open: boolean) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      clearTimeout(timer);
      setIdle(false);
      timer = setTimeout(() => setIdle(true), 2400);
    };
    wake();
    const events = ["pointermove", "pointerdown", "keydown", "wheel"];
    for (const event of events) window.addEventListener(event, wake, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, wake);
    };
  }, [open]);
  return idle;
}

function ZoomControls({ scale, fit, change }: { scale: number; fit: number; change(value: number | null): void }) {
  const t = useUiText().filePreview;
  const menu = useMenu({ placement: "top-start" });
  const smaller = nextScale(scale, -1, fit), larger = nextScale(scale, 1, fit);
  const percent = Math.max(1, Math.round(scale * 100)) + "%";
  return <div className="image-zoom" role="group" aria-label={t.zoom}>
    <IconButton icon={Minus} label={t.zoomOut} disabled={smaller >= scale} onClick={() => change(smaller)} />
    <Button variant="ghost" size="sm" className="image-zoom-value" {...menu.triggerProps} aria-label={t.zoom + " " + percent}>{percent}</Button>
    <IconButton icon={Plus} label={t.zoomIn} disabled={larger <= scale} onClick={() => change(larger)} />
    <span className="image-zoom-divider" />
    <IconButton icon={Maximize} label={t.fitImage} onClick={() => change(null)} />
    {menu.open && <Menu {...menu.menuProps} label={t.zoom}>
      {zoomSteps.map(value => <MenuItemRadio key={value} checked={scale === value} onSelect={() => change(value)}>{value * 100}%</MenuItemRadio>)}
    </Menu>}
  </div>;
}

function pointerOffset(element: HTMLElement, event: { clientX: number; clientY: number }) {
  const box = element.getBoundingClientRect();
  return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
}

function ImageCanvas({ url, name, loading, failed }: { url: string; name: string; loading: boolean; failed(): void }) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<(Point & { id: number }) | null>(null);
  const [image, setImage] = useState<Size>();
  const [viewport, setViewport] = useState<Size>();
  const [manual, setManual] = useState<View | null>(null);
  const fit = image && viewport && fitImage(image, viewport);
  const view = image && viewport && fit ? constrainImage(manual ?? fit, image, viewport) : undefined;
  const movable = view && image && viewport && (image.width * view.scale > viewport.width || image.height * view.scale > viewport.height);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width && entry.contentRect.height) setViewport(entry.contentRect);
    });
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = stage.current!;
    if (!image || !viewport) return;
    const initial = fitImage(image, viewport);
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      const anchor = pointerOffset(element, event);
      setManual(current => {
        const old = constrainImage(current ?? initial, image, viewport);
        const scale = Math.max(Math.min(initial.scale, zoomSteps[0]!), Math.min(zoomSteps.at(-1)!, old.scale * Math.exp(-event.deltaY * 0.01)));
        return constrainImage(zoomAt(old, scale, anchor), image, viewport);
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [image, viewport]);

  return <>
    <div ref={stage} className="image-preview-stage">
      <img src={url} alt={name} aria-busy={loading} draggable={false}
        onLoad={event => {
          setImage({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
          setManual(null);
        }}
        onError={failed}
        style={view ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` } : { visibility: "hidden" }}
        data-movable={movable || undefined}
        onDoubleClick={event => {
          if (!view || !fit || !image || !viewport) return;
          const scale = fit.scale < 1 ? 1 : 2;
          setManual(view.scale === scale ? null : constrainImage(zoomAt(view, scale, pointerOffset(stage.current!, event)), image, viewport));
        }}
        onPointerDown={event => {
          if (!movable || !view || event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX - view.x, y: event.clientY - view.y };
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (!start || start.id !== event.pointerId || !view || !image || !viewport) return;
          setManual(constrainImage({ scale: view.scale, x: event.clientX - start.x, y: event.clientY - start.y }, image, viewport));
        }}
        onLostPointerCapture={() => { drag.current = null; }}
      />
    </div>
    {view && fit && image && viewport && <ZoomControls scale={view.scale} fit={fit.scale}
      change={scale => setManual(scale == null ? null : constrainImage(zoomAt(view, scale), image, viewport))} />}
  </>;
}

export function ImageViewer({ name, url = "", path, error = "", loading = false, note, actions, children, dialog, gallery, onDecodeError }: {
  gallery?: { index: number; count: number; onChange(index: number): void };
  name: string; url?: string; path?: string; error?: string; loading?: boolean; note?: ReactNode;
  actions?: ReactNode; children?: ReactNode; dialog: ImageDialogControl; onDecodeError?(error: Error): void;
}) {
  const t = useUiText();
  const idle = useIdle(dialog.open && !!url);
  const [broken, setBroken] = useState("");
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;
  const message = error || (url && broken === url ? t.filePreview.previewFailed : "");
  function pageBy(direction: -1 | 1) {
    if (!gallery) return;
    const next = gallery.index + direction;
    if (next < 0 || next >= gallery.count) return;
    // The zoom controls remount, and the last/first page disables the focused
    // button. Keep focus inside the modal so arrows and Escape still work.
    const controls = document.activeElement?.closest(".image-zoom");
    if (controls && (!controls.matches(".image-pager") || next === 0 || next === gallery.count - 1)) {
      controls.closest("dialog")?.focus({ preventScroll: true });
    }
    gallery.onChange(next);
  }
  return <Dialog bare dismissOnBackdrop className={`sent-image-dialog tool-sidebar-theme${path ? " file-image-dialog" : ""}${idle ? " is-idle" : ""}`}
    aria-label={name} {...dialog} onKeyDown={event => {
      if (!gallery || gallery.count < 2 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.currentTarget.querySelector('[aria-expanded="true"]')) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      pageBy(event.key === "ArrowLeft" ? -1 : 1);
    }}>
    <header className="image-preview-toolbar">
      <span className="image-preview-info">
        <span className="image-preview-name" title={path || name}>
          <span>{hasExtension ? name.slice(0, dot) : name}</span>
          {hasExtension && <span>{name.slice(dot)}</span>}
        </span>
        {note && <span className="image-preview-source">{note}</span>}
        {loading && <Spinner label={t.sessionDetail.loading} />}
      </span>
      <div className="image-preview-actions">
        {actions}
        <IconButton icon={X} className="image-preview-close" label={t.detailModal.close} onClick={dialog.onClose} />
      </div>
    </header>
    {children ?? (url && broken !== url && <ImageCanvas key={gallery?.index} url={url} name={name} loading={loading}
      failed={() => onDecodeError ? onDecodeError(new Error("Image could not be decoded: " + name)) : setBroken(url)} />)}
    {message && <Notice tone="danger" className="image-preview-error">{message}</Notice>}
    {gallery && gallery.count > 1 && <div className="image-zoom image-pager">
      <IconButton icon={ChevronLeft} label={t.conversation.previousImage} disabled={gallery.index === 0}
        onClick={() => pageBy(-1)} />
      <span aria-live="polite" aria-atomic="true">{gallery.index + 1} / {gallery.count}</span>
      <IconButton icon={ChevronRight} label={t.conversation.nextImage} disabled={gallery.index === gallery.count - 1}
        onClick={() => pageBy(1)} />
    </div>}
  </Dialog>;
}
