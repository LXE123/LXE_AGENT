import { ImageViewer, type ImageDialogControl } from "../../shared/ui/image-preview-dialog";
import { MenuItem } from "../../shared/ui/menu";
import { Notice } from "../../shared/ui/notice";
import { EmptyState, LoadingState } from "../../shared/ui/feedback";
import { Button, IconButton } from "../../shared/ui/button";
import { Component, lazy, Suspense, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { AlertTriangle, RefreshCw, WrapText } from "lucide-react";
import type { PreparedPreview, SessionFileRef, FileMetadata, FileFailure } from "@lxe/desktop-protocol";
import { useUiText } from "../../shared/i18n";
import { markdownComponents, markdownRemarkPlugins, markdownRehypePlugins } from "../../shared/ui/markdown";
import { CodeBlock, languageForPath } from "../../shared/ui/code-block";
import { createImageUrl, errorText, failureOf, filesApi, FilePreviewError } from "./api";
import { FileFailurePanel, ErrorDetails, FileAvailabilityBadge } from "./FileFailure";
import { checkFile, reportFileFailure, useFileApplications } from "./application-state";
import { OpenFileButton } from "./OpenFileButton";
import { type ReadingState, type ViewMode } from "./reading-state";
import { useZoom, ZoomBar } from "./Zoom";
const PdfViewer = lazy(() => import("./PdfViewer"));
const ExcelViewer = lazy(() => import("./excel/ExcelViewer"));
const HtmlViewer = lazy(() => import("./html/HtmlViewer"));
class PreviewBoundary extends Component<{ children: ReactNode; failed(error: unknown): void }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(error: unknown) { return { error: errorText(error) }; }
  componentDidCatch(error: unknown) { this.props.failed(error); }
  render() { return this.state.error ? null : this.props.children; }
}
export function decodeDocument(bytes: Uint8Array): string {
  return new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8", { fatal: true }).decode(bytes);
}
export function viewModes(name: string): ViewMode[] {
  const ext = name.split(".").pop()?.toLowerCase();
  if (["md", "markdown"].includes(ext ?? "")) return ["rendered", "plain"];
  if (ext === "csv") return ["table", "plain", "code"];
  if (ext === "tsv") return ["table", "plain"];
  if (ext === "svg") return ["image", "code"];
  if (["xlsx", "xls"].includes(ext ?? "")) return ["table"];
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico"].includes(ext ?? "")) return ["image"];
  if (["pdf", "doc", "docx", "ppt", "pptx"].includes(ext ?? "")) return ["pdf"];
  if (["html", "htm"].includes(ext ?? "")) return ["html", "code"];
  return languageForPath(name) || ["ps1", "rs", "go", "c", "cpp", "h", "java", "rb"].includes(ext ?? "") ? ["code", "plain"] : ["txt", "log", "ini", "env", "gitignore"].includes(ext ?? "") ? ["plain"] : ["unsupported"];
}
function useImageUrl(bytes: Uint8Array | undefined, extension: string) {
  const [source, setSource] = useState<{ bytes: Uint8Array; url: string }>();
  useEffect(() => {
    if (!bytes) { setSource(undefined); return; }
    const url = createImageUrl(bytes, extension);
    setSource({ bytes, url });
    return () => URL.revokeObjectURL(url);
  }, [bytes, extension]);
  return source && source.bytes === bytes ? source.url : "";
}
function LocalImage({ handle, src, alt }: { handle: string; src: string; alt?: string }) {
  const [bytes, setBytes] = useState<Uint8Array>(), [error, setError] = useState("");
  useEffect(() => {
    let active = true; setBytes(undefined); setError("");
    try { const path = decodeURIComponent(src.split(/[?#]/)[0] ?? ""); void filesApi().read(handle, path).then(value => { if (active) setBytes(value); }, error => { if (active) setError(errorText(error)); }); }
    catch (error) { setError(errorText(error)); }
    return () => { active = false; };
  }, [handle, src]);
  const url = useImageUrl(bytes, `.${src.split(/[?#]/)[0]?.split(".").pop()?.toLowerCase()}`);
  return url ? <img src={url} alt={alt ?? ""} /> : <span title={error} data-preview-pending-image={!error || undefined}>{alt ?? src}{error ? ` (${error})` : ""}</span>;
}
function SidebarImage({ bytes, extension, name, state, failed }: { bytes: Uint8Array; extension: string; name: string; state: ReadingState; failed(error: unknown): void }) {
  const url = useImageUrl(bytes, extension), viewport = useRef<HTMLDivElement>(null);
  const [naturalWidth, setNaturalWidth] = useState(0), [width, setWidth] = useState(420);
  const fit = naturalWidth ? (width - 32) / naturalWidth * 100 : 100, { zoom, change } = useZoom(state, viewport, fit);
  useEffect(() => { const observer = new ResizeObserver(([entry]) => { if (entry) setWidth(entry.contentRect.width); }); if (viewport.current) observer.observe(viewport.current); return () => observer.disconnect(); }, []);
  useLayoutEffect(() => { if (naturalWidth && viewport.current) { viewport.current.scrollTop = state.scroll.image?.top ?? 0; viewport.current.scrollLeft = state.scroll.image?.left ?? 0; } }, [naturalWidth]);
  return <div className="file-visual"><div className="file-image" ref={viewport} onScroll={e => { state.scroll.image = { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft }; }}>
    {url ? <img alt={name} src={url} onLoad={e => setNaturalWidth(e.currentTarget.naturalWidth)} onError={() => failed(new Error(`Image could not be decoded: ${name}`))} style={{ maxWidth: "none", width: naturalWidth ? naturalWidth * (zoom || fit) / 100 : "100%" }} /> : null}
  </div><ZoomBar zoom={zoom} fitPercent={fit} change={change} /></div>;
}
function PagedText({ preview, state, mode, wrap, isActive, failed, fromStart }: { preview: PreparedPreview; state: ReadingState; mode: ViewMode; wrap: boolean; isActive(): boolean; failed(error: unknown): void; fromStart(): void }) {
  const t = useUiText().filePreview, viewport = useRef<HTMLDivElement>(null), generation = useRef(0);
  const [text, setText] = useState(""), [eof, setEof] = useState(false), [busy, setBusy] = useState(true), [error, setError] = useState(""), [copied, setCopied] = useState(false);
  const [targetLine] = useState(state.lineRequest?.line);
  const [endLine] = useState(state.lineRequest?.endLine);
  // A distant link reads one window around the line, without loading every preceding page.
  const [firstLine] = useState(() => targetLine ? Math.max(1, targetLine - 100) : state.scroll[mode]?.firstLine ?? 1);
  const next = useRef(firstLine), pending = useRef(false), restoring = useRef(true);
  const saved = useRef<{ top: number; left: number } | null>(targetLine ? null : state.scroll[mode] ?? { top: 0, left: 0 });
  const load = async (restoreTo?: number) => {
    if (pending.current || !isActive()) return;
    pending.current = true; setBusy(true); const current = generation.current;
    try {
      // Publish the loaded range together so a version change can retain identical text.
      let offset = restoreTo === undefined ? next.current : firstLine;
      let content = "", atEnd: boolean;
      do {
        const page = await filesApi().readText(preview.handle, { offset });
        if (current !== generation.current || !isActive()) return;
        if (page.version !== preview.metadata.version) throw new Error("File changed; reload preview");
        content += page.text;
        offset = page.next;
        atEnd = page.eof;
      } while (!atEnd && restoreTo !== undefined && offset <= restoreTo);
      next.current = offset;
      state.loadedLines = Math.max(0, offset - firstLine);
      if (restoreTo === undefined) setText(previous => previous + content);
      else setText(content);
      setEof(atEnd); setCopied(false); setError(""); restoring.current = false;
    } catch (error) { if (current === generation.current && isActive()) { setError(errorText(error)); restoring.current = false; failed(error); } }
    finally { if (current === generation.current) { pending.current = false; setBusy(false); } }
  };
  useEffect(() => {
    restoring.current = true;
    void load(state.lineRequest?.line ?? firstLine + state.loadedLines - 1);
    return () => { generation.current++; pending.current = false; };
  }, [preview.handle]);
  useLayoutEffect(() => {
    if (busy || !targetLine || !state.lineRequest?.line) return;
    const el = viewport.current;
    el?.querySelector('.file-target-line')?.scrollIntoView({ block: "center", inline: "nearest" });
    if (el) state.scroll[mode] = { top: el.scrollTop, left: el.scrollLeft, firstLine };
    delete state.lineRequest.line;
  }, [busy, targetLine, firstLine, mode, state]);
  useLayoutEffect(() => {
    const element = viewport.current;
    // A resize can run after readText resolves but before React commits the text.
    // Never consume the saved position against the empty loading viewport.
    if (busy || !element || !saved.current) return;
    const restore = () => {
      if (!saved.current) return;
      element.scrollTop = saved.current.top; element.scrollLeft = saved.current.left;
      const pendingImages = element.querySelector('[data-preview-pending-image]') || [...element.querySelectorAll('img')].some(image => !image.complete);
      if (!pendingImages || saved.current.top === 0 && saved.current.left === 0) saved.current = null;
    };
    restore();
    const observer = new ResizeObserver(restore);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener('load', restore, true);
    return () => { observer.disconnect(); element.removeEventListener('load', restore, true); };
  }, [text, busy]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch (error) { setError(errorText(error)); } };
  return <div className="file-paged-text">
    <div className="file-text-actions"><span>{mode === "code" ? languageForPath(preview.metadata.name) || preview.metadata.extension.slice(1) : ""}</span>
      {firstLine > 1 ? <Button size="sm" onClick={fromStart}>{t.fromStart}</Button> : null}
      <Button size="sm" onClick={() => void copy()} disabled={busy && !text}>{copied ? t.copied : eof && firstLine === 1 ? t.copy : t.copyLoaded}</Button></div>
    <div className="file-text-scroll" ref={viewport} onWheelCapture={() => { saved.current = null; }} onPointerDownCapture={() => { saved.current = null; }} onKeyDownCapture={() => { saved.current = null; }} onScroll={e => {
      const el = e.currentTarget;
      if (!saved.current) state.scroll[mode] = { top: el.scrollTop, left: el.scrollLeft, firstLine };
      if (!restoring.current && !busy && !eof && !error && el.scrollHeight - el.scrollTop - el.clientHeight < 400) void load();
    }}>
      {eof && targetLine && targetLine >= next.current ? <p className="file-preview-note file-line-missing" role="status">{t.missingLine(targetLine)}</p> : null}
      {mode === "rendered" ? <div className="file-markdown message-markdown"><ReactMarkdown remarkPlugins={markdownRemarkPlugins} rehypePlugins={markdownRehypePlugins} components={{ ...markdownComponents,
        img: ({ src, alt }) => typeof src === "string" && !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src) ? <LocalImage handle={preview.handle} src={src} alt={alt} /> : <span>{alt}</span>,
      }}>{text}</ReactMarkdown></div> : <div className={`file-text${wrap ? " wrap" : ""}`}><CodeBlock language={mode === "code" ? preview.metadata.extension.slice(1) : ""} code={text} autoDetect={false}
        lineNumbers={mode === "code" || !!targetLine || firstLine > 1} firstLine={firstLine} highlightEnd={endLine} highlightLine={targetLine && targetLine < next.current ? targetLine : undefined} /></div>}
      {busy ? <LoadingState layout="inline">{t.loading}</LoadingState> : null}
      {error ? <Notice tone="danger" className="file-preview-error" action={<Button size="sm" onClick={() => void load()}>{t.retry}</Button>}>
        <ErrorDetails failure={failureOf(error, "read_text")} />
      </Notice> : !eof && !busy ? <Button size="sm" className="file-load-more" onClick={() => void load()}>{t.more}</Button> : null}
    </div>
  </div>;
}
export function DocumentViewer({ file, name, state, resolved, imageDialog }: { imageDialog?: ImageDialogControl; file: SessionFileRef; name: string; state: ReadingState; resolved?(metadata: FileMetadata): void }) {
  const t = useUiText().filePreview, [metadata, setMetadata] = useState<FileMetadata>();
  const modes = metadata ? metadata.kind === "unsupported" ? ["unsupported" as const] : viewModes("file" + metadata.extension) : viewModes(name);
  const [mode, setMode] = useState<ViewMode>(!imageDialog && state.mode && modes.includes(state.mode) ? state.mode : modes[0]!);
  const [wrap, setWrap] = useState(state.wrap), [revision, setRevision] = useState(0), [preparedMode, setPreparedMode] = useState<ViewMode>(), [preview, setPreview] = useState<PreparedPreview>(), [bytes, setBytes] = useState<Uint8Array>(), [error, setError] = useState<FileFailure>(), [fonts, setFonts] = useState(false);
  const key = JSON.stringify(file), textMode = ["rendered", "plain", "code"].includes(mode);
  const fatal = useRef<(error: unknown) => void>(() => {}), force = useRef(false), onResolved = useRef(resolved); onResolved.current = resolved;
  const liveHandle = useRef<string | undefined>(undefined);
  const availability = useFileApplications(file);
  const refresh = () => { force.current = true; setRevision(n => n + 1); };
  useEffect(() => {
    let active = true, epoch = 0, requestId: string | undefined, version: string | undefined, unavailable = false, checking = false;
    const release = () => { const id = requestId; requestId = undefined; liveHandle.current = undefined; if (id) void filesApi().call({ operation: "release", input: { request_id: id } }).catch(() => {}); };
    const fail = (cause: unknown, fromCheck = false) => {
      if (!active) return;
      epoch++; release();
      const failure = failureOf(cause);
      unavailable = fromCheck || failure.kind !== "unknown";
      reportFileFailure(file, failure);
      setPreview(undefined); setBytes(undefined); setError(failure);
    };
    fatal.current = fail;
    const load = async (known?: FileMetadata) => {
      const current = ++epoch; release();
      if (mode !== "code") setPreview(undefined);
      setBytes(undefined); setError(undefined); unavailable = false;
      const forced = force.current; force.current = false;
      try {
        const info = known ?? await checkFile(file, forced);
        if (!active || current !== epoch) return;
        version = info.version; setMetadata(info); onResolved.current?.(info);
        const available: ViewMode[] = info.kind === "unsupported" ? ["unsupported"] : viewModes("file" + info.extension);
        if (!available.includes(mode)) { setMode(available[0]!); return; }
        const request_id = crypto.randomUUID(); requestId = request_id;
        const result = await filesApi().call({ operation: "prepare", input: { ref: file, request_id, mode: textMode ? "text" : "bytes" } });
        if (!active || current !== epoch) { void filesApi().call({ operation: "release", input: { request_id } }).catch(() => {}); return; }
        const data = textMode ? undefined : await filesApi().read(result.handle);
        if (!active || current !== epoch) return;
        liveHandle.current = result.handle; version = result.metadata.version; state.version = version; setPreparedMode(mode); setPreview(result); setBytes(data);
      } catch (cause) { if (active && current === epoch) fail(cause); }
    };
    void load();
    const check = async () => {
      if (!active || checking) return; checking = true;
      const current = epoch;
      try {
        const info = await checkFile(file);
        if (active && current === epoch && (unavailable || version !== undefined && version !== info.version)) void load(info);
      } catch (cause) { if (active && current === epoch) fail(cause, true); }
      finally { checking = false; }
    };
    const timer = setInterval(() => { if (!document.hidden) void check(); }, 1500); window.addEventListener("focus", check);
    return () => { active = false; epoch++; clearInterval(timer); window.removeEventListener("focus", check); release(); };
  }, [key, revision, mode]);
  // An explicit native open may notice deletion before the next active-tab check.
  useEffect(() => { if (availability.previewError && preview) fatal.current(new FilePreviewError(availability.previewError)); }, [availability.previewError, preview]);
  const labels: Record<ViewMode, string> = { rendered: t.rendered, plain: t.plain, code: metadata?.kind === "html" ? t.htmlSource : t.code, image: t.imageView, table: t.tableView, pdf: "PDF", html: t.html, unsupported: "" };
  const path = metadata?.displayPath ?? name, split = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const imageUrl = useImageUrl(imageDialog && mode === "image" ? bytes : undefined, preview?.metadata.extension ?? "");
  const content = <div className="file-document-content">
      {error ? <FileFailurePanel failure={error} name={name} retry={refresh} /> : !preview || preparedMode !== mode || !textMode && !bytes ? <LoadingState>{t.loading}</LoadingState> : <PreviewBoundary key={mode === "code" ? preview.metadata.key : preview.handle} failed={cause => fatal.current(cause)}><Suspense fallback={<LoadingState>{t.loading}</LoadingState>}>
        {preview.metadata.kind === "unsupported" ? <EmptyState action={<OpenFileButton file={file} label />}>{t.unsupported}</EmptyState>
          : textMode ? <PagedText key={mode} preview={preview} state={state} mode={mode} wrap={wrap} isActive={() => liveHandle.current === preview.handle} failed={cause => fatal.current(cause)} fromStart={() => {
            delete state.scroll[mode]; if (state.lineRequest) delete state.lineRequest.line;
            state.loadedLines = 0; setPreview(undefined); refresh();
          }} />
          : mode === "image" ? <SidebarImage bytes={bytes!} extension={preview.metadata.extension} name={name} state={state} failed={cause => fatal.current(cause)} />
          : mode === "pdf" ? <PdfViewer bytes={bytes!} state={state} failed={cause => fatal.current(cause)} />
          : mode === "html" ? <HtmlViewer handle={preview.handle} bytes={bytes!}
            reload={() => { if (liveHandle.current === preview.handle) refresh(); }}
            failed={cause => { if (liveHandle.current === preview.handle) fatal.current(cause); }} />
          : <ExcelViewer bytes={bytes!} name={name} state={state} failed={cause => fatal.current(cause)} />}
      </Suspense></PreviewBoundary>}
    </div>;
  if (imageDialog) {
    const showingImage = mode === "image" && !error;
    return <ImageViewer dialog={imageDialog} name={(metadata?.name ?? name).split(/[\\/]/).pop() || name} path={path}
      url={imageUrl} loading={showingImage && !imageUrl} onDecodeError={cause => fatal.current(cause)}
      note={preview?.metadata.source === "history" && <>{t.history} <FileAvailabilityBadge file={file} history /></>}
      actions={<OpenFileButton file={file} viewer>
        <MenuItem icon={RefreshCw} onSelect={refresh}>{t.refresh}</MenuItem>
        {modes.filter(value => value !== mode).map(value => <MenuItem key={value} onSelect={() => setMode(value)}>{labels[value]}</MenuItem>)}
        {textMode && <MenuItem icon={WrapText} onSelect={() => { state.wrap = !wrap; setWrap(!wrap); }}>{t.wrap}</MenuItem>}
      </OpenFileButton>}>
      {showingImage ? null : content}
    </ImageViewer>;
  }
  return <section className="file-document">
    <header className="file-document-toolbar"><span className="file-display-path" title={path}><span>{path.slice(0, split + 1)}</span>{path.slice(split + 1)}</span>
      {modes.length > 1 ? <select aria-label={t.view} value={mode} onChange={e => { const value = e.target.value as ViewMode; state.mode = value; setMode(value); }}>{modes.map(value => <option key={value} value={value}>{labels[value]}</option>)}</select> : null}
      {textMode && mode !== "rendered" ? <IconButton size="sm" icon={WrapText} label={t.wrap} aria-pressed={wrap} onClick={() => { state.wrap = !wrap; setWrap(!wrap); }} /> : null}
      {preview?.missingFonts.length ? <IconButton size="sm" icon={AlertTriangle} label={t.fonts} aria-expanded={fonts} onClick={() => setFonts(!fonts)} /> : null}
      <IconButton size="sm" icon={RefreshCw} data-preview-refresh label={t.refresh} onClick={refresh} /><OpenFileButton file={file} />
    </header>
    {fonts && preview?.missingFonts.length ? <div className="file-preview-note" role="status">{t.fonts}{preview.missingFonts.join(", ")}</div> : null}
    {preview?.metadata.source === "history" ? <div className="file-preview-note">{t.history} <FileAvailabilityBadge file={file} history /></div> : null}
    {content}
  </section>;
}
