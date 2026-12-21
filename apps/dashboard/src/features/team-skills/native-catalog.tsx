import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight, Boxes, Calculator, ChartColumn, Check, ChevronLeft, ChevronRight, Clipboard, Download, FileSpreadsheet,
  Handshake, Layers, ListChecks, Package, Palette, RefreshCw, Ship, ShoppingCart, Store, Table, Truck, Warehouse,
  type LucideIcon,
} from "lucide-react";
import {
  TEAM_SKILLS_URL, type TeamCatalogAction, type TeamCatalogItem, type TeamCatalogPage, type TeamCatalogQuery,
} from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { Button, IconButton } from "../../shared/ui/button";
import { ConfirmDialog, Dialog } from "../../shared/ui/dialog";
import { Input, Select } from "../../shared/ui/field";
import { LoadingState } from "../../shared/ui/feedback";
import { Notice } from "../../shared/ui/notice";
import "./native-catalog.css";

const icons = new Map<string, LucideIcon>(Object.entries({
  spreadsheet: FileSpreadsheet, chart: ChartColumn, calculator: Calculator, table: Table, "list-checks": ListChecks,
  clipboard: Clipboard, store: Store, "shopping-cart": ShoppingCart, warehouse: Warehouse, truck: Truck, ship: Ship,
  package: Package, boxes: Boxes, handshake: Handshake, palette: Palette, layers: Layers,
}));
const initial: TeamCatalogQuery = { q: "", tag: null, department: null, page: 1, sort: "smart" };
const sorts = ["smart", "updated", "downloads", "name"] as const;
type Copy = ReturnType<typeof useUiText>["teamSkills"]["catalog"];

function message(error: unknown, copy: Copy, local = false) {
  const reason = error instanceof Error ? error.message : String(error);
  const status = reason.match(/Team catalog HTTP (\d+)/)?.[1];
  switch (status) {
    case "401": return copy.expired;
    case "403": return copy.forbidden;
    case "404": case "409": return copy.stale;
    case "429": return copy.busy;
    case "503": return copy.unavailable;
    default: return local && !reason.includes("Team catalog") ? copy.failed + " · " + reason : copy.error;
  }
}

function Mark({ item }: { item: TeamCatalogItem }) {
  const Icon = icons.get(item.icon) ?? Layers;
  return <span className="team-mark" data-color={item.iconColor}><Icon size={ICON.lg} aria-hidden /></span>;
}

