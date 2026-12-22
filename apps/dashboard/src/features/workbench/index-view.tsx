import type { DesktopCloudState, TeamDestination } from "@lxe/desktop-protocol";
import { loadRuns } from "./skill-task-run";
import { WorkbenchHome, type HomeWorkspace } from "./home";
import { SkillTypeCatalogContext } from "../../shared/skill-type-catalog";
import { ViewNav } from "../../shared/ui/tabs";
import { SegmentedControl } from "../../shared/ui/choice";
import { Input, Select } from "../../shared/ui/field";
import { ArrowUpRight, ChevronRight, FolderTree, Grid2X2, List, CalendarDays } from "lucide-react";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
import { Notice } from "../../shared/ui/notice";
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ICON } from "../../shared/icon-size";
import { useSkillsQuery } from "../../api/queries";
import { WORKBENCH_INDEX_VIEWS, workbenchTaskView, workbenchTools, type WorkbenchIndexView, type WorkbenchView, type WorkbenchToolView } from "../../shared/navigation";
import { useUiText } from "../../shared/i18n";
import { skillTaskIcon } from "./skill-task-icons";
import {
  ALL_TASK_TYPES, filterDirectoryTasks, groupDirectoryTasks, quickTasks, readTaskTypeFilter, resolveTaskTypeFilter, storeTaskTypeFilter,
  type DirectoryTask,
} from "./task-directory";

export type WorkbenchLayout = "list" | "grid";
const LAYOUT_STORAGE_KEY = "lxe.workbench.layout.v1";

/** Start with cards and honor an explicit list preference on this device. */
export function readWorkbenchLayout(storage?: Pick<Storage, "getItem">): WorkbenchLayout {
  try { return storage?.getItem(LAYOUT_STORAGE_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; }
}

function storeWorkbenchLayout(layout: WorkbenchLayout) {
  try { window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout); } catch { /* the in-memory choice still applies */ }
}

interface WorkbenchTool {
  view: WorkbenchView;
  icon: ReactNode;
  name: string;
  summary: string;
  /** Live one-liner so the index answers the common question without a click. */
  status: string;
}

