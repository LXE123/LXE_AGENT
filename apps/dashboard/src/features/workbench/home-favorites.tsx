import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, FilePenLine, Pencil, Plus, Sparkles, X, type LucideIcon } from "lucide-react";
import type { SkillPayload } from "@lxe/desktop-protocol";
import { isInvocableSkillName } from "@lxe/protocol/skill-references";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { workbenchTaskView, type WorkbenchView } from "../../shared/navigation";
import { Button, IconButton } from "../../shared/ui/button";
import { Checkbox, SegmentedControl } from "../../shared/ui/choice";
import { Card, CardLink } from "../../shared/ui/surface";
import { Dialog } from "../../shared/ui/dialog";
import { Field, Input, Textarea } from "../../shared/ui/field";
import { EmptyState, InlineError, LoadingState } from "../../shared/ui/feedback";
import type { DraftInsertion } from "../sessions/composer-draft";
import { favoriteId, readFavorites, skillLabel, taskFavorite, type Favorite } from "./home-model";
import { errorText } from "./skill-task-run";
import { skillTaskIcon } from "./skill-task-icons";
import type { DirectoryTask, DirectoryTaskGroup } from "./task-directory";

interface Props {
  storageKey: string;
  groups: DirectoryTaskGroup[];
  shortcuts: DirectoryTask[];
  skills: SkillPayload[];
  onOpen(view: WorkbenchView): void;
  insert(draft: DraftInsertion): void;
  ready: boolean;
  error: unknown;
}

type Entry = { favorite: Favorite; title: string; Icon: LucideIcon };
type Catalog = Map<string, Entry>;

function makeCatalog(groups: DirectoryTaskGroup[], skills: SkillPayload[]) {
  const catalog: Catalog = new Map();
  function add(favorite: Favorite, title: string, Icon: LucideIcon) {
    catalog.set(favoriteId(favorite), { favorite, title, Icon });
  }
  for (const group of groups) for (const item of group.tasks)
    add(taskFavorite(item), item.task.title, skillTaskIcon(item.task.icon));
  for (const skill of skills) {
    if (isInvocableSkillName(skill.name)) add({ kind: "skill", skill: skill.name }, skillLabel(skill), Sparkles);
  }
  return catalog;
}

function resolve(favorite: Favorite, catalog: Catalog): Entry | undefined {
  return favorite.kind === "template" ? { favorite, title: favorite.title, Icon: FilePenLine } : catalog.get(favoriteId(favorite));
}

export function HomeFavorites({ storageKey, groups, skills, shortcuts, ready, error, onOpen, insert }: Props) {
  const t = useUiText();
  const copy = t.workbenchIndex.home;
  const [saved, setSaved] = useState(() => {
    try { return { pins: readFavorites(window.localStorage, storageKey), error: "" }; }
    catch (cause) { return { pins: null, error: errorText(cause) }; }
  });
  const [editor, edit] = useState<"add" | "edit">();
  const catalog = useMemo(() => makeCatalog(groups, skills), [groups, skills]);
  const pins = useMemo(() => saved.pins ?? shortcuts.map(taskFavorite), [saved.pins, shortcuts]);
  const entries = pins.flatMap(f => resolve(f, catalog) ?? []);
  const launch = (f: Favorite) => {
    if (f.kind === "task") onOpen(workbenchTaskView(f.skill, f.task, "home"));
    else insert(f.kind === "template" ? { text: f.text } : { skill: f.skill });
  };
  return <section aria-labelledby="quick-tasks-title">
    <div className="home-section-header">
      <h2 id="quick-tasks-title">{copy.tasks}</h2>
      <Button size="sm" variant="ghost" className="home-add" icon={Plus} onClick={() => edit("add")} disabled={!ready}>{copy.add}</Button>
      <Button size="sm" variant="ghost" className="home-manage" onClick={() => edit("edit")} disabled={!ready || !pins.length}>{copy.edit}</Button>
      <Button size="sm" variant="ghost" onClick={() => onOpen("tasks")}>{copy.allTasks}</Button>
    </div>
    {saved.error && <InlineError>{copy.loadFailed} {saved.error}</InlineError>}
    {error ? <InlineError>{errorText(error)}</InlineError> : !ready ? <LoadingState layout="inline" /> :
      !entries.length ? <EmptyState layout="inline">{copy.empty}</EmptyState> :
      <div className="home-shortcuts">
        {entries.map(({ favorite, title, Icon }) =>
          <Card key={favoriteId(favorite)} padding="none" variant="surface">
            <CardLink className="home-favorite" onClick={() => launch(favorite)}>
              <span className="home-dock-item" title={title}>
                <span className="home-dock-icon"><Icon size={ICON.md} aria-hidden /></span>
                <span className="home-truncate">{title}</span>
              </span>
            </CardLink>
          </Card>)}
      </div>}
    {editor && <FavoriteEditor adding={editor === "add"} catalog={catalog} initial={pins} automatic={saved.pins === null} close={() => edit(undefined)}
      save={value => {
        if (value === null) window.localStorage.removeItem(storageKey);
        else window.localStorage.setItem(storageKey, JSON.stringify(value));
        setSaved({ pins: value, error: "" });
        edit(undefined);
      }} />}
  </section>;
}

