import { Tooltip } from "../../shared/ui/tooltip";
import { Notice } from "../../shared/ui/notice";
import { Spinner } from "../../shared/ui/spinner";
import { Button } from "../../shared/ui/button";
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Menu, MenuItem, useMenu } from '../../shared/ui/menu';
import { ChevronDown, ExternalLink, FolderOpen } from 'lucide-react';
import { ICON } from '../../shared/icon-size';
import { useUiText } from '../../shared/i18n';
import { workspaceApplications as state } from './state';
import './workspace-open.css';
function Icon({ icon }: { icon: string | null }) {
  const [failed, setFailed] = useState(false);
  return icon && !failed ? <img src={icon} alt="" onError={() => setFailed(true)} /> : <ExternalLink size={ICON.md} />;
}
export function useWorkspaceOpen(directory: string, { open, setOpen }: Pick<ReturnType<typeof useMenu>, "open" | "setOpen">) {
  const t = useUiText(), copy = t.workspaceOpen;
  const snapshot = useSyncExternalStore(state.subscribe, state.getSnapshot);
  const [actionError, setActionError] = useState('');
  const current = useRef(directory); current.current = directory;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; void state.load(); return () => { alive.current = false; }; }, []);
  useEffect(() => { setOpen(false); setActionError(''); }, [directory, setOpen]);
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
  const items = open && apps.map(app => <MenuItem key={app.id} icon={<Icon key={app.icon} icon={app.icon} />}
    disabled={snapshot.busy} title={name(app)} onSelect={() => void act(app.id, true)}>
    {name(app)}{app.id === preferred.id ? ` (${t.filePreview.defaultApp})` : ''}
  </MenuItem>);
  const failure = error ? <Notice tone="danger" className="workspace-open-failure" action={<Button variant="ghost" size="sm"
    disabled={snapshot.loading || snapshot.busy} onClick={() => { setActionError(''); void state.load(true); }}>{t.filePreview.retry}</Button>}>{error}</Notice> : null;
  return { preferred, busy: snapshot.busy, hasMenu, openLabel: copy.openIn(name(preferred)), items, failure,
    openDefault: () => void act(preferred.id, false) };
}

export function WorkspaceOpenButton({ directory }: { directory: string }) {
  const copy = useUiText().workspaceOpen;
  const menu = useMenu({ placement: "bottom-end" });
  const split = useRef<HTMLDivElement>(null);
  const { preferred, busy, hasMenu, openLabel, items, failure, openDefault } = useWorkspaceOpen(directory, menu);
  return <div className="workspace-open-control">
    <div ref={split} className="workspace-open-split">
      <Tooltip content={`${openLabel}\n${directory}`}>
        <button className="workspace-open-part" type="button" disabled={!directory || busy} aria-label={openLabel} onClick={openDefault}>
          {busy ? <Spinner size="sm" /> : preferred.icon ? <Icon key={preferred.icon} icon={preferred.icon} /> : <FolderOpen size={ICON.sm} />}
        </button>
      </Tooltip>
      {hasMenu && <Tooltip content={copy.more}>
        <button className="workspace-open-part" {...menu.triggerProps} type="button" disabled={!directory || busy} aria-label={copy.more}>
          <ChevronDown size={ICON.xs} />
        </button>
      </Tooltip>}
    </div>
    {menu.open && <Menu {...menu.menuProps} anchor={split.current} className="workspace-open-menu" label={copy.more}>
      {items}
      {failure}
    </Menu>}
  </div>;
}
