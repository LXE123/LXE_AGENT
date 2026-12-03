import { Tooltip } from "../../shared/ui/tooltip";
import { Spinner } from "../../shared/ui/spinner";
import { Button, IconButton } from "../../shared/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { Menu, MenuItem, MenuSeparator, useMenu } from "../../shared/ui/menu";
import { createPortal } from "react-dom";
import { ChevronDown, ExternalLink, FolderOpen, X } from "lucide-react";
import type { FileFailure, SessionFileRef } from "@lxe/desktop-protocol";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { failureOf, filesApi } from "./api";
import { reportFileFailure, useFileApplications } from "./application-state";
import { ErrorDetails, useFailureSummary } from "./FileFailure";
export function OpenFileButton({ file, label = false }: { file: SessionFileRef; label?: boolean }) {
  const t = useUiText().filePreview;
  const { apps, loaded, error: queryError, sourceError, load, check } = useFileApplications(file);
  const [actionError, setError] = useState<FileFailure>(), [busy, setBusy] = useState(false);
  const { open, setOpen, triggerProps, menuProps } = useMenu({ placement: "bottom-end" });
  const dismiss = useCallback(() => setError(undefined), []);
  const error = queryError;
  const missing = sourceError?.kind === "not_found";
  const anchor = useRef<HTMLDivElement>(null), locked = useRef(false), visible = useRef(false);
  const key = JSON.stringify(file);
  useEffect(() => {
    setError(undefined); setOpen(false);
    const refresh = () => { if (!document.hidden && visible.current) void check("fresh").catch(() => {}).then(() => load()); };
    window.addEventListener("focus", refresh);
    if (typeof IntersectionObserver === "undefined") { visible.current = true; refresh(); return () => window.removeEventListener("focus", refresh); }
    const observer = new IntersectionObserver(entries => { visible.current = entries.some(entry => entry.isIntersecting); if (visible.current) { refresh(); } }, { rootMargin: "160px" });
    if (anchor.current) observer.observe(anchor.current);
    return () => { observer.disconnect(); window.removeEventListener("focus", refresh); };
  }, [key]);
  useEffect(() => { if (missing) setOpen(false); else if (!loaded && visible.current) void load(); }, [missing, loaded]);
  useEffect(() => { if (open) void load(); }, [open]);
  const preferred = apps.find(app => app.default) ?? apps[0];
  const act = async (application?: string, reveal = false) => {
    if (locked.current) return; locked.current = true; setBusy(true); setError(undefined); setOpen(false);
    try { await filesApi().call({ operation: "open", input: { ref: file, ...(application ? { application } : {}), ...(reveal ? { reveal } : {}) } }); }
    catch (error) { const failure = failureOf(error, reveal ? "reveal" : "open"); if (reveal) failure.operation = "reveal"; reportFileFailure(file, failure, true); setError(failure); }
    finally { setBusy(false); locked.current = false; }
  };
  return <div className="file-open-control">
    <div className="file-open-split" ref={anchor}>
      <Tooltip content={missing ? t.fileMissing : preferred ? `${t.open} · ${preferred.name}` : loaded && !error ? t.reveal : t.open}>
        <button className="file-open-part" type="button" disabled={missing || busy || !loaded || !!queryError} aria-label={missing || preferred || error ? t.open : t.reveal} onClick={() => void act(preferred?.default ? undefined : preferred?.id, !preferred && loaded && !error)}>
          {busy ? <Spinner size="sm" /> : missing ? <ExternalLink size={ICON.sm} /> : preferred?.icon ? <img src={preferred.icon} alt={preferred.name} /> : !preferred && loaded && !error ? <FolderOpen size={ICON.sm} /> : <ExternalLink size={ICON.sm} />}
          {label ? <span>{missing || preferred ? t.open : t.reveal}</span> : null}
        </button>
      </Tooltip>
      {!missing && !(loaded && !error && !apps.length) && <Tooltip content={t.apps}>
        <button className="file-open-part" {...triggerProps} type="button" disabled={busy} aria-label={t.apps}>
          <ChevronDown size={ICON.xs} />
        </button>
      </Tooltip>}
    </div>
    {open && <Menu {...menuProps} anchor={anchor.current} className="file-open-menu" label={t.apps}>
      {apps.map(app => <MenuItem key={app.id} icon={app.icon ? <img src={app.icon} alt="" /> : ExternalLink}
        detail={app.default ? t.defaultApp : undefined} onSelect={() => void act(app.id)}>
        {app.name}
      </MenuItem>)}
      {error ? <div className="file-apps-failure"><p>{t.appsFailed}</p><Button variant="ghost" size="sm" className="file-open-retry" onClick={() => void check(true).catch(() => {}).then(() => load(true))}>{t.retry}</Button><ErrorDetails failure={error} /></div> : null}
      <MenuSeparator />
      <MenuItem icon={FolderOpen} onSelect={() => void act(undefined, true)}>{t.reveal}</MenuItem>
    </Menu>}
    {actionError ? <FileActionNotice host={anchor.current?.closest("dialog") ?? document.body} failure={actionError} close={dismiss} /> : null}
  </div>;
}

function FileActionNotice({ host, failure, close }: { host: HTMLElement; failure: FileFailure; close(): void }) {
  const t = useUiText().filePreview, summary = useFailureSummary(failure), [paused, setPaused] = useState(false);
  useEffect(() => { if (paused) return; const timer = setTimeout(close, 6000); return () => clearTimeout(timer); }, [failure, paused, close]);
  return createPortal(<div className="file-action-notice tool-sidebar-theme" role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false); }}><p>{summary}<IconButton size="sm" icon={X} label={t.close} onClick={close} /></p><ErrorDetails failure={failure} /></div>, host);
}
