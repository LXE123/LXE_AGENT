import { useId, useRef, useState, type ReactNode } from "react";
import {
  BookOpen, BookOpenCheck, Boxes, Calculator, ChartColumn, Check, ChevronDown, ClipboardList, ExternalLink, FolderHeart, Handshake,
  Layers, LayoutGrid, LibraryBig, List, ListChecks, Package, Palette, Ship, ShoppingCart, Store, Table, Truck, Upload, Warehouse, X,
  type LucideIcon,
} from "lucide-react";
import { TEAM_SKILLS_URL, teamTagKey as tagKey, type TeamCatalogItem, type TeamCatalogPage, type TeamCatalogQuery } from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { navigationIcons } from "../../shared/navigation-icons";
import { ICON } from "../../shared/icon-size";
import { Button, IconButton } from "../../shared/ui/button";
import { Input, SearchInput, Select } from "../../shared/ui/field";
import { Spreadsheet } from "../../shared/ui/file-type-icon";
import { Popover } from "../../shared/ui/popover";
import { Tooltip } from "../../shared/ui/tooltip";

const icons = new Map<string, LucideIcon>(Object.entries({
  spreadsheet: Spreadsheet, chart: ChartColumn, calculator: Calculator, table: Table, "list-checks": ListChecks,
  clipboard: ClipboardList, store: Store, "shopping-cart": ShoppingCart, warehouse: Warehouse, truck: Truck, ship: Ship,
  package: Package, boxes: Boxes, handshake: Handshake, palette: Palette, layers: Layers,
}));
export function SkillMark({ item }: { item: TeamCatalogItem }) {
  const Icon = icons.get(item.icon) ?? Layers;
  return <span className="team-mark" data-color={item.iconColor}><Icon size={ICON.xl} strokeWidth={1.75} aria-hidden /></span>;
}

export function InputFormIcon() {
  const label = useUiText().teamSkills.catalog.inputForm;
  return <Tooltip content={label} placement="bottom">
    <span className="team-input-form" role="img" aria-label={label}><ClipboardList size={ICON.sm} aria-hidden /></span>
  </Tooltip>;
}

type Copy = ReturnType<typeof useUiText>["teamSkills"]["catalog"];
type Navigation = {
  query: TeamCatalogQuery;
  departments: TeamCatalogPage["departments"];
  counts?: Partial<Record<TeamCatalogQuery["section"], number>>;
  onSelect(section: TeamCatalogQuery["section"], department: string | null): void;
};

export function departmentName(name: string) {
  return name.replace(/^LXR_/, "");
}

export function sectionName(query: TeamCatalogQuery, departments: Navigation["departments"], copy: Copy) {
  if (query.department) {
    const selected = departments.find(row => row.openId === query.department);
    return selected ? departmentName(selected.name) : copy.applicable;
  }
  return query.section === "all" ? copy.allSkills : copy[query.section];
}

export function CardDepartment({ departments, selected, onChange }: {
  departments: TeamCatalogItem["departments"]; selected: string | null; onChange(id: string | null): void;
}) {
  const copy = useUiText().teamSkills.catalog;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (departments.length <= 2) return <>{departments.filter(d => d.openId !== selected).map(d =>
    <Button key={d.openId} size="sm" className="team-dept-badge" variant="tag" title={d.name} onClick={() => onChange(d.openId)}>
      <span>{departmentName(d.name)}</span>
    </Button>)}</>;
  return <>
    <Button ref={anchor} size="sm" className="team-dept-badge" variant="tag" aria-expanded={open}
      aria-haspopup="dialog" title={departments.map(d => d.name).join(" · ")} onClick={() => setOpen(!open)}>
      <span>{copy.multiDepartment}</span>
    </Button>
    {open && <Popover open anchor={anchor.current} onOpenChange={setOpen} className="team-department-menu" role="dialog" aria-label={copy.applicable}>
      <div className="team-destinations">
        {departments.map(d => <Button key={d.openId} className="team-destination" variant="ghost" title={d.name}
          aria-pressed={d.openId === selected} trailingIcon={d.openId === selected ? Check : undefined} onClick={() => { setOpen(false); onChange(d.openId); }}>
          <span>{departmentName(d.name)}</span>
        </Button>)}
      </div>
    </Popover>}
  </>;
}

