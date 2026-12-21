import { Card, CardLink } from "../../shared/ui/surface";
import { Notice } from "../../shared/ui/notice";
import { Button } from "../../shared/ui/button";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { FolderOpen, Globe, TerminalSquare } from "lucide-react";
import type { BrowserSnapshot, ManualToolEvent, TerminalSnapshot } from "@lxe/desktop-protocol";
import { ICON } from "../../shared/icon-size";
import { BrowserToolbar } from "../../shared/ui/browser-toolbar";
import { ViewportMenu } from "./ViewportMenu";
import { BrowserStorageMenu } from "./BrowserStorageMenu";
import { bindBrowserViewport } from "./browser-viewport";
import { useUiText } from "../../shared/i18n";
import type { PreviewTab } from "./layout-state";
import "@xterm/xterm/css/xterm.css";
export function toolBridge() { if (!window.lxe?.tools) throw new Error("Manual tools are unavailable in this desktop version"); return window.lxe.tools; }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
export function StartPanel({ open }: { open: (kind: "tree" | "terminal" | "browser") => void }) {
  const t = useUiText();
  return <div className="tools-start">
    {([ ["tree", FolderOpen, t.filePreview.files, t.manualTools.filesDescription], ["terminal", TerminalSquare, t.manualTools.newTerminal, t.manualTools.terminalDescription], ["browser", Globe, t.manualTools.browser, t.manualTools.browserDescription] ] as const).map(([kind, Icon, title, description]) =>
      <Card padding="lg" className="tools-start-card" key={kind}>
        <CardLink onClick={() => open(kind)}><span className="tools-start-content">
          <Icon size={ICON.xl} /><span><strong>{title}</strong><small>{description}</small></span>
        </span></CardLink>
      </Card>)}
  </div>;
}
export function TerminalPanel({ sessionId, tab, restart }: { sessionId: string; tab: PreviewTab; restart: () => void }) {
  const t = useUiText(), container = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<TerminalSnapshot | null>(), [error, setError] = useState("");
  useEffect(() => {
    if (!container.current) return;
    let disposed = false, sequence = -1, initialized = false;
    const pending: ManualToolEvent[] = [];
    // xterm draws text itself, so resolve the same CSS token used by code blocks.
    const screen = container.current;
    const fontFamily = getComputedStyle(screen).getPropertyValue("--font-mono").trim() || "monospace";
    const readTheme = () => {
      const style = getComputedStyle(screen);
      return {
        background: style.backgroundColor, foreground: style.color,
        cursor: style.getPropertyValue("--accent").trim(), cursorAccent: style.backgroundColor,
        // Computed color serializes alpha to rgba(), which xterm's parser supports.
        selectionBackground: getComputedStyle(screen, "::selection").backgroundColor,
      };
    };
    const terminal = new Terminal({ fontSize: 13, fontFamily, scrollback: 1000, cursorBlink: true, theme: readTheme() });
    const fit = new FitAddon(); terminal.loadAddon(fit); terminal.open(container.current);
    // Recolor the existing renderer without reconnecting the PTY or losing scrollback.
    const themeObserver = new MutationObserver(() => { terminal.options.theme = readTheme(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const fail = (cause: unknown) => { if (!disposed) setError(errorText(cause)); };
    const api = toolBridge();
    const receive = (event: ManualToolEvent) => {
      if (disposed) return;
      if (event.kind === "terminal.output" && event.id === tab.key && event.sessionId === sessionId) {
        if (!initialized) { pending.push(event); return; }
        if (event.sequence > sequence) { sequence = event.sequence; terminal.write(event.data); }
      } else if (event.kind === "terminal.state" && event.snapshot.id === tab.key && event.snapshot.sessionId === sessionId) {
        setState(event.snapshot); if (event.snapshot.error) setError(event.snapshot.error);
      }
    };
    const unsubscribe = api.subscribe(receive);
    const resize = () => { if (disposed || !container.current?.clientWidth || !container.current.clientHeight) return; fit.fit(); void api.call({ operation: "terminal.resize", input: { sessionId, id: tab.key, cols: Math.max(2, Math.min(500, terminal.cols)), rows: Math.max(2, Math.min(200, terminal.rows)) } }).catch(fail); };
    const observer = new ResizeObserver(resize); observer.observe(container.current);
    void api.call({ operation: "terminal.get", input: { sessionId, id: tab.key } }).then(snapshot => {
      if (disposed) return;
      setState(snapshot); initialized = true;
      if (snapshot) { sequence = snapshot.sequence; terminal.write(snapshot.output); if (snapshot.error) setError(snapshot.error); }
      pending.forEach(receive); pending.length = 0; resize(); terminal.focus();
    }).catch(fail);
    const input = terminal.onData(data => { for (const chunk of data.match(/[\s\S]{1,8192}/gu) ?? []) void api.call({ operation: "terminal.write", input: { sessionId, id: tab.key, data: chunk } }).catch(fail); });
    return () => { disposed = true; observer.disconnect(); themeObserver.disconnect(); unsubscribe(); input.dispose(); terminal.dispose(); };
  }, [sessionId, tab.key]);
  return <div className="tool-terminal"><div className="tool-terminal-screen" ref={container} />
    {error ? <div className="tool-error"><Notice tone="danger">{error}</Notice></div> : null}
    {state === null || state?.exited || state?.error || (error && !state) ? <div className="tool-status">{t.manualTools.ended}{state?.exitCode === undefined ? "" : ` (${state.exitCode})`}<Button size="sm" onClick={restart}>{t.manualTools.reopen}</Button></div> : null}
  </div>;
}
export function BrowserPanel({ sessionId, tab }: { sessionId: string; tab: PreviewTab }) {
  const t = useUiText(), viewport = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<BrowserSnapshot | null>(null), [error, setError] = useState("");
  const [savedUrl, setSavedUrl] = useState(tab.url);
  const [awaitingRestore, setAwaitingRestore] = useState(false);
  const [request, setRequest] = useState<{ url: string }>();
  useLayoutEffect(() => {
    let disposed = false;
    let park: (() => void) | undefined;
    const api = toolBridge();
    const input = { sessionId, id: tab.key };
    const unsubscribe = api.subscribe(event => {
      if (event.kind === "browser.reset" && event.id === tab.key && event.sessionId === sessionId) {
        disposed = true;
        park?.();
        park = undefined;
        setRequest(undefined);
        setSavedUrl(event.url);
        setState(null);
        setError("");
        setAwaitingRestore(true);
        return;
      }
      if (event.kind !== "browser.state" || event.snapshot.id !== tab.key || event.snapshot.sessionId !== sessionId || disposed) return;
      setState(event.snapshot);
    });
    async function show(initial = false) {
      // Only a new empty manual tab or an explicit restore can create a page.
      // An agent-created blank has url="" and must also pass the existing-tab check.
      const mount = initial && (request || savedUrl === undefined)
        ? await api.call({ operation: "browser.create", input: { ...input, url: request?.url } })
        : await api.call({ operation: "browser.mount", input });
      if (!mount) {
        if (!disposed) setAwaitingRestore(true);
        return;
      }
      if (disposed || !viewport.current) return;
      setAwaitingRestore(false);
      setState(mount);
      // A background page may have been suspended while the reply was in flight.
      park = bindBrowserViewport(viewport.current, mount, api, () => {
        park?.();
        void show().catch(fail);
      }, fail);
    }
    function fail(cause: unknown) {
      if (disposed) return;
      setError(errorText(cause));
      if (savedUrl && !park) setAwaitingRestore(true);
    }
    void show(true).catch(fail);
    return () => {
      disposed = true; unsubscribe(); park?.();
    };
  }, [sessionId, tab.key, savedUrl, request]);
  const pageUrl = awaitingRestore ? savedUrl : state?.url;
  const canNavigate = state !== null || (awaitingRestore && (!request || Boolean(error)));
  const restore = (url: string) => {
    setError("");
    setRequest({ url });
  };
  return <div className="tool-browser">
    <BrowserToolbar url={pageUrl ?? ""} enabled={canNavigate}
      extraAction={<><ViewportMenu state={state} onSelect={size => {
        setError("");
        void toolBridge().call({ operation: "browser.viewport", input: { sessionId, id: tab.key, size } })
          .catch(cause => setError(errorText(cause)));
      }} /><BrowserStorageMenu sessionId={sessionId} id={tab.key} api={toolBridge()} /></>}
      canGoBack={state?.canGoBack} canGoForward={state?.canGoForward} loading={state?.loading}
      onAction={action => {
        if (awaitingRestore) {
          if (action === "reload" && savedUrl) restore(savedUrl);
          else if (typeof action === "object") restore(action.url);
          return;
        }
        setError("");
        const input = { sessionId, id: tab.key };
        return typeof action === "object"
          ? toolBridge().call({ operation: "browser.navigate", input: { ...input, url: action.url } })
          : toolBridge().call({ operation: "browser.command", input: { ...input, command: action } });
      }}
      onOpenExternal={url => { window.open(url, "_blank", "noopener,noreferrer"); }} />
    {error || state?.error || state?.viewportError || state?.warning ? <div className="tool-error"><Notice tone="danger">{error || state?.error || state?.viewportError || state?.warning}</Notice></div> : null}
    <div className="tool-browser-viewport"><div ref={viewport} className="tool-browser-page" data-blank={!pageUrl || undefined} />
      {awaitingRestore && savedUrl ? <div className="tool-browser-restore">
        <strong>{tab.name}</strong><span>{savedUrl}</span>
        <Button size="sm" disabled={!canNavigate} onClick={() => restore(savedUrl)}>{t.manualTools.restorePage}</Button>
      </div> : (awaitingRestore || (state && !state.url)) ? <p>{t.manualTools.enterAddress}</p> : null}
    </div></div>;
}
