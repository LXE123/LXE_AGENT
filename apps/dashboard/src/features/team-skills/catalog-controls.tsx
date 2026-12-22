import { useId, useRef, useState, type ReactNode } from "react";
import {
  BookOpen, BookOpenCheck, Boxes, Calculator, ChartColumn, Check, ChevronDown, ClipboardList, ExternalLink, FileSpreadsheet, FolderHeart, Handshake,
  Layers, LibraryBig, ListChecks, Package, Palette, Ship, ShoppingCart, Store, Table, Truck, Upload, Warehouse, X,
  type LucideIcon,
} from "lucide-react";
import { TEAM_SKILLS_URL, type TeamCatalogItem, type TeamCatalogPage, type TeamCatalogQuery } from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { navigationIcons } from "../../shared/navigation-icons";
import { ICON } from "../../shared/icon-size";
import { Button } from "../../shared/ui/button";
import { Input, SearchInput, Select } from "../../shared/ui/field";
import { Popover } from "../../shared/ui/popover";

const icons = new Map<string, LucideIcon>(Object.entries({
  spreadsheet: FileSpreadsheet, chart: ChartColumn, calculator: Calculator, table: Table, "list-checks": ListChecks,
  clipboard: ClipboardList, store: Store, "shopping-cart": ShoppingCart, warehouse: Warehouse, truck: Truck, ship: Ship,
  package: Package, boxes: Boxes, handshake: Handshake, palette: Palette, layers: Layers,
}));
export function SkillMark({ item }: { item: TeamCatalogItem }) {
  const Icon = icons.get(item.icon) ?? Layers;
  return <span className="team-mark" data-color={item.iconColor}><Icon size={ICON.xl} strokeWidth={1.75} aria-hidden /></span>;
}

type Copy = ReturnType<typeof useUiText>["teamSkills"]["catalog"];
type Navigation = {
  query: TeamCatalogQuery;
  zones: Zones;
  total?: number;
  onSelect(section: TeamCatalogQuery["section"], zone?: string): void;
};

export function departmentName(name: string) {
  return name.replace(/^LXR_/, "");
}

type Zones = NonNullable<TeamCatalogPage["zones"]>;
export function branchOf(zones: Zones, value?: string) {
  const selected = zones.find(z => z.id === value);
  return selected?.parentId && selected.parentId !== selected.rootId
    ? zones.find(z => z.id === selected.parentId) : selected;
}

export function sectionName(query: TeamCatalogQuery, zones: Zones, copy: Copy) {
  return branchOf(zones, query.zone)?.name ?? (query.section === "all" ? copy.allSkills : copy[query.section]);
}

function Destinations({ query, zones, total, onSelect }: Navigation) {
  const copy = useUiText().teamSkills.catalog;
  const branch = branchOf(zones, query.zone);
  function entry(node: Zones[number]) {
    return <Button key={node.id} className="team-destination" size="lg" variant="ghost" title={node.name}
      data-child={!!node.parentId} aria-pressed={branch?.id === node.id} onClick={() => onSelect("all", node.id)}>
      <span>{node.name}</span><small>{node.count}</small>
    </Button>;
  }
  return <nav className="team-destinations" aria-label={copy.title}>
    <div>
      {(["all", "installed", "updates"] as const).map(section =>
        <Button key={section} className="team-destination" size="lg" variant="ghost" aria-pressed={!query.zone && query.section === section}
          onClick={() => onSelect(section)}><span>{section === "all" ? copy.allSkills : copy[section]}</span>
          {section === "all" && total !== undefined && <small>{total}</small>}
        </Button>)}
    </div>
    {zones.filter(z => !z.parentId).map(root => <div key={root.id}>
      {entry(root)}
      {branch?.rootId === root.id && zones.filter(z => z.parentId === root.id).map(entry)}
    </div>)}
  </nav>;
}

const knowledgeBase = "https://qcnd7w5806gy.feishu.cn/wiki/RenVwermEijBFrkQJljcoLyIn0g";

function LibraryLink({ icon: Icon, href, label }: { icon: LucideIcon; href: string; label: string }) {
  return <a className="team-link" href={href} target="_blank" rel="noopener noreferrer">
    <Icon size={ICON.md} aria-hidden />{label}<ExternalLink size={ICON.sm} aria-hidden />
  </a>;
}