function Destinations({ query, departments, counts, onSelect }: Navigation) {
  const copy = useUiText().teamSkills.catalog;
  return <nav className="team-destinations" aria-label={copy.title}>
    <div>
      {(["all", "installed", "updates"] as const).map(section =>
        <Button key={section} className="team-destination" size="lg" variant="ghost" aria-pressed={!query.department && query.section === section}
          onClick={() => onSelect(section, null)}><span>{section === "all" ? copy.allSkills : copy[section]}</span>
          {counts?.[section] !== undefined && <small className={section === "updates" && counts.updates ? "team-updates-count" : undefined}>{counts[section]}</small>}
        </Button>)}
    </div>
    {!!departments.length && <div>
      {departments.map(({ openId, name, count }) =>
        <Button key={openId} className="team-destination" size="lg" variant="ghost" title={name} aria-pressed={query.department === openId}
          onClick={() => onSelect("all", openId)}>
          <span>{departmentName(name)}</span><small>{count}</small>
        </Button>)}
    </div>}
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

type ShellProps = Navigation & { partner: boolean; detail: boolean; onHome(): void };

export function CatalogSidebar({ partner, detail, onHome, ...navigation }: ShellProps) {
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
        <Button className="team-section-toggle" size="lg" variant="ghost" icon={BookOpen} aria-current="page" aria-expanded={expanded}
          aria-controls={id} onClick={() => setExpanded(!expanded)}>
          <strong>{copy.library}</strong>
          {!expanded && (navigation.query.department || navigation.query.section !== "all") &&
            <small>{sectionName(navigation.query, navigation.departments, copy)}</small>}
          <ChevronDown size={ICON.sm} aria-hidden />
        </Button>
        <div id={id} hidden={!expanded}><Destinations {...navigation} /></div>
      </>}
      {!partner && <>
        <Contributions />
        <div className="team-help"><HelpLinks /></div>
      </>}
    </div>
  </aside>;
}

export function CatalogHeader({ partner, detail, onHome, children, ...navigation }: ShellProps & { children: ReactNode }) {
  const copy = useUiText().teamSkills.catalog;
  return <header className="team-header">
    <div className="team-topbar">
      <div className="team-compact-brand">
        <Button variant="plain" aria-label={copy.library} onClick={onHome}>{navigationIcons["team-skills"]}</Button>
      </div>
      {children}
      {!partner && <a className="ui-button team-upload" data-variant={detail ? "secondary" : "primary"} data-size="md"
        aria-label={copy.upload} href={TEAM_SKILLS_URL + "/contributions/new"} target="_blank" rel="noopener noreferrer">
        <Upload size={ICON.md} aria-hidden /><span>{copy.upload}</span>
      </a>}
    </div>
    <div className="team-mobile-nav">
      {detail ? <Button variant="ghost" size="sm" onClick={onHome}>{copy.library}</Button> : <CompactNavigation {...navigation} />}
      {!partner && <><Contributions /><HelpLinks /></>}
    </div>
  </header>;
}

function CompactNavigation(props: Navigation) {
  const copy = useUiText().teamSkills.catalog;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return <div className="team-compact">
    <Button className="team-compact-trigger" ref={anchor} variant="ghost" aria-current="page" aria-expanded={open} aria-haspopup="dialog" icon={BookOpen}
      trailingIcon={ChevronDown} onClick={() => setOpen(!open)}>
      <span>{copy.library}</span>
      {(props.query.department || props.query.section !== "all") && <small>{sectionName(props.query, props.departments, copy)}</small>}
    </Button>
    {open && <Popover open anchor={anchor.current} onOpenChange={setOpen} role="dialog" aria-label={copy.title} className="team-department-menu">
      <Destinations {...props} onSelect={(section, department) => { setOpen(false); props.onSelect(section, department); }} />
    </Popover>}
  </div>;
}

