import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight, LayoutGrid, List, X, Boxes, Calculator, ChartColumn, Check, ChevronLeft, ChevronRight, Clipboard, Download, FileSpreadsheet,
  Handshake, Layers, ListChecks, Package, Palette, RefreshCw, Ship, ShoppingCart, Store, Table, Truck, Warehouse,
  type LucideIcon,
} from "lucide-react";
import {
  TEAM_CATALOG_REUSE_MS, TEAM_SKILLS_URL, type TeamCatalogAction, type TeamCatalogItem, type TeamCatalogPage, type TeamCatalogQuery,
} from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { Button, IconButton } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/dialog";
import { Input, Select } from "../../shared/ui/field";
import { LoadingState } from "../../shared/ui/feedback";
import { Notice } from "../../shared/ui/notice";
import { Tabs } from "../../shared/ui/tabs";
import { TeamDetails, ReleaseNotes, useTeamDetail, catalogMessage } from "./team-details";
import "./native-catalog.css";

const icons = new Map<string, LucideIcon>(Object.entries({
  spreadsheet: FileSpreadsheet, chart: ChartColumn, calculator: Calculator, table: Table, "list-checks": ListChecks,
  clipboard: Clipboard, store: Store, "shopping-cart": ShoppingCart, warehouse: Warehouse, truck: Truck, ship: Ship,
  package: Package, boxes: Boxes, handshake: Handshake, palette: Palette, layers: Layers,
}));
const initial: TeamCatalogQuery = { q: "", tags: [], section: "all", department: null, page: 1, sort: "smart" };
const sorts = ["smart", "updated", "downloads", "name"] as const;
function isUpdate(installed: string | undefined, version: string) {
  return !!installed && installed.localeCompare(version, "en", { numeric: true }) < 0;
}
function Mark({ item }: { item: TeamCatalogItem }) {
  const Icon = icons.get(item.icon) ?? Layers;
  return <span className="team-mark" data-color={item.iconColor}><Icon size={ICON.lg} aria-hidden /></span>;
}

function groups(items: TeamCatalogItem[], enabled: boolean) {
  const result: { group: TeamCatalogItem["departmentGroup"]; items: TeamCatalogItem[] }[] = [];
  for (const item of items) {
    const group = enabled ? item.departmentGroup : undefined;
    const last = result.at(-1);
    if (last && last.group?.openId === group?.openId) last.items.push(item);
    else result.push({ group, items: [item] });
  }
  return result;
}

