import { Tooltip } from "../../shared/ui/tooltip";
import { Spinner } from "../../shared/ui/spinner";
import { Button, IconButton } from "../../shared/ui/button";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Menu, MenuItem, MenuSeparator, useMenu } from "../../shared/ui/menu";
import { Toast } from "../../shared/ui/toast";
import { ChevronDown, Ellipsis, ExternalLink, FolderOpen } from "lucide-react";
import type { FileFailure, SessionFileRef } from "@lxe/desktop-protocol";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { failureOf, filesApi } from "./api";
import { reportFileFailure, useFileApplications } from "./application-state";
import { ErrorDetails, useFailureSummary } from "./FileFailure";
export function OpenFileButton({ file, label = false, viewer, children }: { file: SessionFileRef; label?: boolean; viewer?: boolean; children?: ReactNode }) {
  const t = useUiText().filePreview;
  const { apps, loaded, error, sourceError, load, check } = useFileApplications(file);
  const [actionError, setError] = useState<FileFailure>(), [busy, setBusy] = useState(false);
  const { open, setOpen, triggerProps, menuProps } = useMenu({ placement: "bottom-end" });
  const dismiss = useCallback(() => setError(undefined), []);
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
  const hasViewerItems = !!children;
  useEffect(() => {
    if (missing) { if (!hasViewerItems) setOpen(false); }
    else if (!loaded && visible.current) void load();
  }, [missing, loaded, hasViewerItems]);
  useEffect(() => { if (open) void load(); }, [open]);
  const preferred = apps.find(app => app.default) ?? apps[0];
  const act = async (application?: string, reveal = false) => {
    if (locked.current) return; locked.current = true; setBusy(true); setError(undefined); setOpen(false);
    try { await filesApi().call({ operation: "open", input: { ref: file, ...(application ? { application } : {}), ...(reveal ? { reveal } : {}) } }); }
    catch (error) { const failure = failureOf(error, reveal ? "reveal" : "open"); if (reveal) failure.operation = "reveal"; reportFileFailure(file, failure, true); setError(failure); }
    finally { setBusy(false); locked.current = false; }
  };
  const reveal = !missing && loaded && !error && !preferred;
  const tooltip = missing ? t.fileMissing : preferred ? t.open + " · " + preferred.name : reveal ? t.reveal : t.open;
  const primary = {
    disabled: missing || busy || !loaded || !!error,
    onClick: () => void act(preferred?.default ? undefined : preferred?.id, reveal),
  };
  const showApps = !missing && (!loaded || !!error || apps.length > 0);
  return <div className="file-open-control">
    {viewer ? <div className="image-file-actions" ref={anchor}>
      <IconButton icon={reveal ? FolderOpen : ExternalLink} label={reveal ? t.reveal : t.open}
        tooltip={tooltip} loading={busy} {...primary} />
      {(hasViewerItems || showApps) && <IconButton icon={Ellipsis} {...triggerProps} label={t.imageMore} disabled={busy} />}
    </div> : <div className="file-open-split" ref={anchor}>
      <Tooltip content={tooltip}>
        <button className="file-open-part" type="button" aria-label={reveal ? t.reveal : t.open} {...primary}>
          {busy ? <Spinner size="sm" /> : missing ? <ExternalLink size={ICON.sm} /> : preferred?.icon ? <img src={preferred.icon} alt={preferred.name} /> : reveal ? <FolderOpen size={ICON.sm} /> : <ExternalLink size={ICON.sm} />}
          {label ? <span>{reveal ? t.reveal : t.open}</span> : null}
        </button>
      </Tooltip>
      {showApps && <Tooltip content={t.apps}>
        <button className="file-open-part" {...triggerProps} type="button" disabled={busy} aria-label={t.apps}>
          <ChevronDown size={ICON.xs} />
        </button>
      </Tooltip>}
    </div>}
    {open && <Menu {...menuProps} anchor={anchor.current} className="file-open-menu" label={viewer ? t.imageMore : t.apps}>
      {children}
      {!missing && <>
        {hasViewerItems && (apps.length > 0 || error) && <MenuSeparator />}
        {apps.map(app => <MenuItem key={app.id} icon={app.icon ? <img src={app.icon} alt="" /> : ExternalLink}
          detail={app.default ? t.defaultApp : undefined} onSelect={() => void act(app.id)}>
          {app.name}
        </MenuItem>)}
        {error ? <div className="file-apps-failure"><p>{t.appsFailed}</p><Button variant="ghost" size="sm" className="file-open-retry" onClick={() => void check(true).catch(() => {}).then(() => load(true))}>{t.retry}</Button><ErrorDetails failure={error} /></div> : null}
        {(hasViewerItems || apps.length > 0 || error) && <MenuSeparator />}
        <MenuItem icon={FolderOpen} onSelect={() => void act(undefined, true)}>{t.reveal}</MenuItem>
      </>}
    </Menu>}
    {actionError ? <FileActionNotice failure={actionError} close={dismiss} /> : null}
  </div>;
}

function FileActionNotice({ failure, close }: { failure: FileFailure; close(): void }) {
  const t = useUiText().filePreview;
  const summary = useFailureSummary(failure);
  return <Toast tone="danger" dismissLabel={t.close} onDismiss={close}>
    {summary}<ErrorDetails failure={failure} />
  </Toast>;
}