export function WorkbenchIndex({
  view,
  cloud,
  workspace,
  query,
  setQuery,
  scrollPositions,
  ready,
  assetStatus,
  onOpen,
  onOpenTeamSkills,
}: {
  view: WorkbenchIndexView;
  cloud: DesktopCloudState;
  workspace: HomeWorkspace;
  query: string;
  setQuery: (query: string) => void;
  scrollPositions: RefObject<Record<WorkbenchIndexView, number>>;
  ready: boolean;
  assetStatus: string;
  onOpen: (view: WorkbenchView) => void;
  onOpenTeamSkills: (destination?: TeamDestination) => void;
}) {
  const t = useUiText();
  const typeCatalog = useContext(SkillTypeCatalogContext);
  const copy = t.workbenchIndex;
  const tools: Record<WorkbenchToolView, Omit<WorkbenchTool, "view">> = {
    "amazon-v2-settings": { icon: <CalendarDays size={ICON.lg} />, name: t.amazonV2Settings.title, summary: t.amazonV2Settings.subtitle, status: "" },
    "input-assets": {
      icon: <FolderTree size={ICON.lg} />,
      name: copy.tools.inputAssets.name,
      summary: copy.tools.inputAssets.summary,
      status: assetStatus,
    },
  };
  // Skill tasks come from the installed skills' own task forms, grouped by the skill's `metadata.type`.
  const skills = useSkillsQuery(ready && view !== "tools");
  const skillItems = skills.data?.items ?? [];
  const groups = useMemo(() => view !== "tools" && ready && skills.data
    ? groupDirectoryTasks(skills.data.items, t, typeCatalog) : [], [view, ready, skills.data, t, typeCatalog]);
  const taskCount = groups.reduce((count, group) => count + group.tasks.length, 0);
  const [selectedType, setSelectedType] = useState(() => readTaskTypeFilter(window.localStorage));
  const index = useRef<HTMLElement>(null);
  const loaded = view === "tools" || !skills.isPending;
  useLayoutEffect(() => {
    const panel = index.current?.closest<HTMLElement>(".content-panel");
    if (!panel || !loaded) return;
    const positions = scrollPositions.current;
    panel.scrollTop = positions[view];
    return () => {
      positions[view] = panel.scrollTop;
      panel.scrollTop = 0;
    };
  }, [view, loaded, scrollPositions]);
  const taskType = resolveTaskTypeFilter(selectedType, groups);
  const visibleGroups = filterDirectoryTasks(groups, taskType, query);
  const selectType = (type: string) => { setSelectedType(type); storeTaskTypeFilter(window.localStorage, type); };
  const clearFilters = () => { selectType(ALL_TASK_TYPES); setQuery(""); };
  const typeOptions = [
    { value: ALL_TASK_TYPES, label: `${copy.allTypes} ${taskCount}` },
    ...groups.map(group => ({ value: group.type, label: `${group.label} ${group.tasks.length}` })),
  ];
  const groupIds = useId();
  const taskCard = ({ skill, task }: DirectoryTask): WorkbenchTool => {
    const Icon = skillTaskIcon(task.icon);
    return { view: workbenchTaskView(skill, task.id, view === "home" ? "home" : "tasks"), icon: <Icon size={ICON.lg} />, name: task.title, summary: task.summary, status: "" };
  };
  const shortcuts = useMemo(() => view === "home"
    ? quickTasks(groups, (skill, task) => loadRuns(skill, task)[0]?.created_at ?? 0) : [], [view, groups]);
  const broken = skillItems.filter(skill => skill.tasks_error);
  const toolCards: WorkbenchTool[] = workbenchTools(view).map(id => ({ view: id, ...tools[id] }));
  // Headings only help while all types show side by side; one type or one group needs none.
  const headed = groups.length > 1 && taskType === ALL_TASK_TYPES;
  const [layout, setLayout] = useState<WorkbenchLayout>(() => readWorkbenchLayout(window.localStorage));
  const layouts = [
    { value: "grid", label: copy.layouts.grid, icon: Grid2X2 },
    { value: "list", label: copy.layouts.list, icon: List },
  ] as const;

  return (
    <section className="workbench-index" ref={index}>
      <header className="workbench-index-header">
        <h1>{copy.eyebrow}</h1>
        <div className="workbench-index-bar">
          <ViewNav variant="inline" label={copy.eyebrow} value={view} onSelect={onOpen}
            items={WORKBENCH_INDEX_VIEWS.map(id => ({ id, label: copy.views[id] }))} />
          {view !== "home" && <SegmentedControl iconOnly label={copy.layouts.label} value={layout} options={layouts}
            onChange={next => { setLayout(next); storeWorkbenchLayout(next); }} />}
        </div>
      </header>
      {view === "home" ? <WorkbenchHome cloud={cloud} workspace={workspace} skills={ready ? skills.data?.items : undefined}
        shortcuts={shortcuts} groups={groups} ready={ready && !skills.isPending}
        error={skills.error} onOpen={onOpen} onOpenTeamSkills={onOpenTeamSkills} /> : <div className="workbench-directory">
        {view === "tasks" && skills.error ? <Notice tone="danger" className="workbench-task-notice">{skills.error instanceof Error ? skills.error.message : String(skills.error)}</Notice> : null}
        {view === "tasks" && broken.length ? <Notice tone="warning" className="workbench-task-notice">
          {copy.brokenTasks}
          <ul className="workbench-task-problems">{broken.map(skill => <li key={skill.name}><code>{skill.name}</code> {skill.tasks_error}</li>)}</ul>
        </Notice> : null}
        {view === "tasks" && !taskCount && !toolCards.length ? skills.data ? <Notice tone="neutral" className="workbench-task-notice" action={
          <Button className="workbench-action" size="lg" trailingIcon={ArrowUpRight} onClick={() => onOpenTeamSkills()}>{copy.openTeamSkills}</Button>
        }>{copy.tasksEmpty}</Notice> : !skills.error ? <p className="workbench-index-subtitle">{copy.tasksLoading}</p> : null : null}
        {taskCount > 0 ? <div className="workbench-task-filters">
          {groups.length ? typeOptions.length <= 5
            ? <SegmentedControl size="sm" label={copy.typeFilter} value={taskType} options={typeOptions} onChange={selectType} />
            : <Select size="sm" aria-label={copy.typeFilter} value={taskType} onChange={event => selectType(event.target.value)}>
              {typeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select> : null}
          <Input size="sm" type="search" className="workbench-task-search" aria-label={copy.searchTasks} placeholder={copy.searchTasks}
            value={query} onChange={event => setQuery(event.target.value)} />
        </div> : null}
        {taskCount > 0 && !visibleGroups.length ? <Notice tone="neutral" className="workbench-task-notice" action={
          <Button size="sm" onClick={clearFilters}>{copy.clearFilters}</Button>
        }>{copy.noMatches}</Notice> : null}
        {headed ? visibleGroups.map(group => <section className="workbench-task-group" key={group.type} aria-labelledby={`${groupIds}-${group.type}`}>
          <h2 id={`${groupIds}-${group.type}`}>{group.label}<span className="workbench-task-group-count">{group.tasks.length}</span></h2>
          <ToolGrid layout={layout} tools={group.tasks.map(taskCard)} onOpen={onOpen} />
        </section>) : null}
        {!headed || toolCards.length ? <ToolGrid layout={layout} onOpen={onOpen} tools={[
          ...(headed ? [] : visibleGroups.flatMap(group => group.tasks.map(taskCard))), ...toolCards,
        ]} /> : null}
      </div>}
    </section>
  );
}

function ToolGrid({ layout, tools, onOpen }: { layout: WorkbenchLayout; tools: WorkbenchTool[]; onOpen: (view: WorkbenchView) => void }) {
  return (
    <div className="workbench-tool-grid" data-layout={layout}>
      {tools.map(tool => (
        <button className="workbench-tool-card" key={tool.view} onClick={() => onOpen(tool.view)} type="button">
          <span className="workbench-tool-icon" aria-hidden="true">{tool.icon}</span>
          <span className="workbench-tool-body">
            <span className="workbench-tool-name">{tool.name}</span>
            <span className="workbench-tool-summary">{tool.summary}</span>
          </span>
          {tool.status ? <Badge className="workbench-tool-badge">{tool.status}</Badge> : null}
          <ChevronRight aria-hidden className="workbench-tool-chevron" size={ICON.md} />
        </button>
      ))}
    </div>
  );
}
