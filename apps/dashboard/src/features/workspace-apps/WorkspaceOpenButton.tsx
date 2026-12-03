import { Button } from "../../shared/ui/button";
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Menu, MenuItem, useMenu } from '../../shared/ui/menu';
import { ChevronDown, ExternalLink, FolderOpen, LoaderCircle } from 'lucide-react';
import { ICON } from '../../shared/icon-size';
import { useUiText } from '../../shared/i18n';
import { workspaceApplications as state } from './state';
import './workspace-open.css';
function Icon({ icon }: { icon: string | null }) {
  const [failed, setFailed] = useState(false);
  return icon && !failed ? <img src={icon} alt="" onError={() => setFailed(true)} /> : <ExternalLink size={ICON.md} />;
}
export function WorkspaceOpenButton({ directory }: { directory: string }) {
  const t = useUiText(), copy = t.workspaceOpen;
  const snapshot = useSyncExternalStore(state.subscribe, state.getSnapshot);
  const { open, setOpen, triggerProps, menuProps } = useMenu({ placement: "bottom-end" });
  const [actionError, setActionError] = useState('');
  const split = useRef<HTMLDivElement>(null);
  const current = useRef(directory); current.current = directory;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; void state.load(); return () => { alive.current = false; }; }, []);
  useEffect(() => { setOpen(false); setActionError(''); }, [directory]);
  const platform = window.lxe?.desktop?.platform;
  const system = { id: platform === 'darwin' ? 'finder' : platform === 'win32' ? 'explorer' : 'system', name: platform === 'darwin' ? 'Finder' : platform === 'win32' ? copy.explorer : copy.system, icon: null };
  const apps = snapshot.error || !snapshot.apps.length ? [system] : snapshot.apps;
  const preferred = apps.find(app => app.id === snapshot.choice) ?? apps.find(app => app.id === system.id) ?? apps[0]!;
  const error = actionError || snapshot.error, hasMenu = apps.length > 1 || !!error;
  const name = (app: typeof preferred) => app.id === 'explorer' ? copy.explorer : app.id === 'terminal' ? copy.terminal : app.name;
  const act = async (id: string, remember: boolean) => {
    const path = directory; setOpen(false); setActionError('');
    try { await state.open(path, id, remember); }
    catch (cause) { if (alive.current && current.current === path) { setActionError(cause instanceof Error ? cause.message : String(cause)); setOpen(true); } }
  };
  return <div className="workspace-open-control">
    <div ref={split} className="workspace-open-split">
      <button className="workspace-open-part" type="button" disabled={!directory || snapshot.busy} title={`${copy.openIn(name(preferred))}\n${directory}`} aria-label={copy.openIn(name(preferred))} onClick={() => void act(preferred.id, false)}>
        {snapshot.busy ? <LoaderCircle className="conversation-spinner" size={ICON.sm} /> : preferred.icon ? <Icon key={preferred.icon} icon={preferred.icon} /> : <FolderOpen size={ICON.sm} />}
      </button>
      {hasMenu ? <button className="workspace-open-part" {...triggerProps} type="button" disabled={!directory || snapshot.busy} title={copy.more} aria-label={copy.more}><ChevronDown size={ICON.xs} /></button> : null}
    </div>
    {open && <Menu {...menuProps} anchor={split.current} className="workspace-open-menu" label={copy.more}>
      {apps.map(app => <MenuItem key={app.id} icon={<Icon key={app.icon} icon={app.icon} />}
        disabled={snapshot.busy} title={name(app)} onSelect={() => void act(app.id, true)}>
        {name(app)}{app.id === preferred.id ? ` (${t.filePreview.defaultApp})` : ''}
      </MenuItem>)}
      {error ? <div className="workspace-open-failure" role="alert"><pre>{error}</pre><Button variant="ghost" size="sm" className="workspace-open-retry" disabled={snapshot.loading || snapshot.busy} onClick={() => { setActionError(''); void state.load(true); }}>{t.filePreview.retry}</Button></div> : null}
    </Menu>}
  </div>;
}