function Contributions() {
  const copy = useUiText().teamSkills.catalog;
  return <LibraryLink icon={FolderHeart} href={TEAM_SKILLS_URL + "/contributions/mine"} label={copy.mine} />;
}

function HelpLinks() {
  const copy = useUiText().teamSkills.catalog;
  return <>
    <LibraryLink icon={BookOpenCheck} href={TEAM_SKILLS_URL + "/upload-guide"} label={copy.guide} />
    <LibraryLink icon={LibraryBig} href={knowledgeBase} label={copy.wiki} />
  </>;
}

type ShellProps = Navigation & { detail: boolean; onHome(): void };

export function CatalogSidebar({ detail, onHome, ...navigation }: ShellProps) {
  const text = useUiText().teamSkills;
  const copy = text.catalog;
  const [expanded, setExpanded] = useState(true);
  const id = useId();
  return <aside className="team-sidebar">
    <div className="team-brand">
      <Button variant="plain" aria-label={text.backToCatalog} onClick={onHome}>
        {navigationIcons["team-skills"]}<span><strong>{text.name}</strong><small>{copy.brand}</small></span>
      </Button>
    </div>
    <div className="team-sidebar-scroll">
      {detail ? <Button className="team-section-toggle" size="lg" variant="ghost" icon={BookOpen} onClick={onHome}>
        <strong>{copy.library}</strong>
      </Button> : <>
        <Button className="team-section-toggle" size="lg" variant="ghost" icon={BookOpen} aria-expanded={expanded}
          aria-controls={id} onClick={() => setExpanded(!expanded)}>
          <strong>{copy.library}</strong>
          {!expanded && (navigation.query.zone || navigation.query.section !== "all") &&
            <small>{sectionName(navigation.query, navigation.zones, copy)}</small>}
          <ChevronDown size={ICON.sm} aria-hidden />
        </Button>
        <div id={id} hidden={!expanded}><Destinations {...navigation} /></div>
      </>}
      <Contributions />
      <div className="team-help"><HelpLinks /></div>
    </div>
  </aside>;
}

export function CatalogHeader({ detail, onHome, children, ...navigation }: ShellProps & { children: ReactNode }) {
  const copy = useUiText().teamSkills.catalog;
  return <header className="team-header">
    <div className="team-topbar">
      <div className="team-compact-brand">
        <Button variant="plain" aria-label={copy.library} onClick={onHome}>{navigationIcons["team-skills"]}</Button>
      </div>
      {children}
      <a className="ui-button team-upload" data-variant={detail ? "secondary" : "primary"} data-size="md"
        aria-label={copy.upload} href={TEAM_SKILLS_URL + "/contributions/new"} target="_blank" rel="noopener noreferrer">
        <Upload size={ICON.md} aria-hidden /><span>{copy.upload}</span>
      </a>
    </div>
    <div className="team-mobile-nav">
      {detail ? <Button variant="ghost" size="sm" onClick={onHome}>{copy.library}</Button> : <CompactNavigation {...navigation} />}
      <Contributions /><HelpLinks />
    </div>
  </header>;
}

function CompactNavigation(props: Navigation) {
  const copy = useUiText().teamSkills.catalog;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return <div className="team-compact">
    <Button className="team-compact-trigger" ref={anchor} variant="ghost" aria-expanded={open} aria-haspopup="dialog" icon={BookOpen}
      trailingIcon={ChevronDown} onClick={() => setOpen(!open)}>
      <span>{copy.library}</span>
      {(props.query.zone || props.query.section !== "all") && <small>{sectionName(props.query, props.zones, copy)}</small>}
    </Button>
    {open && <Popover open anchor={anchor.current} onOpenChange={setOpen} role="dialog" aria-label={copy.title} className="team-department-menu">
      <Destinations {...props} onSelect={(section, zone) => { setOpen(false); props.onSelect(section, zone); }} />
    </Popover>}
  </div>;
}

