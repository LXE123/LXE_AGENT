import { Tooltip } from "../../shared/ui/tooltip";
import { Notice } from "../../shared/ui/notice";
import { IconButton } from "../../shared/ui/button";
import { ICON } from "../../shared/icon-size";
import { AppCaption } from "../../shared/app-frame";
import { tabFavicon } from "./browser-favicon";
import { BrowserPanel, StartPanel, TerminalPanel, toolBridge } from "./ToolPanels";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Plus, Compass, Globe, TerminalSquare, FolderOpen, PanelRight, X, Maximize2, Minimize2, FileText, Image, FileSpreadsheet, File } from "lucide-react";
import type { FileMetadata, SessionFileRef } from "@lxe/desktop-protocol";
import { useUiText } from "../../shared/i18n";
import { closeTab, openToolTab, openTab, restoreLayout, type PreviewLayout, type PreviewTab } from "./layout-state";
import { filesApi } from "./api";
import { ImagePreviewDialog } from "../../shared/ui/image-preview-dialog";
import { DocumentViewer, viewModes } from "./DocumentViewer";
import { FileTree } from "./FileTree";
import { readingState, forgetReadingTab, moveReadingTab } from "./reading-state";
import { checkFile, fileRefKey } from "./application-state";
import "./sidebar.css";
function TabIcon({ tab }: { tab: PreviewTab }) {
  if (tab.key === "tree") return <FolderOpen size={ICON.sm} />;
  if (tab.kind === "start") return <Compass size={ICON.sm} />;
  if (tab.kind === "terminal") return <TerminalSquare size={ICON.sm} />;
  if (tab.kind === "browser") {
    return tab.favicon?.startsWith("data:image/png;base64,")
      ? <img className="file-tab-favicon" src={tab.favicon} width={14} height={14} alt="" />
      : <Globe size={ICON.sm} />;
  }
  const ext = tab.name.split(".").pop()?.toLowerCase() ?? "";
  const Icon = ["xlsx", "xls", "csv", "tsv"].includes(ext) ? FileSpreadsheet
    : ["png", "jpg", "jpeg", "svg", "gif", "webp", "bmp"].includes(ext) ? Image
    : ["pdf", "md", "txt", "doc", "docx"].includes(ext) ? FileText : File;
  return <Icon size={ICON.sm} />;
}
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
  const t = useUiText().filePreview, toolsText = useUiText().manualTools, sidebarText = useUiText().sidebar, frame = useRef<HTMLDivElement>(null), sessionNow = useRef(sessionId); sessionNow.current = sessionId;
  const [layouts, setLayouts] = useState<Record<string, PreviewLayout>>({}), [room, setRoom] = useState(1000);
  const [image, setImage] = useState<{ ref: SessionFileRef; name: string; key: string; opener: HTMLElement | null }>();
  const [toolErrors, setToolErrors] = useState<Record<string, string>>({});
  const toolError = toolErrors[sessionId] ?? "";
  const setToolError = (error: string) => setToolErrors(all => ({ ...all, [sessionId]: error }));
  const intent = useRef(0), tabsRef = useRef<HTMLDivElement>(null);
  const id = useId(), panelId = `${id}-panel`;
  const tabId = (key: string) => `${id}-tab-${encodeURIComponent(key)}`;
  const toggleRef = useRef<HTMLButtonElement>(null), hideRef = useRef<HTMLButtonElement>(null), focusToggle = useRef(false);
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
  const controls = useMemo<Controls>(() => ({ session: sessionId, shown: layout.shown, toggleRef, open, openBrowser, toggle: () => { ++intent.current; focusToggle.current = true; update(current => current.tabs.length ? { ...current, shown: !current.shown } : openTab(current, { key: "start", name: toolsText.start, kind: "start" })); } }), [sessionId, layout.shown, open, openBrowser, update, toolsText.start]);
  useEffect(() => {
    if (!focusToggle.current) return;
    focusToggle.current = false;
    (layout.shown ? hideRef : toggleRef).current?.focus({ preventScroll: true });
  }, [layout.shown]);
  const active = layout.tabs.find(tab => tab.key === layout.active), full = layout.expanded || room < 720;
  const activeReading = active?.ref ? readingState(sessionId, active.key) : undefined;
  const width = Math.min(layout.width, Math.max(320, room - 400));
  useLayoutEffect(() => { tabsRef.current?.querySelector('[aria-selected="true"]')?.closest('.file-tab')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [layout, room, sessionId]);
  const close = async (key: string) => {
    ++intent.current; setToolError("");
    const tab = layout.tabs.find(item => item.key === key);
    try {
      if (tab?.kind === "terminal" || tab?.kind === "browser") await toolBridge().call({ operation: tab.kind === "terminal" ? "terminal.close" : "browser.close", input: { sessionId, id: key } });
    } catch (error) { setToolError(String(error)); return false; }
    forgetReadingTab(sessionId, key);
    update(l => closeTab(l, key));
    requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
  };
  const start = () => update(current => openTab(current, { key: "start", name: toolsText.start, kind: "start" }));
  const createTool = (kind: "tree" | "terminal" | "browser") => {
    setToolError(""); ++intent.current;
    const tab: PreviewTab = kind === "tree" ? { key: "tree", name: t.files } : { key: `${kind}:${crypto.randomUUID()}`, name: kind === "terminal" ? toolsText.terminal : toolsText.browser, kind };
    if (kind === "terminal") {
      try { void toolBridge().call({ operation: "terminal.create", input: { sessionId, id: tab.key, cols: 80, rows: 24 } }).catch(error => setToolError(String(error))); }
      catch (error) { setToolError(String(error)); return; }
    }
    update(current => openToolTab(current, tab));
  };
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
      } else if (event.kind === "browser.open") {
        setLayouts(all => ({ ...all, [event.sessionId]: openToolTab(all[event.sessionId] ?? restoreLayout(storage(), event.sessionId), { key: event.id, name: toolsText.browser, kind: "browser", url: event.url }) }));
      }
    });
    return () => { unsubscribe?.(); decoding.clear(); };
  }, [toolsText.browser]);
  const label = (tab: PreviewTab) => tab.key === "tree" ? t.files : tab.key === "start" ? toolsText.start : tab.name;
  return <Context.Provider value={controls}><div className={`file-layout${layout.shown && sessionId ? " has-preview" : ""}${full ? " preview-full" : ""}`} ref={frame} style={{ "--preview-width": `${width}px` } as React.CSSProperties}>
    <div className="file-layout-main">{children}</div>
    {layout.shown && sessionId ? <>
      {!full ? <div className="file-preview-resizer" role="separator" tabIndex={0} aria-label={t.resize} aria-orientation="vertical" aria-valuenow={Math.round(width)} aria-valuemin={320} aria-valuemax={Math.max(320, room - 400)} onKeyDown={e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); update(l => ({ ...l, width: Math.max(320, Math.min(room - 400, width + (e.key === "ArrowLeft" ? 20 : -20))) })); } }} onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) update(l => ({ ...l, width: Math.max(320, Math.min(room - 400, (frame.current?.getBoundingClientRect().right ?? 0) - e.clientX)) })); }} onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }} /> : null}
      <aside className="file-sidebar tool-sidebar-theme" tabIndex={-1} aria-label={t.toggle} onKeyDown={e => {
        if ([...document.querySelectorAll('dialog:modal, [role="menu"], [role="dialog"]')].some(element => element.getClientRects().length > 0)) return;
        const mac = window.lxe?.desktop?.platform === "darwin" || /Mac/.test(navigator.platform);
        if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return;
        if (e.key.toLowerCase() === "w") { e.preventDefault(); e.stopPropagation(); if (active) close(active.key); }
        if (e.key.toLowerCase() === "r") { e.preventDefault(); e.stopPropagation(); e.currentTarget.querySelector<HTMLButtonElement>('[data-preview-refresh]')?.click(); }
      }}>
        <AppCaption kind="tools" width={width + 5} expanded={full}><div className="file-tab-strip"><div className="file-tabs" role="tablist" aria-label={t.openTabs} ref={tabsRef} onKeyDown={e => {
          const direction = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!direction && e.key !== "Home" && e.key !== "End") return;
          e.preventDefault(); ++intent.current;
          const index = layout.tabs.findIndex(tab => tab.key === layout.active);
          const next = layout.tabs[e.key === "Home" ? 0 : e.key === "End" ? layout.tabs.length - 1 : (index + direction + layout.tabs.length) % layout.tabs.length];
          if (next) { update(l => ({ ...l, active: next.key })); requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()); }
        }}>{layout.tabs.map(tab => <div className={`file-tab${layout.active === tab.key ? " active" : ""}`} role="none" key={tab.key}>
          <Tooltip content={label(tab)}>
            <button className="file-tab-control" role="tab" id={tabId(tab.key)} aria-label={label(tab)} tabIndex={layout.active === tab.key ? 0 : -1}
              aria-controls={layout.active === tab.key ? panelId : undefined}
              onKeyDown={e => { if (e.key === "Delete") { e.preventDefault(); void close(tab.key); } }}
              aria-selected={layout.active === tab.key} onClick={() => { ++intent.current; update(l => ({ ...l, active: tab.key })); }}>
              <TabIcon tab={tab} /><span>{label(tab)}</span>
            </button>
          </Tooltip>
          <Tooltip content={`${t.close} ${tab.name}`}>
            <button className="file-tab-control file-tab-close" aria-label={`${t.close} ${tab.name}`} tabIndex={-1} aria-hidden="true"
              onMouseDown={e => e.preventDefault()} onClick={() => close(tab.key)}><X size={ICON.xs} /></button>
          </Tooltip>
        </div>)}</div>
          <IconButton size="sm" icon={Plus} className="file-tab-new" label={toolsText.newTab} onClick={start} />
          <IconButton size="sm" icon={layout.expanded ? Minimize2 : Maximize2} className="file-panel-expand" label={layout.expanded ? t.collapse : t.expand} onClick={() => update(l => ({ ...l, expanded: !l.expanded }))} />
          <IconButton size="sm" icon={PanelRight} className="file-panel-hide" ref={hideRef} label={sidebarText.collapse} aria-expanded={true} onClick={controls.toggle} />
        </div>
        </AppCaption>
        {toolError ? <div className="tool-error"><Notice tone="danger">{toolError}</Notice></div> : null}
        {active && <div className="file-tab-panel" role="tabpanel" id={panelId} aria-labelledby={tabId(active.key)}>
          {active.key === "start" ? <StartPanel open={createTool} /> : active.kind === "terminal" ? <TerminalPanel key={`${sessionId}:${active.key}`} sessionId={sessionId} tab={active} restart={() => { void close(active.key).then(closed => { if (closed !== false) createTool("terminal"); }); }} /> : active.kind === "browser" ? <BrowserPanel key={`${sessionId}:${active.key}`} sessionId={sessionId} tab={active} /> : active.key === "tree" ? <FileTree key={sessionId} session={sessionId} state={readingState(sessionId, "tree")} open={(ref, name) => void open(ref, name, "sidebar")} /> : active.ref && activeReading ? <DocumentViewer key={`${sessionId}:${active.key}:${activeReading.lineRequest?.id ?? 0}`} file={active.ref} name={active.name} state={activeReading} resolved={info => canonicalize(active.ref!, info)} /> : null}
        </div>}
      </aside>
    </> : null}
  </div>{image?.ref.session_id === sessionId ? <ImagePreviewDialog key={`${sessionId}:${image.key}`} attachment={image} onClose={() => { ++intent.current; setImage(undefined); requestAnimationFrame(() => { if (image.opener?.isConnected) image.opener.focus(); }); }}>
    <DocumentViewer file={image.ref} name={image.name} state={readingState(sessionId, `image-dialog:${image.key}`)} />
  </ImagePreviewDialog> : null}</Context.Provider>;
}
