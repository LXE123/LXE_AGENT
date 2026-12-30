import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import {
  TEAM_CATALOG_REUSE_MS, teamTagKey, type TeamCatalogAction, type TeamCatalogItem, type TeamCatalogPage, type TeamCatalogQuery,
} from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { Button, IconButton } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/dialog";
import { LoadingState } from "../../shared/ui/feedback";
import { Notice } from "../../shared/ui/notice";
import { CardDepartment, CatalogFilters, CatalogSidebar, CatalogHeader, InputFormIcon, SkillMark, TagButton, departmentName } from "./catalog-controls";
import { TeamDetails, ReleaseNotes, useTeamDetail, catalogMessage } from "./team-details";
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

export function NativeCatalog({ epoch, visible, partner }: { epoch: number; visible: boolean; partner: boolean }) {
  const copy = useUiText().teamSkills.catalog;
  const desktop = window.lxe!.desktop;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState(initial);
  const [page, setPage] = useState<TeamCatalogPage>();
  const [index, setIndex] = useState<TeamCatalogPage["navigation"]>();
  const lastLoaded = useRef(0);
  const destination = useRef(initial);
  const back = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLButtonElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<string>();
  const [updateId, setUpdateId] = useState<string>();
  const update = page?.items.find(item => item.id === updateId);
  const [pending, setPending] = useState<TeamCatalogAction>();
  const scroll = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState(true);
  const detail = page?.items.find(item => item.id === selected);
  const filters = query.q || query.department || query.tags.length;
  const grouping = !partner && query.section === "all" && query.sort === "smart" && !query.q && !query.department;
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
  function filter(patch: Partial<TeamCatalogQuery>) {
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
    const moving = partner && query.tags.length > 0 &&
      (destination.current.section !== query.section || destination.current.department !== query.department);
    // Remote tag options ignore search. Local lists need the entire destination
    // to distinguish an unavailable tag from a keyword with no matches.
    const optionsOnly = moving && query.section !== "all" && !!query.q;
    const request = optionsOnly ? { ...query, q: "", tags: [] } : query;
    void desktop.teamCatalogList(epoch, request).then(next => {
      if (!active) return;
      destination.current = query;
      if (next.navigation || query.refresh) setIndex(next.navigation);
      if (moving) {
        const available = new Set(next.tags.map(teamTagKey));
        const tags = query.tags.filter(tag => available.has(teamTagKey(tag)));
        if (optionsOnly || tags.length !== query.tags.length) {
          setQuery(current => current === query ? { ...query, tags } : current);
          return;
        }
      }
      lastLoaded.current = Date.now();
      setPage(next);
      setLoading(false);
    }).catch(cause => {
      if (!active) return;
      setError(catalogMessage(cause, copy));
      setPage(undefined);
      setIndex(undefined);
      setSelected(undefined);
      setUpdateId(undefined);
      setLoading(false);
    });
    return () => { active = false; };
  }, [epoch, query, desktop, copy, partner]);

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
        setIndex(current => {
          if (!current) return current;
          const counts = { ...current.counts };
          if (!installed && action === "install") counts.installed++;
          if (installed && action === "uninstall") counts.installed = Math.max(0, counts.installed - 1);
          if (isUpdate(installed, item.version)) counts.updates = Math.max(0, counts.updates - 1);
          return { ...current, counts };
        });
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
    return full ? <>{install}{use}</> : <>{use}{install}</>;
  }
  const actionNotice = actionError && <Notice tone="danger" action={<Button size="sm" onClick={reload}>{copy.refresh}</Button>}>{actionError}</Notice>;

  function navigate(section: TeamCatalogQuery["section"], department: string | null) {
    setSelected(undefined);
    setActionError("");
    if (query.section !== section || query.department !== department) {
      filter({ section, department, tags: partner ? query.tags : [] });
    }
  }
  const closeDetail = () => { setSelected(undefined); setActionError(""); };
  const navigation = {
    partner, query, departments: index?.departments ?? page?.departments ?? [], onSelect: navigate, detail: !!detail,
    counts: index?.counts ?? (!loading && !filters && query.section === "all" ? { all: page?.total } : undefined),
    onHome: () => detail ? closeDetail() : scroll.current?.scrollTo({ top: 0, behavior: "smooth" }),
  };

  useLayoutEffect(() => {
    if (selected) back.current?.focus({ preventScroll: true });
    else if (previousFocus.current) {
      previousFocus.current.focus({ preventScroll: true });
      previousFocus.current = null;
    }
  }, [selected]);

  return <div className="team-native" data-partner={partner} hidden={!visible}>
    <CatalogSidebar {...navigation} />
    <div className="team-main">
      <CatalogHeader {...navigation} key={String(visible)}>
        {detail ? <Button className="team-back" ref={back} variant="ghost" icon={ArrowLeft}
          onKeyDown={event => { if (event.key === "Escape" && !pending) closeDetail(); }}
          onClick={closeDetail}>{copy.back}</Button> : <>
          <h1>{copy.library}</h1>
          {page && <span className="team-total" role="status">{copy.total(page.total)}</span>}
          <IconButton className="team-refresh" label={copy.refresh} icon={RefreshCw} loading={loading} disabled={!!pending} onClick={reload} />
        </>}
      </CatalogHeader>
      <div className="team-scroll" ref={scroll} hidden={!!detail}>
        <div className="team-directory">
          <CatalogFilters partner={partner} search={search} setSearch={setSearch} query={query} filter={filter}
            grid={grid} setGrid={setGrid} tags={page?.tags ?? []} active={visible && !detail} />
          {!detail && actionNotice}
          {error ? <Notice tone="danger" action={<Button onClick={reload}>{copy.retry}</Button>}>{error}</Notice>
            : !page ? <LoadingState /> : !page.items.length ? <div className="team-none">
              {query.section !== "all" ? <>
                {filters ? copy.noMatches : query.section === "updates" ? copy.noUpdates : copy.noInstalled}
                <Button onClick={() => navigate("all", null)}>{query.q ? copy.searchAll : copy.browse}</Button>
              </> : filters ? <>{copy.noMatches}<Button onClick={() => {
                const keepSearch = !!query.department || query.tags.length > 0;
                if (!keepSearch) setSearch("");
                filter({ department: null, tags: [], q: keepSearch ? query.q : "" });
              }}>{query.q && (query.department || query.tags.length) ? copy.expandSearch : copy.clear}</Button></>
                : copy.empty}
            </div> : <>
              {groups(page.items, grouping).map(({ group, items }) => <section className="team-group" key={group?.openId ?? "other"}>
                {group && <h2>{departmentName(page.departments.find(d => d.openId === group.openId)?.name ?? copy.other)}
                  <small>{group.count}</small></h2>}
                <ul className="team-results" data-grid={grid} aria-busy={loading}>
                  {items.map(item => {
                    const departments = item.departments.filter(d => d.openId !== (group?.openId ?? query.department));
                    const updated = Date.parse(item.updatedAt);
                    const name = item.displayName || item.name;
                    return <li key={item.id}>
                      <SkillMark item={item} />
                      <div className="team-body">
                        <button type="button" className="team-about" disabled={loading || !!pending} onClick={event => {
                          previousFocus.current = event.currentTarget;
                          setSelected(item.id);
                          setActionError("");
                        }}>{name}{item.hasInputForm && <InputFormIcon />}</button>
                        <div className="team-meta">
                          {partner ? <span>v{item.version}</span> : <span>{copy.downloadUsers(item.downloadUsers)}</span>}
                          {Number.isFinite(updated) && <time dateTime={item.updatedAt} title={new Date(updated).toLocaleString(document.documentElement.lang || undefined)}>
                            {copy.updatedAgo(Math.max(0, Math.floor((Date.now() - updated) / 86400000)), new Date(updated).toLocaleDateString(document.documentElement.lang || undefined))}
                          </time>}
                        </div>
                        <p className="team-summary">{item.description}</p>
                        <div className="team-footer">
                          {partner && (item.tags.length > 0 || item.departments.length > 0) && <div className="team-badges team-card-tags">
                            <CardDepartment key={String(visible && !detail)} departments={item.departments} selected={query.department}
                              onChange={department => navigate("all", department)} />
                            {item.tags.map(tag => <TagButton key={tag} location="card" tag={tag} value={query.tags}
                              onChange={tags => filter({ tags })} />)}
                          </div>}
                          {!partner && !!departments.length && <div className="team-badges">
                            {departments.map(d => <Button key={d.openId} className="team-dept-badge" size="sm" title={d.name}
                              onClick={() => navigate("all", d.openId)}><span>{departmentName(d.name)}</span></Button>)}
                          </div>}
                          <div className="team-controls">{actions(item)}</div>
                        </div>
                      </div>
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
      {detail && page && <TeamDetails partner={partner} key={detail.id + detail.version} epoch={epoch} item={detail} info={info}
        visible={visible} installed={page.installed[detail.id]} busy={!!pending} actions={actions(detail, true)} notice={actionNotice}
        onUninstall={() => void run(detail, "uninstall")}
        onClose={closeDetail}
        onRetry={reload} onTag={tag => { setSelected(undefined); filter(partner ? { tags: [tag] } : { tags: [tag], department: null, section: "all" }); }}
        onDepartment={id => navigate("all", id)} onDownload={version => void run(detail, "archive", version)} />}
    </div>
    {visible && update && <ConfirmDialog title={(update.displayName || update.name) + " · v" + page?.installed[update.id] + " → v" + update.version}
      description={copy.overwrite} confirmLabel={copy.confirmUpdate} cancelLabel={copy.cancel}
      pending={!!pending} confirmDisabled={loading || !info.data} onCancel={() => setUpdateId(undefined)} onConfirm={() => void run(update, "install")}>
      {info.error ? <Notice tone="danger" action={<Button onClick={reload}>{copy.retry}</Button>}>{info.error}</Notice>
        : !info.data ? <LoadingState /> : <ReleaseNotes detail={info.data} installed={page?.installed[update.id]} />}
    </ConfirmDialog>}
  </div>;
}
