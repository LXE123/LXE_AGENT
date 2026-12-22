import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import {
  TEAM_CATALOG_REUSE_MS, type TeamCatalogAction, type TeamCatalogItem, type TeamCatalogPage, type TeamCatalogQuery,
} from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { Button, IconButton } from "../../shared/ui/button";
import { ConfirmDialog, Dialog } from "../../shared/ui/dialog";
import { LoadingState } from "../../shared/ui/feedback";
import { Notice } from "../../shared/ui/notice";
import { CatalogFilters, CatalogSidebar, CatalogHeader, SkillMark, departmentName, branchOf, sectionName } from "./catalog-controls";
import { SourceNotes, TeamDetails, ReleaseNotes, useTeamDetail, catalogMessage } from "./team-details";
import "./native-catalog.css";

const initial: TeamCatalogQuery = { q: "", tags: [], section: "all", department: null, page: 1, sort: "smart" };
function isUpdate(installed: string | undefined, version: string) {
  return !!installed && installed.localeCompare(version, "en", { numeric: true }) < 0;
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
  const back = useRef<HTMLButtonElement>(null);
  const previousScroll = useRef(0);
  const previousFocus = useRef<HTMLButtonElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<string>();
  const [updateId, setUpdateId] = useState<string>();
  const update = page?.items.find(item => item.id === updateId);
  const [pending, setPending] = useState<TeamCatalogAction>();
  const scroll = useRef<HTMLDivElement>(null);
  const [previewId, setPreviewId] = useState<string>();
  const preview = page?.items.find(item => item.id === previewId);
  const zones = page?.zones ?? [];
  const branch = branchOf(zones, query.zone);
  const detail = page?.items.find(item => item.id === selected);
  const filters = query.q || query.department || query.tags.length;
  const grouping = query.section === "all" && query.sort === "smart" && !query.q && !query.department && !query.zone;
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
    if (previewId && !preview) setPreviewId(undefined);
    if (selected && !detail) setSelected(undefined);
    if (updateId && (!update || !isUpdate(page.installed[updateId], update.version))) {
      setUpdateId(undefined);
      setActionError(copy.stale);
    }
  }, [page, loading, selected, detail, previewId, preview, updateId, update, copy]);
  function filter(patch: Partial<TeamCatalogQuery>) {
    previousFocus.current = null;
    setLoading(true);
    setQuery(old => ({ ...old, refresh: false, page: 1, ...patch }));
    setActionError("");
  }

  // The results scroller is hidden while a detail is open. Reset only after a new filter is visible.
  useLayoutEffect(() => {
    if (!query.refresh) scroll.current?.scrollTo(0, 0);
  }, [query]);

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
      if (active) { setError(catalogMessage(cause, copy)); setPage(undefined); setPreviewId(undefined); setSelected(undefined); setUpdateId(undefined); }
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
    const size = full ? "md" : "sm";
    const use = installed && <Button size={size} variant={full && !newer ? "primary" : "secondary"}
      disabled={disabled} loading={busy === "use"} onClick={() => void run(item, "use")}>{copy.use}</Button>;
    const install = (!installed || newer) && <Button size={size} variant={full || newer ? "primary" : "secondary"} disabled={disabled}
      loading={busy === "install"} onClick={() => newer ? setUpdateId(item.id) : void run(item, "install")}>
      {!newer ? copy.install : full ? copy.update + " v" + item.version : copy.updateShort}
    </Button>;
    return full ? <>{install}{use}</> : install || use;
  }
  const actionNotice = actionError && <Notice tone="danger" action={<Button size="sm" onClick={reload}>{copy.refresh}</Button>}>{actionError}</Notice>;

  function navigate(section: TeamCatalogQuery["section"], zone?: string) {
    setSelected(undefined);
    if (query.section !== section || query.zone !== zone) filter({ section, zone });
  }
  const closeDetail = () => { setSelected(undefined); setActionError(""); };
  const navigation = {
    query, zones, onSelect: navigate, detail: !!detail,
    total: !query.zone && !loading && !filters && query.section === "all" ? page?.total : undefined,
    onHome: () => detail ? closeDetail() : scroll.current?.scrollTo({ top: 0, behavior: "smooth" }),
  };

  useLayoutEffect(() => {
    if (selected) back.current?.focus({ preventScroll: true });
    else if (previousFocus.current) {
      scroll.current?.scrollTo(0, previousScroll.current);
      previousFocus.current.focus({ preventScroll: true });
      previousFocus.current = null;
    }
  }, [selected]);

  return <div className="team-native" hidden={!visible}>
    <CatalogSidebar {...navigation} />
    <div className="team-main">
      <CatalogHeader {...navigation} key={String(visible)}>
        {detail ? <Button className="team-back" ref={back} variant="ghost" icon={ArrowLeft}
          onKeyDown={event => { if (event.key === "Escape" && !pending) closeDetail(); }}
          onClick={closeDetail}>{copy.back}</Button> : <>
          <h1>{sectionName(query, zones, copy)}</h1>
          {page && !loading && <span className="team-total" role="status">{copy.total(page.total)}</span>}
          <IconButton className="team-refresh" label={copy.refresh} icon={RefreshCw} loading={loading} disabled={!!pending} onClick={reload} />
        </>}
      </CatalogHeader>
      <div className="team-scroll" ref={scroll} hidden={!!detail}>
        <div className="team-directory">
          <CatalogFilters search={search} setSearch={setSearch} query={query} filter={filter}
            zones={zones} departments={page?.departments ?? []} tags={page?.tags ?? []} active={visible && !detail} />
          {!detail && !preview && actionNotice}
          {error ? <Notice tone="danger" action={<Button onClick={reload}>{copy.retry}</Button>}>{error}</Notice>
            : !page || (loading && !query.refresh) ? <LoadingState /> : !page.items.length ? <div className="team-none">
              {query.section !== "all" ? <>
                {filters ? copy.noMatches : query.section === "updates" ? copy.noUpdates : copy.noInstalled}
                <Button onClick={() => filter({ section: "all", department: null, tags: [] })}>{query.q ? copy.searchAll : copy.browse}</Button>
              </> : filters ? <>{copy.noMatches}<Button onClick={() => {
                const keepSearch = !!query.department || query.tags.length > 0;
                if (!keepSearch) setSearch("");
                filter({ department: null, tags: [], q: keepSearch ? query.q : "" });
              }}>{query.q && (query.department || query.tags.length) ? copy.expandSearch : copy.clear}</Button></>
                : copy.empty}
              {branch?.parentId && <Button onClick={() => filter({ zone: branch.rootId })}>{copy.widen}</Button>}
            </div> : <>
              {groups(page.items, grouping).map(({ group, items }) => <section className="team-group" key={group?.openId ?? "other"}>
                {group && <h2>{departmentName(page.departments.find(d => d.openId === group.openId)?.name ?? copy.other)}
                  <small>{group.count}</small></h2>}
                <ul className="team-results" aria-busy={loading}>
                  {items.map(item => {
                    const source = item.zones?.find(z => !query.zone || z.path.some(n => n.id === query.zone));
                    const price = source?.usage.split(" · ").at(-1)?.trim();
                    const label = source?.path.at(-1)?.name ?? item.tags[0] ??
                      (item.departments.length ? departmentName(item.departments[0]!.name) : copy.ungrouped);
                    const updated = Date.parse(item.updatedAt);
                    const name = item.displayName || item.name;
                    return <li key={item.id}>
                      <SkillMark item={item} />
                      <div className="team-body">
                        <button type="button" className="team-about" disabled={loading || !!pending} onClick={event => {
                          previousFocus.current = event.currentTarget;
                          previousScroll.current = scroll.current?.scrollTop ?? 0;
                          setPreviewId(item.id);
                          setActionError("");
                        }}>{name}</button>
                        <p className="team-summary">{item.description}</p>
                      </div>
                      <span className="team-category" title={label}>{label}</span>
                      <span className="team-price" title={source?.usage || new Date(updated).toLocaleString()}>
                        {price ? (price.length <= 16 ? price : copy.pricing) : query.zone ? copy.unspecified :
                          copy.updatedAgo(Math.max(0, Math.floor((Date.now() - updated) / 86400000)), new Date(updated).toLocaleDateString(document.documentElement.lang || undefined))}
                      </span>
                      <div className="team-controls">{actions(item)}</div>
                    </li>;
                  })}
                </ul>
              </section>)}
              {page.total > 24 && <nav className="team-pager">
                <Button disabled={loading || page.page <= 1} onClick={() => filter({ page: page.page - 1 })}>{copy.previous}</Button>
                {page.page} / {Math.ceil(page.total / 24)}
                <Button disabled={loading || page.page * 24 >= page.total} onClick={() => filter({ page: page.page + 1 })}>{copy.next}</Button>
              </nav>}
            </>}
        </div>
      </div>
      {visible && preview && <Dialog className="team-preview" title={preview.displayName || preview.name}
        eyebrow={<SkillMark item={preview} />} description={preview.name + " · v" + preview.version} dismissOnBackdrop
        onClose={() => { previousFocus.current = null; setPreviewId(undefined); }}
        footerStart={<Button className="team-open-details" variant="ghost" onClick={() => {
          setPreviewId(undefined); setSelected(preview.id);
        }}>{copy.fullDetail}</Button>} footer={actions(preview)}>
        {actionNotice}
        <div className="team-preview-copy">
          <p>{preview.description}</p>
          <SourceNotes item={preview} />
          <details open={preview.departments.length <= 3}>
            <summary>{copy.applicable} ({preview.departments.length})</summary>
            {preview.departments.map(d => departmentName(d.name)).join(" · ") || copy.unspecified}
          </details>
          <small>{copy.downloadUsers(preview.downloadUsers)} · {new Date(preview.updatedAt).toLocaleDateString(document.documentElement.lang || undefined)}</small>
        </div>
      </Dialog>}
      {detail && page && <TeamDetails key={detail.id + detail.version} epoch={epoch} item={detail} info={info}
        visible={visible} installed={page.installed[detail.id]} busy={!!pending} actions={actions(detail, true)} notice={actionNotice}
        onUninstall={() => void run(detail, "uninstall")}
        onClose={closeDetail}
        onRetry={reload} onTag={tag => { setSelected(undefined); filter({ tags: [tag], zone: undefined, department: null, section: "all" }); }}
        onDepartment={id => { setSelected(undefined); filter({ section: "all", zone: undefined, department: id, tags: [] }); }} onDownload={version => void run(detail, "archive", version)} />}
    </div>
    {visible && update && <ConfirmDialog title={(update.displayName || update.name) + " · v" + page?.installed[update.id] + " → v" + update.version}
      description={copy.overwrite} confirmLabel={copy.confirmUpdate} cancelLabel={copy.cancel}
      pending={!!pending} confirmDisabled={loading || !info.data} onCancel={() => setUpdateId(undefined)} onConfirm={() => void run(update, "install")}>
      {info.error ? <Notice tone="danger" action={<Button onClick={reload}>{copy.retry}</Button>}>{info.error}</Notice>
        : !info.data ? <LoadingState /> : <ReleaseNotes detail={info.data} installed={page?.installed[update.id]} />}
    </ConfirmDialog>}
  </div>;
}
