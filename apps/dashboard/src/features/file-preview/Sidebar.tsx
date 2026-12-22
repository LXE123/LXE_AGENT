import { IconButton } from "../../shared/ui/button";
import { useSidebarDrag } from "../../shared/use-sidebar-drag";
import { SidebarExpanded } from "../../shared/app-frame";
import { useExitPresence, useExitState } from "../../shared/ui/use-exit-presence";
import { ConversationPane } from "./ConversationPane";
import { PreviewPanel } from "./PreviewPanel";
import { bindBrowserLayouts } from "./browser-guests";
import { tabFavicon } from "./browser-favicon";
import { toolBridge } from "./ToolPanels";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { PanelRight } from "lucide-react";
import type { FileMetadata, SessionFileRef } from "@lxe/desktop-protocol";
import { useUiText } from "../../shared/i18n";
import { openToolTab, openTab, previewPanelState, resizePreview, restoreLayout, togglePreview, type PreviewLayout, type PreviewTab } from "./layout-state";
import { filesApi } from "./api";
import { DocumentViewer, viewModes } from "./DocumentViewer";
import { readingState, moveReadingTab } from "./reading-state";
import { checkFile, fileRefKey } from "./application-state";
import "./sidebar.css";

interface Controls { session: string; shown: boolean; toggleRef: RefObject<HTMLButtonElement | null>; open(ref: SessionFileRef, name?: string, imageTarget?: "dialog" | "sidebar", line?: number, endLine?: number): Promise<void>; openBrowser(url: string): Promise<void>; toggle(): void }
const Context = createContext<Controls | null>(null);
export const usePreviewSidebar = () => useContext(Context);
function storage() { try { return window.localStorage; } catch { return undefined; } }
export function PreviewHeaderActions() {
  const panel = usePreviewSidebar(), t = useUiText().filePreview;
  if (!panel?.session || panel.shown) return null;
  return <div className="file-header-actions"><IconButton size="sm" icon={PanelRight} ref={panel.toggleRef} label={t.toggle} aria-expanded={false} onClick={panel.toggle} /></div>;
}
export function FilePreviewLayout({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const { manualTools: toolsText, filePreview } = useUiText();
  const frame = useRef<HTMLDivElement>(null), sessionNow = useRef(sessionId);
  sessionNow.current = sessionId;
  const [layouts, setLayouts] = useState<Record<string, PreviewLayout>>({}), [room, setRoom] = useState(1000);
  const { value: image, open: imageOpen, ref: imageRef, setValue: setImage } =
    useExitState<HTMLDialogElement, { ref: SessionFileRef; name: string; key: string; opener: HTMLElement | null }>();
  const [toolErrors, setToolErrors] = useState<Record<string, string>>({});
  const toolError = toolErrors[sessionId] ?? "";
  const setToolError = useCallback((error: string) => setToolErrors(all => ({ ...all, [sessionId]: error })), [sessionId]);
  const intent = useRef(0);
  const cancelPendingOpen = useCallback(() => { ++intent.current; }, []);
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement>(null), hideRef = useRef<HTMLButtonElement>(null), focusToggle = useRef(false);
  useLayoutEffect(() => bindBrowserLayouts((owner, change) => {
    setLayouts(all => {
      const next = change(all[owner] ?? restoreLayout(storage(), owner));
      try { storage()?.setItem(`lxe.file-preview.v1.${owner}`, JSON.stringify(next)); } catch { /* Optional layout. */ }
      return { ...all, [owner]: next };
    });
  }), []);
  const saved = useMemo(() => restoreLayout(storage(), sessionId), [sessionId]);
  const layout = layouts[sessionId] ?? saved;
  const update = useCallback((fn: (layout: PreviewLayout) => PreviewLayout) => setLayouts(all => ({ ...all, [sessionId]: fn(all[sessionId] ?? saved) })), [sessionId, saved]);
  useEffect(() => { if (sessionId) try { storage()?.setItem(`lxe.file-preview.v1.${sessionId}`, JSON.stringify(layout)); } catch { /* Optional view preferences. */ } }, [sessionId, layout]);
  useEffect(() => { const observer = new ResizeObserver(entries => setRoom(entries[0]?.contentRect.width ?? 1000)); if (frame.current) observer.observe(frame.current); return () => observer.disconnect(); }, []);
  useEffect(() => { ++intent.current; setImage(undefined); }, [sessionId]);
  useEffect(() => {
    const focus = () => { const focused = !!document.activeElement?.closest(".file-sidebar, .app-caption-tools, .file-image-dialog, .file-open-menu"); void filesApi().call({ operation: "focus-preview", input: { focused } }).catch(() => {}); };
    document.addEventListener("focusin", focus);
    return () => { document.removeEventListener("focusin", focus); void filesApi().call({ operation: "focus-preview", input: { focused: false } }).catch(() => {}); };
  }, [layout.shown, sessionId]);
  const canonicalize = useCallback((ref: SessionFileRef, info: FileMetadata) => {
    if (sessionNow.current !== ref.session_id) return;
    update(current => {
      const previous = current.tabs.find(tab => tab.ref && fileRefKey(tab.ref) === fileRefKey(ref));
      if (!previous || previous.key === info.key) return current;
      moveReadingTab(ref.session_id, previous.key, info.key);
      const tabs = current.tabs.filter(tab => tab.key !== info.key).map(tab => tab.key === previous.key ? { ...tab, key: info.key } : tab);
      return { ...current, tabs, active: current.active === previous.key ? info.key : current.active };
    });
  }, [update]);
  const open = useCallback(async (ref: SessionFileRef, name?: string, imageTarget: "dialog" | "sidebar" = "dialog", line?: number, endLine?: number) => {
    const request = ++intent.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let metadata: FileMetadata | undefined;
    try { metadata = await checkFile(ref, true); } catch { /* The viewer renders the structured failure and keeps checking. */ }
    if (sessionNow.current !== ref.session_id || request !== intent.current) return;
    const displayName = name ?? metadata?.name ?? ("path" in ref ? ref.path.split(/[\\/]/).pop()! : ref.id);
    // Keep the sidebar's active tool and layout intact while inspecting an image.
    // Even an unavailable image should open its retry/error UI in the same dialog.
    if (imageTarget === "dialog" && (metadata ? metadata.kind === "image" : viewModes(displayName).includes("image"))) {
      setImage({ ref, name: displayName, key: metadata?.key ?? fileRefKey(ref), opener });
      return;
    }
    setImage(undefined);
    const modes = line === undefined ? [] : viewModes(displayName);
    const sourceMode = modes.includes("code") ? "code" : modes.includes("plain") ? "plain" : undefined;
    const lineRequest = sourceMode ? { id: crypto.randomUUID(), line, endLine } : undefined;
    update(current => {
      const existing = current.tabs.find(tab => tab.ref && fileRefKey(tab.ref) === fileRefKey(ref));
      const key = metadata?.key ?? existing?.key ?? `ref:${fileRefKey(ref)}`;
      if (existing && existing.key !== key) moveReadingTab(ref.session_id, existing.key, key);
      if (lineRequest && sourceMode) {
        const state = readingState(ref.session_id, key);
        state.mode = sourceMode;
        state.lineRequest = lineRequest;
      }
      return openTab({ ...current, tabs: current.tabs.filter(tab => !existing || tab.key !== existing.key || existing.key === key) }, { key, name: name ?? existing?.name ?? metadata?.name ?? ("path" in ref ? ref.path.split(/[\\/]/).pop()! : ref.id), ref });
    });
  }, [update]);
  const openBrowser = useCallback(async (url: string) => {
    const request = ++intent.current;
    const id = `browser:${crypto.randomUUID()}`;
    const api = toolBridge();
    // The explicit click creates a live tab. Restoring a saved URL still requires confirmation.
    const tab = await api.call({ operation: "browser.create", input: { sessionId, id, url } });
    if (sessionNow.current !== sessionId || intent.current !== request) {
      await api.call({ operation: "browser.close", input: { sessionId, id } });
      return;
    }
    setImage(undefined);
    update(current => openToolTab(current, { key: id, kind: "browser", name: toolsText.browser, url: tab.url }));
  }, [sessionId, toolsText.browser, update]);
  const controls = useMemo<Controls>(() => ({
    session: sessionId, shown: layout.shown, toggleRef, open, openBrowser,
    toggle: () => {
      cancelPendingOpen();
      focusToggle.current = true;
      update(current => togglePreview(current, toolsText.start));
    },
  }), [sessionId, layout.shown, open, openBrowser, cancelPendingOpen, update, toolsText.start]);
  useEffect(() => {
    if (!focusToggle.current) return;
    focusToggle.current = false;
    (layout.shown ? hideRef : toggleRef).current?.focus({ preventScroll: true });
  }, [layout.shown]);
  useEffect(() => {
    const decoding = new Map<string, symbol>();
    function updateBrowserTab(owner: string, id: string, changes: Partial<Pick<PreviewTab, "url" | "name" | "favicon">>) {
      setLayouts(all => {
        const current = all[owner] ?? restoreLayout(storage(), owner);
        if (!current.tabs.some(tab => tab.key === id)) return all;
        const next = { ...current, tabs: current.tabs.map(tab => tab.key === id ? { ...tab, ...changes } : tab) };
        try { storage()?.setItem(`lxe.file-preview.v1.${owner}`, JSON.stringify(next)); } catch { /* Optional layout. */ }
        return { ...all, [owner]: next };
      });
    }
    const unsubscribe = window.lxe?.tools?.subscribe(event => {
      if (event.kind === "browser.state") {
        const { sessionId, id, url, title } = event.snapshot;
        updateBrowserTab(sessionId, id, { url, name: title || toolsText.browser });
      } else if (event.kind === "browser.favicon") {
        const { sessionId, id, data } = event;
        const key = JSON.stringify([sessionId, id]);
        if (!data) {
          decoding.delete(key);
          updateBrowserTab(sessionId, id, { favicon: undefined });
          return;
        }
        const request = Symbol();
        decoding.set(key, request);
        void tabFavicon(data).then(favicon => {
          if (decoding.get(key) !== request) return;
          decoding.delete(key);
          updateBrowserTab(sessionId, id, { favicon });
        });
      }
    });
    return () => { unsubscribe?.(); decoding.clear(); };
  }, [toolsText.browser]);
  const savedPanel = useMemo(() => previewPanelState(layout, sessionId, room), [layout, sessionId, room]);
  const resize = (width: number) => update(current => resizePreview(current, width, savedPanel.maxWidth));
  const drag = useSidebarDrag({
    side: "right", owner: savedPanel.full ? null : sessionId, visible: savedPanel.visible,
    width: savedPanel.width, minWidth: savedPanel.minWidth, maxWidth: savedPanel.maxWidth,
    commit: resize,
    setExpanded(shown) {
      cancelPendingOpen();
      focusToggle.current = true;
      update(current => ({ ...current, shown }));
    },
  });
  const panel = drag.width === savedPanel.width ? savedPanel : { ...savedPanel, width: drag.width };
  const left = useContext(SidebarExpanded);
  // A browser guest must detach immediately. Never retain content across sessions or tab closures.
  const exit = useExitPresence<HTMLElement>(panel.visible, sessionId);
  const slide = !!panel.active && panel.active.kind !== "browser" && panel.active.kind !== "terminal";
  return <Context.Provider value={controls}>
    <div className={`file-layout${panel.visible ? " has-preview" : ""}${panel.full ? " preview-full" : ""}`}
      ref={frame} data-preview-resizing={drag.dragging || undefined} style={{ "--preview-width": `${panel.width}px` } as React.CSSProperties}>
      <ConversationPane session={sessionId} left={left} right={panel.visible} full={panel.visible && panel.full}>
        {children}
      </ConversationPane>
      {(panel.resizable || drag.dragging) && <div className="file-preview-resizer" hidden={!panel.resizable}
        role="separator" tabIndex={0} aria-label={filePreview.resize} aria-orientation="vertical"
        aria-valuenow={Math.round(panel.width)} aria-valuemin={panel.minWidth} aria-valuemax={panel.maxWidth}
        onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          resize(panel.width + (event.key === "ArrowLeft" ? 20 : -20));
        }}
        {...drag.bindings} />}
      {exit.present && (panel.visible || slide) && <PreviewPanel surfaceRef={exit.ref} slide={slide}
        sessionId={sessionId} layout={layout} panel={panel} id={id} hideRef={hideRef}
        toolError={toolError} setToolError={setToolError} update={update} cancelPendingOpen={cancelPendingOpen}
        hide={controls.toggle} open={open} canonicalize={canonicalize} />}
    </div>
    {image?.ref.session_id === sessionId && <DocumentViewer key={`${sessionId}:${image.key}`} file={image.ref} name={image.name}
      state={readingState(sessionId, `image-dialog:${image.key}`)}
      imageDialog={{ ref: imageRef, open: imageOpen, onClose() {
        cancelPendingOpen();
        setImage(undefined);
        requestAnimationFrame(() => {
          if (image.opener?.isConnected && !document.querySelector("dialog:modal")) image.opener.focus();
        });
      } }} />}
  </Context.Provider>;
}
