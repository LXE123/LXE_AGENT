import { SegmentedControl } from "../../shared/ui/choice";
import { ArrowUpRight, ChevronRight, FolderTree, Grid2X2, List, Tag, SlidersHorizontal, CalendarDays } from "lucide-react";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
import { Notice } from "../../shared/ui/notice";
import { useState, type ReactNode } from "react";
import { ICON } from "../../shared/icon-size";
import { useSkillsQuery } from "../../api/queries";
import { workbenchTaskView, workbenchTools, type WorkbenchIndexView, type WorkbenchView, type WorkbenchToolView } from "../../shared/navigation";
import { useUiText } from "../../shared/i18n";
import { skillTaskIcon } from "./skill-task-icons";

export type WorkbenchLayout = "list" | "grid";
const LAYOUT_STORAGE_KEY = "lxe.workbench.layout.v1";

/** The directory remembers card or list view per device; unreadable storage falls back to list. */
export function readWorkbenchLayout(storage?: Pick<Storage, "getItem">): WorkbenchLayout {
  try { return storage?.getItem(LAYOUT_STORAGE_KEY) === "grid" ? "grid" : "list"; } catch { return "list"; }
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
  ready,
  assetStatus,
  onOpen,
  onOpenTeamSkills,
  syntheticPerformerStatus,
}: {
  view: WorkbenchIndexView;
  ready: boolean;
  assetStatus: string;
  onOpen: (view: WorkbenchView) => void;
  onOpenTeamSkills: () => void;
  syntheticPerformerStatus: string;
}) {
  const t = useUiText();
  const copy = t.workbenchIndex;
  const tools: Record<WorkbenchToolView, Omit<WorkbenchTool, "view">> = {
    "vietnam-settings": { icon: <SlidersHorizontal size={ICON.lg} />, name: t.vietnamSettings.title, summary: t.vietnamSettings.subtitle, status: "" },
    "amazon-v2-settings": { icon: <CalendarDays size={ICON.lg} />, name: t.amazonV2Settings.title, summary: t.amazonV2Settings.subtitle, status: "" },
    "synthetic-performer": {
      icon: <Tag size={ICON.lg} />,
      name: copy.tools.syntheticPerformer.name,
      summary: copy.tools.syntheticPerformer.summary,
      status: syntheticPerformerStatus,
    },
    "input-assets": {
      icon: <FolderTree size={ICON.lg} />,
      name: copy.tools.inputAssets.name,
      summary: copy.tools.inputAssets.summary,
      status: assetStatus,
    },
  };
  const views: WorkbenchIndexView[] = ["tasks", "tools"];
  // Skill tasks come from the installed skills' own task forms, in skill order.
  const skills = useSkillsQuery(ready && view === "tasks");
  const skillItems = skills.data?.items ?? [];
  const taskCards: WorkbenchTool[] = skillItems.flatMap(skill => (skill.tasks ?? []).map(task => {
    const Icon = skillTaskIcon(task.icon);
    return { view: workbenchTaskView(skill.name, task.id), icon: <Icon size={ICON.lg} />, name: task.title, summary: task.summary, status: "" };
  }));
  const broken = skillItems.filter(skill => skill.tasks_error);
  const shown: WorkbenchTool[] = [
    ...(view === "tasks" ? taskCards : []),
    ...workbenchTools(view).map(id => ({ view: id, ...tools[id] })),
  ];
  const [layout, setLayout] = useState<WorkbenchLayout>(() => readWorkbenchLayout(window.localStorage));
  const layouts = [
    { value: "grid", label: copy.layouts.grid, icon: Grid2X2 },
    { value: "list", label: copy.layouts.list, icon: List },
  ] as const;

  return (
    <section className="workbench-index">
      <header className="workbench-index-header">
        <h1>{copy.eyebrow}</h1>
        <div className="workbench-index-bar">
        <nav aria-label={copy.eyebrow} className="workspace-subnav workbench-subnav">
          {views.map(item => (
            <button
              aria-current={item === view ? "page" : undefined}
              className={item === view ? "workspace-subnav-item active" : "workspace-subnav-item"}
              key={item}
              onClick={() => onOpen(item)}
              type="button"
            >
              {copy.views[item]}
            </button>
          ))}
        </nav>
        <SegmentedControl iconOnly label={copy.layouts.label} value={layout} options={layouts}
          onChange={next => { setLayout(next); storeWorkbenchLayout(next); }} />
        </div>
      </header>
      <div className="workbench-directory">
        <p className="workbench-index-subtitle">{copy.summaries[view]}</p>
        {view === "tasks" && skills.error ? <Notice tone="danger" className="workbench-task-notice">{skills.error instanceof Error ? skills.error.message : String(skills.error)}</Notice> : null}
        {view === "tasks" && broken.length ? <Notice tone="warning" className="workbench-task-notice">
          {copy.brokenTasks}
          <ul className="workbench-task-problems">{broken.map(skill => <li key={skill.name}><code>{skill.name}</code> {skill.tasks_error}</li>)}</ul>
        </Notice> : null}
        {view === "tasks" && !shown.length ? skills.data ? <Notice tone="neutral" className="workbench-task-notice" action={
          <Button className="workbench-action" size="lg" trailingIcon={ArrowUpRight} onClick={onOpenTeamSkills}>{copy.openTeamSkills}</Button>
        }>{copy.tasksEmpty}</Notice> : !skills.error ? <p className="workbench-index-subtitle">{copy.tasksLoading}</p> : null : null}
        <div className="workbench-tool-grid" data-layout={layout}>
          {shown.map(tool => (
              <button
                className="workbench-tool-card"
                key={tool.view}
                onClick={() => onOpen(tool.view)}
                type="button"
              >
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
      </div>
    </section>
  );
}