export function NativeCatalog({ epoch }: { epoch: number }) {
  const copy = useUiText().teamSkills.catalog;
  const desktop = window.lxe!.desktop;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState(initial);
  const [page, setPage] = useState<TeamCatalogPage>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<string>();
  const [update, setUpdate] = useState<TeamCatalogItem>();
  const [pending, setPending] = useState<TeamCatalogAction>();
  const scroll = useRef<HTMLDivElement>(null);
  const detail = page?.items.find(item => item.id === selected);
  const filters = query.q || query.department || query.tag;

  function filter(patch: Partial<TeamCatalogQuery>) {
    setQuery(old => ({ ...old, page: 1, ...patch }));
    setActionError("");
    scroll.current?.scrollTo(0, 0);
  }

  useEffect(() => {
    if (search.trim() === query.q) return;
    const timer = setTimeout(() => filter({ q: search.trim() }), 250);
    return () => clearTimeout(timer);
  }, [search, query.q]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void desktop.teamCatalogList(epoch, query).then(next => {
      if (active) setPage(next);
    }).catch(cause => {
      if (active) { setError(message(cause, copy)); setPage(undefined); setSelected(undefined); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [epoch, query, refresh, desktop, copy]);

  const reload = () => { setActionError(""); setRefresh(n => n + 1); };
  async function run(item: TeamCatalogItem, action: TeamCatalogAction["action"]) {
    const installed = page?.installed[item.id];
    const request = { action, id: item.id, version: action === "install" ? item.version : installed ?? item.version,
      ...(installed && { installed }) };
    setPending(request);
    setActionError("");
    try {
      if (await desktop.teamCatalogAction(epoch, request) && action !== "use") {
        setPage(current => {
          if (!current) return current;
          const versions = { ...current.installed };
          if (action === "install") versions[item.id] = item.version;
          else delete versions[item.id];
          return { ...current, installed: versions };
        });
      }
    } catch (cause) { setActionError(message(cause, copy, true)); }
    finally { setPending(undefined); setUpdate(undefined); }
  }

  function actions(item: TeamCatalogItem, full = false) {
    const installed = page?.installed[item.id];
    const newer = installed && installed.localeCompare(item.version, "en", { numeric: true }) < 0;
    const busy = pending?.id === item.id && pending.action;
    const disabled = !!pending || loading;
    return <>
      {full && installed && <Button variant="danger-soft" disabled={disabled} loading={busy === "uninstall"}
        onClick={() => void run(item, "uninstall")}>{copy.remove}</Button>}
      {installed && <Button disabled={disabled} loading={busy === "use"}
        onClick={() => void run(item, "use")}>{copy.use}</Button>}
      {(!installed || newer) && <Button variant={full ? "primary" : "secondary"} disabled={disabled}
        loading={busy === "install"} onClick={() => newer ? setUpdate(item) : void run(item, "install")}>
        {newer ? copy.update + " v" + item.version : copy.install}
      </Button>}
    </>;
  }
  const actionNotice = actionError && <Notice tone="danger" action={<Button size="sm" onClick={reload}>{copy.refresh}</Button>}>{actionError}</Notice>;

  return <div className="team-native" ref={scroll}>
    <div className="team-directory">
      <header>
        <h1>{copy.title}</h1>
        {page && <span className="team-total">{copy.total(page.total)}</span>}
        <IconButton className="team-refresh" label={copy.refresh} icon={RefreshCw} loading={loading} disabled={!!pending} onClick={reload} />
        <a href={TEAM_SKILLS_URL} target="_blank" rel="noopener noreferrer">{copy.manage}<ArrowUpRight size={ICON.sm} /></a>
      </header>
      <div className="team-filters">
        <Input type="search" maxLength={200} aria-label={copy.search}
          placeholder={copy.search} value={search} onChange={e => setSearch(e.currentTarget.value)} />
        <Select aria-label={copy.department} value={query.department ?? ""} onChange={e => filter({ department: e.currentTarget.value || null })}>
          <option value="">{copy.department}</option>
          {page?.departments.map(d => <option value={d.openId} key={d.openId}>{d.name.replace(/^LXR_/, "")} ({d.count})</option>)}
        </Select>
        <Select aria-label={copy.tag} value={query.tag ?? ""} onChange={e => filter({ tag: e.currentTarget.value || null })}>
          <option value="">{copy.tag}</option>
          {page?.tags.map(tag => <option key={tag}>{tag}</option>)}
        </Select>
        <Select aria-label={copy.sort} value={query.sort} onChange={e => filter({ sort: e.currentTarget.value as TeamCatalogQuery["sort"] })}>
          {sorts.map(sort => <option key={sort} value={sort}>{copy[sort]}</option>)}
        </Select>
      </div>
      {!detail && actionNotice}
      {error ? <Notice tone="danger" action={<Button onClick={reload}>{copy.retry}</Button>}>{error}</Notice>
        : !page ? <LoadingState /> : !page.items.length ? <div className="team-none">
          {filters ? <>{copy.noMatches}<Button onClick={() => { setSearch(""); filter(initial); }}>{copy.clear}</Button></> : copy.empty}
        </div> : <>
          <ul className="team-results" aria-busy={loading}>
            {page.items.map(item => {
              const installed = page.installed[item.id];
              return <li key={item.id}>
                <button type="button" className="team-about" onClick={() => { setSelected(item.id); setActionError(""); }}>
                  <Mark item={item} />
                  <span className="team-body">
                    <span className="team-name">{item.displayName || item.name}<small>v{item.version}</small></span>
                    <span className="team-summary">{item.description}</span>
                  </span>
                </button>
                <div className="team-meta">
                  <span><Download size={ICON.sm} />{copy.downloadUsers(item.downloadUsers)}</span>
                  {installed && <span className="team-installed"><Check size={ICON.sm} />{copy.installed} v{installed}</span>}
                </div>
                <div className="team-controls">{actions(item)}</div>
              </li>;
            })}
          </ul>
          {page.total > 24 && <nav className="team-pager">
            <IconButton label={copy.previous} icon={ChevronLeft} disabled={loading || page.page <= 1} onClick={() => filter({ page: page.page - 1 })} />
            {page.page} / {Math.ceil(page.total / 24)}
            <IconButton label={copy.next} icon={ChevronRight} disabled={loading || page.page * 24 >= page.total} onClick={() => filter({ page: page.page + 1 })} />
          </nav>}
        </>}
    </div>
    {detail && page && <Dialog title={detail.displayName || detail.name} description={detail.displayName ? detail.name : undefined}
      onClose={() => { setSelected(undefined); setActionError(""); }} busy={!!pending} footer={actions(detail, true)}>
      <div className="team-detail">
        <p>{detail.description}</p>
        <div className="team-tags">{detail.tags.map(tag => <Button size="sm" key={tag} onClick={() => {
          setSelected(undefined); filter({ tag });
        }}>{tag}</Button>)}</div>
        <dl>
          <dt>{copy.version}</dt><dd>v{detail.version}</dd>
          {page.installed[detail.id] && <><dt>{copy.local}</dt><dd>v{page.installed[detail.id]}</dd></>}
          <dt>{copy.date}</dt><dd>{new Date(detail.updatedAt).toLocaleDateString()}</dd>
          <dt>{copy.size}</dt><dd>{(detail.size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB</dd>
          {detail.departments.length > 0 && <><dt>{copy.applicable}</dt><dd>{detail.departments.map(d => d.name).join(" · ")}</dd></>}
        </dl>
        {actionNotice}
      </div>
    </Dialog>}
    {update && <ConfirmDialog title={(update.displayName || update.name) + " · v" + page?.installed[update.id] + " → v" + update.version}
      description={copy.overwrite} confirmLabel={copy.update + " v" + update.version} cancelLabel={copy.cancel}
      pending={!!pending} onCancel={() => setUpdate(undefined)} onConfirm={() => void run(update, "install")} />}
  </div>;
}