export function NativeCatalog({ epoch, visible }: { epoch: number; visible: boolean }) {
  const copy = useUiText().teamSkills.catalog;
  const desktop = window.lxe!.desktop;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState(initial);
  const [page, setPage] = useState<TeamCatalogPage>();
  const lastLoaded = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<string>();
  const [updateId, setUpdateId] = useState<string>();
  const update = page?.items.find(item => item.id === updateId);
  const [pending, setPending] = useState<TeamCatalogAction>();
  const scroll = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState(false);
  const detail = page?.items.find(item => item.id === selected);
  const filters = query.q || query.department || query.tags.length;
  const grouping = query.sort === "smart" && !query.q && !query.department;
  // Refresh the list first. A retry must never start another request for a stale release.
  const info = useTeamDetail(epoch, loading ? undefined : update ?? detail);
  useLayoutEffect(() => {
    if (visible && lastLoaded.current && Date.now() - lastLoaded.current >= TEAM_CATALOG_REUSE_MS) {
      setLoading(true);
      setQuery(previous => ({ ...previous, refresh: true }));
    }
  }, [visible]);

  useEffect(() => {
    if (!page || loading) return;
    if (selected && !detail) setSelected(undefined);
    if (updateId && (!update || !isUpdate(page.installed[updateId], update.version))) {
      setUpdateId(undefined);
      setActionError(copy.stale);
    }
  }, [page, loading, selected, detail, updateId, update, copy]);
  const addTag = (tag: string) => {
    if (!tag || query.tags.includes(tag) || query.tags.length >= 5) return;
    filter({ tags: [...query.tags, tag] });
  };

  function filter(patch: Partial<TeamCatalogQuery>) {
    setQuery(old => ({ ...old, refresh: false, page: 1, ...patch }));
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
      if (active) { lastLoaded.current = Date.now(); setPage(next); }
    }).catch(cause => {
      if (active) { setError(catalogMessage(cause, copy)); setPage(undefined); setSelected(undefined); setUpdateId(undefined); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [epoch, query, desktop, copy]);

  const reload = () => {
    setActionError("");
    setLoading(true);
    setQuery(previous => ({ ...previous, refresh: true }));
  };
  async function run(item: TeamCatalogItem, action: TeamCatalogAction["action"], archiveVersion?: string) {
    const installed = page?.installed[item.id];
    const request = { action, id: item.id, name: item.name, version: archiveVersion ?? (action === "install" ? item.version : installed ?? item.version),
      ...(installed && { installed }) };
    setPending(request);
    setActionError("");
    try {
      if (await desktop.teamCatalogAction(epoch, request) && action !== "use" && action !== "archive") {
        if (query.section !== "all") {
          if (action === "uninstall" || query.section === "updates") setSelected(undefined);
          setQuery(previous => ({ ...previous, refresh: false }));
        }
        setPage(current => {
          if (!current) return current;
          const versions = { ...current.installed };
          if (action === "install") versions[item.id] = item.version;
          else delete versions[item.id];
          return { ...current, installed: versions };
        });
      }
    } catch (cause) { setActionError(catalogMessage(cause, copy, true)); }
    finally { setPending(undefined); setUpdateId(undefined); }
  }

  function actions(item: TeamCatalogItem, full = false) {
    const installed = page?.installed[item.id];
    const newer = isUpdate(installed, item.version);
    const busy = pending?.id === item.id && pending.action;
    const disabled = !!pending || loading || (full && !info.data);
    return <>
      {full && installed && <Button variant="danger-soft" disabled={disabled} loading={busy === "uninstall"}
        onClick={() => void run(item, "uninstall")}>{copy.remove}</Button>}
      {installed && <Button disabled={disabled} loading={busy === "use"}
        onClick={() => void run(item, "use")}>{copy.use}</Button>}
      {(!installed || newer) && <Button variant={full ? "primary" : "secondary"} disabled={disabled}
        loading={busy === "install"} onClick={() => newer ? setUpdateId(item.id) : void run(item, "install")}>
        {newer ? copy.update + " v" + item.version : copy.install}
      </Button>}
    </>;
  }
  const actionNotice = actionError && <Notice tone="danger" action={<Button size="sm" onClick={reload}>{copy.refresh}</Button>}>{actionError}</Notice>;

  return <div className="team-native" ref={scroll} hidden={!visible}>
    <div className="team-directory">
      <header>
        <h1>{copy.title}</h1>
        {page && <span className="team-total">{copy.total(page.total)}</span>}
        <IconButton className="team-refresh" label={copy.refresh} icon={RefreshCw} loading={loading} disabled={!!pending} onClick={reload} />
        <a href={TEAM_SKILLS_URL} target="_blank" rel="noopener noreferrer">{copy.manage}<ArrowUpRight size={ICON.sm} /></a>
      </header>
      <div className="team-views">
        <IconButton variant="ghost" icon={List} label={copy.list} aria-pressed={!grid} onClick={() => setGrid(false)} />
        <IconButton variant="ghost" icon={LayoutGrid} label={copy.grid} aria-pressed={grid} onClick={() => setGrid(true)} />
      </div>
      <Tabs label={copy.title} value={query.section} items={[
        { id: "all", label: copy.all }, { id: "installed", label: copy.installed }, { id: "updates", label: copy.updates },
      ]} onValueChange={section => filter({ section })}>
      <div className="team-filters">
        <Input type="search" maxLength={200} aria-label={copy.search}
          placeholder={copy.search} value={search} onChange={e => setSearch(e.currentTarget.value)} />
        <Select aria-label={copy.department} value={query.department ?? ""} onChange={e => filter({ department: e.currentTarget.value || null, tags: [] })}>
          <option value="">{copy.department}</option>
          {page?.departments.map(d => <option value={d.openId} key={d.openId}>{d.name.replace(/^LXR_/, "")}{query.section === "all" && ` (${d.count})`}</option>)}
        </Select>
        <Select aria-label={copy.tag} value="" disabled={query.tags.length >= 5} onChange={e => addTag(e.currentTarget.value)}>
          <option value="">{query.tags.length === 5 ? copy.tagLimit : query.tags.length ? copy.addTag : copy.tag}</option>
          {page?.tags.filter(tag => !query.tags.includes(tag)).map(tag => <option key={tag}>{tag}</option>)}
        </Select>
        <Select aria-label={copy.sort} value={query.sort} onChange={e => filter({ sort: e.currentTarget.value as TeamCatalogQuery["sort"] })}>
          {sorts.map(sort => <option key={sort} value={sort}>{copy[sort]}</option>)}
        </Select>
      </div>
      {!!query.tags.length && <div className="team-tags team-active-tags">{query.tags.map(tag =>
        <Button key={tag} size="sm" trailingIcon={X} aria-label={copy.removeTag(tag)}
          onClick={() => filter({ tags: query.tags.filter(value => value !== tag) })}>{tag}</Button>)}</div>}
      {!detail && actionNotice}
      {error ? <Notice tone="danger" action={<Button onClick={reload}>{copy.retry}</Button>}>{error}</Notice>
        : !page ? <LoadingState /> : !page.items.length ? <div className="team-none">
          {filters ? <>{copy.noMatches}<Button onClick={() => { setSearch(""); filter({ ...initial, section: query.section }); }}>{copy.clear}</Button></> : query.section === "all" ? copy.empty : query.section === "updates" ? copy.noUpdates : copy.noInstalled}
        </div> : <>
          {groups(page.items, grouping).map(({ group, items }) => <section className="team-group" key={group?.openId ?? "other"}>
            {group && <h2>{page.departments.find(d => d.openId === group.openId)?.name.replace(/^LXR_/, "") ?? copy.other}
              {query.section === "all" && <small>{group.count}</small>}</h2>}
            <ul className="team-results" data-grid={grid} aria-busy={loading}>
            {items.map(item => {
              const installed = page.installed[item.id];
              return <li key={item.id}>
                <button type="button" className="team-about" disabled={loading || !!pending} onClick={() => { setSelected(item.id); setActionError(""); }}>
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
          </section>)}
          {page.total > 24 && <nav className="team-pager">
            <IconButton label={copy.previous} icon={ChevronLeft} disabled={loading || page.page <= 1} onClick={() => filter({ page: page.page - 1 })} />
            {page.page} / {Math.ceil(page.total / 24)}
            <IconButton label={copy.next} icon={ChevronRight} disabled={loading || page.page * 24 >= page.total} onClick={() => filter({ page: page.page + 1 })} />
          </nav>}
        </>}
      </Tabs>
    </div>
    {visible && detail && page && <TeamDetails key={detail.id + detail.version} epoch={epoch} item={detail} info={info} installed={page.installed[detail.id]}
      busy={!!pending} footer={actions(detail, true)} notice={actionNotice}
      onClose={() => { setSelected(undefined); setActionError(""); }}
      onRetry={reload} onTag={tag => { setSelected(undefined); filter({ tags: [tag], department: null }); }}
      onDownload={version => void run(detail, "archive", version)} />}
    {visible && update && <ConfirmDialog title={(update.displayName || update.name) + " · v" + page?.installed[update.id] + " → v" + update.version}
      description={copy.overwrite} confirmLabel={copy.confirmUpdate} cancelLabel={copy.cancel}
      pending={!!pending} confirmDisabled={loading || !info.data} onCancel={() => setUpdateId(undefined)} onConfirm={() => void run(update, "install")}>
      {info.error ? <Notice tone="danger" action={<Button onClick={reload}>{copy.retry}</Button>}>{info.error}</Notice>
        : !info.data ? <LoadingState /> : <ReleaseNotes detail={info.data} installed={page?.installed[update.id]} />}
    </ConfirmDialog>}
  </div>;
}