function hasTag(value: string[], tag: string) {
  const key = tagKey(tag);
  return value.some(t => tagKey(t) === key);
}
const maxTags = 5;

export function TagButton({ tag, value, onChange, location }: {
  tag: string; value: string[]; onChange(tags: string[]): void; location: "card" | "toolbar" | "menu";
}) {
  const key = tagKey(tag);
  const selected = hasTag(value, tag);
  return <Button className="team-tag" variant={location === "card" ? "tag" : "ghost"} size="sm" aria-pressed={selected} title={tag}
    trailingIcon={selected ? (location === "menu" ? Check : X) : undefined} disabled={value.length >= maxTags && !selected}
    onClick={() => onChange(selected ? value.filter(t => tagKey(t) !== key) : [...value, tag])}>
    <span>{tag}</span>
  </Button>;
}

function TagFilter({ options, value, onChange }: {
  options: string[]; value: string[]; onChange(tags: string[]): void;
}) {
  const copy = useUiText().teamSkills.catalog;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const anchor = useRef<HTMLButtonElement>(null);
  if (!options.length && !value.length && !open) return null;
  const full = value.length >= maxTags;
  const term = tagKey(search);
  const matches = options.filter(tag => tagKey(tag).includes(term));
  const suggestions = new Map(options.slice(0, 6).map(tag => [tagKey(tag), tag]));
  for (const tag of value) {
    const key = tagKey(tag);
    if (!suggestions.has(key)) suggestions.set(key, tag);
  }
  return <div className="team-tag-filter" role="group" aria-label={copy.tag}>
    <Button variant="ghost" size="sm" aria-pressed={!value.length} onClick={() => onChange([])}>{copy.all}</Button>
    {[...suggestions.values()].map(tag =>
      <span className="team-suggestion" key={tag} data-selected={hasTag(value, tag)}>
        <TagButton tag={tag} value={value} onChange={onChange} location="toolbar" />
      </span>)}
    {(options.length > 2 || open) && <span className="team-more" data-extra={options.length > 6 || open}><Button ref={anchor} variant="ghost" size="sm" trailingIcon={ChevronDown}
      aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setSearch(""); setOpen(!open); }}>{copy.more}</Button></span>}
    {full && <small>{copy.tagLimit}</small>}
    {open && <Popover open anchor={anchor.current} onOpenChange={setOpen} className="team-tag-menu" role="dialog" aria-label={copy.more}
      onToggle={event => { if (event.newState === "open") event.currentTarget.querySelector("input")?.focus(); }}>
      <div className="team-tag-options">
        <Input type="search" placeholder={copy.findTag} aria-label={copy.findTag}
          value={search} onChange={event => setSearch(event.currentTarget.value)} />
        <small>{copy.tagSelection(value.length)}</small>
        <div>{matches.map(tag => <TagButton key={tag} tag={tag} value={value} onChange={onChange} location="menu" />)}
          {!matches.length && <p>{copy.noTags}</p>}</div>
      </div>
    </Popover>}
  </div>;
}

const sorts = ["smart", "updated", "downloads", "name"] as const;

export function CatalogFilters({ partner, search, setSearch, query, filter, grid, setGrid, tags, active }: {
  partner: boolean; search: string; setSearch(value: string): void; query: TeamCatalogQuery; filter(patch: Partial<TeamCatalogQuery>): void;
  grid: boolean; setGrid(grid: boolean): void; tags: string[]; active: boolean;
}) {
  const copy = useUiText().teamSkills.catalog;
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
        {sorts.filter(sort => !partner || sort !== "downloads").map(sort => <option key={sort} value={sort}>{copy[sort]}</option>)}
      </Select>
      <div className="team-views">
        <IconButton icon={LayoutGrid} label={copy.grid} aria-pressed={grid} onClick={() => setGrid(true)} />
        <IconButton icon={List} label={copy.list} aria-pressed={!grid} onClick={() => setGrid(false)} />
      </div>
    </div>
    <TagFilter key={String(active)} options={tags} value={query.tags} onChange={tags => filter({ tags })} />
  </div>;
}