function FavoriteEditor({ adding, catalog, initial, automatic, save, close }: {
  adding: boolean;
  catalog: Catalog; initial: Favorite[]; automatic: boolean; save(value: Favorite[] | null): void; close(): void;
}) {
  const copy = useUiText().workbenchIndex.home;
  const [order, setOrder] = useState(initial);
  const [tab, select] = useState<Favorite["kind"]>("task");
  const [query, search] = useState("");
  const [template, change] = useState({ id: "", title: "", text: "" });
  const [problem, setProblem] = useState("");
  const commit = (value: Favorite[] | null) => {
    try { save(value); } catch (cause) { setProblem(copy.saveFailed + " " + errorText(cause)); }
  };
  const move = (from: number, to: number) => {
    const next = [...order];
    next.splice(to, 0, ...next.splice(from, 1));
    setOrder(next);
  };
  const remove = (id: string) => setOrder(order.filter(f => favoriteId(f) !== id));
  const matches = [...catalog.values()].filter(({ favorite, title }) => favorite.kind === tab &&
    (title + " " + ("skill" in favorite ? favorite.skill : "")).toLowerCase().includes(query.trim().toLowerCase()));
  const editingTemplate = tab === "template" && !!(template.title || template.text || template.id);
  const incomplete = editingTemplate && !(template.title.trim() && template.text.trim());
  function withTemplate() {
    if (!editingTemplate) return order;
    const item: Favorite = { kind: "template", id: template.id || crypto.randomUUID(), title: template.title.trim(), text: template.text.trim() };
    return template.id ? order.map(f => favoriteId(f) === favoriteId(item) ? item : f) : [...order, item];
  }
  function switchTab(next: Favorite["kind"]) {
    if (editingTemplate) {
      setOrder(withTemplate());
      change({ id: "", title: "", text: "" });
    }
    search("");
    select(next);
  }
  return <Dialog title={adding ? copy.addTitle : copy.manage} onClose={close} size="md"
    footerStart={!adding && <Button variant="ghost" size="sm" onClick={() => commit(null)}>{copy.reset}</Button>}
    footer={<><Button onClick={close}>{copy.cancel}</Button>
      <Button variant="primary" disabled={incomplete}
        onClick={() => commit(automatic && !editingTemplate && order === initial ? null : withTemplate())}>{copy.save}</Button></>}>
    <div className="home-edit">
      {problem && <InlineError>{problem}</InlineError>}
      {!adding && automatic && order === initial && <span>{copy.auto}</span>}
      {!adding && <div className="home-edit-list">
        {!order.length && <EmptyState layout="inline">{copy.empty}</EmptyState>}
        {order.map((item, i) => {
          const id = favoriteId(item), title = resolve(item, catalog)?.title ?? copy.unavailable;
          return <div key={id} className="home-edit-row">
            <span className="home-truncate">{title}</span>
            {item.kind === "template" && <IconButton size="xs" label={copy.edit + " " + title} icon={Pencil}
              disabled={incomplete || item.id === template.id}
              onClick={() => { setOrder(withTemplate()); select("template"); change(item); }} />}
            <IconButton size="xs" icon={ArrowUp} label={copy.earlier + " " + title} disabled={!i} onClick={() => move(i, i - 1)} />
            <IconButton size="xs" icon={ArrowDown} label={copy.later + " " + title} disabled={i === order.length - 1} onClick={() => move(i, i + 1)} />
            <IconButton size="xs" icon={X} label={copy.remove + " " + title}
              onClick={() => { remove(id); if (item.kind === "template" && template.id === item.id) change({ id: "", title: "", text: "" }); }} />
          </div>;
        })}
      </div>}
      <SegmentedControl label={copy.addTitle} size="sm" value={tab} disabled={incomplete} onChange={switchTab}
        options={([{ value: "task", label: copy.task }, { value: "skill", label: copy.skill }, { value: "template", label: copy.template }] as const)} />
      {tab === "template" ? <>
        <Field label={copy.name}><Input value={template.title} maxLength={50} onChange={e => change({ ...template, title: e.target.value })} /></Field>
        <Field label={copy.steps} hint={copy.customHint}><Textarea rows={4} maxLength={4000} value={template.text}
          onChange={e => change({ ...template, text: e.target.value })} /></Field>
      </> : <>
        <Input data-autofocus={adding || undefined} type="search" size="sm" value={query} placeholder={copy.search} aria-label={copy.search} onChange={e => search(e.target.value)} />
        <div className="home-edit-list">
          {!matches.length && <EmptyState layout="inline">{copy.noResults}</EmptyState>}
          {matches.map(({ favorite, title }) => {
            const id = favoriteId(favorite);
            return <Checkbox key={id} checked={order.some(f => favoriteId(f) === id)}
              disabled={adding && initial.some(f => favoriteId(f) === id)}
              onChange={e => e.target.checked ? setOrder([...order, favorite]) : remove(id)}>{title}</Checkbox>;
          })}
        </div>
      </>}
    </div>
  </Dialog>;
}