function TagFilter({ options, value, onChange }: {
  options: string[]; value: string[]; onChange(tags: string[]): void;
}) {
  const copy = useUiText().teamSkills.catalog;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const anchor = useRef<HTMLButtonElement>(null);
  if (!options.length && !value.length && !open) return null;
  const full = value.length >= 5;
  const matches = options.filter(tag => tag.toLowerCase().includes(search.trim().toLowerCase()));
  function option(tag: string, menu: boolean) {
    const selected = value.includes(tag);
    return <Button key={tag} className="team-tag" variant="ghost" size="sm" aria-pressed={selected} title={tag}
      trailingIcon={selected ? (menu ? Check : X) : undefined} disabled={full && !selected}
      onClick={() => onChange(selected ? value.filter(t => t !== tag) : [...value, tag])}>
      <span>{tag}</span>
    </Button>;
  }
  return <div className="team-tag-filter" role="group" aria-label={copy.tag}>
    <span className="team-more"><Button ref={anchor} variant="ghost" size="sm" trailingIcon={ChevronDown}
      aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setSearch(""); setOpen(!open); }}>{value.length ? copy.labels : copy.tag}</Button></span>
    {value.map(tag => <span className="team-suggestion" key={tag}>{option(tag, false)}</span>)}
    {full && <small>{copy.tagLimit}</small>}
    {open && <Popover open anchor={anchor.current} onOpenChange={setOpen} className="team-tag-menu" role="dialog" aria-label={copy.more}
      onToggle={event => { if (event.newState === "open") event.currentTarget.querySelector("input")?.focus(); }}>
      <div className="team-tag-options">
        <Input type="search" placeholder={copy.findTag} aria-label={copy.findTag}
          value={search} onChange={event => setSearch(event.currentTarget.value)} />
        <small>{copy.tagSelection(value.length)}</small>
        <div>{matches.map(tag => option(tag, true))}{!matches.length && <p>{copy.noTags}</p>}</div>
      </div>
    </Popover>}
  </div>;
}

const sorts = ["smart", "updated", "downloads", "name"] as const;

export function CatalogFilters({ search, setSearch, query, filter, zones, departments, tags, active }: {
  search: string; setSearch(value: string): void; query: TeamCatalogQuery; filter(patch: Partial<TeamCatalogQuery>): void;
  zones: Zones; departments: TeamCatalogPage["departments"]; tags: string[]; active: boolean;
}) {
  const copy = useUiText().teamSkills.catalog;
  const branch = branchOf(zones, query.zone);
  const children = branch && zones.filter(z => z.parentId === branch.id);
  const label = branch?.parentId ? copy.business : copy.category;
  return <div className="team-filters">
    <div className="team-toolbar">
      <div className="team-search">
        <SearchInput maxLength={200} aria-label={copy.search} placeholder={copy.search} clearLabel={copy.clearSearch}
          value={search} onValueChange={setSearch} onKeyDown={event => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              setSearch("");
            }
          }} />
      </div>
      <Select className="team-sort" aria-label={copy.sort} value={query.sort} onChange={event => filter({ sort: event.currentTarget.value as TeamCatalogQuery["sort"] })}>
        {sorts.map(sort => <option key={sort} value={sort}>{copy[sort]}</option>)}
      </Select>
    </div>
    <div className="team-scopes">
      {branch && !!children?.length && <Select size="sm" className="team-group-select" aria-label={label} value={query.zone}
        onChange={e => filter({ zone: e.currentTarget.value })}>
        <option value={branch.id}>{label}</option>
        {children.map(z => <option key={z.id} value={z.id}>{z.name} ({z.count})</option>)}
      </Select>}
      {(!!departments.length || query.department) && <Select size="sm" className="team-department-select" aria-label={copy.applicable}
        value={query.department ?? ""} onChange={e => filter({ department: e.currentTarget.value || null })}>
        <option value="">{copy.department}</option>
        {query.department && !departments.some(d => d.openId === query.department) && <option value={query.department}>{copy.unspecified}</option>}
        {departments.map(d => <option key={d.openId} value={d.openId}>
          {departmentName(d.name)}{departments.some(other => other.name === d.name && other.openId !== d.openId) && " · " + d.openId.slice(-4)} ({d.count})
        </option>)}
      </Select>}
      <TagFilter key={String(active)} options={tags} value={query.tags} onChange={tags => filter({ tags })} />
      {(query.q || query.tags.length > 0 || query.department || (branch && branch.id !== query.zone)) && <Button variant="ghost" size="sm" onClick={() => {
        setSearch(""); filter({ zone: branch?.id, department: null, tags: [], q: "" });
      }}>{copy.clear}</Button>}
    </div>
    <div className="team-legend" aria-hidden="true">
      <span className="team-body">{copy.purpose}</span>
      <span className="team-category">{query.zone ? copy.business : copy.categoryLabel}</span>
      <span className="team-price">{query.zone ? copy.price : copy.priceOrUpdated}</span>
      <span className="team-controls" />
    </div>
  </div>;
}
