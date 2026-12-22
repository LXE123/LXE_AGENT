import { ChevronDown, ChevronUp, MessageSquare, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { flattenSessionPages, useSessionsInfiniteQuery } from "../../api/queries";
import { formatDate } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { Badge } from "../../shared/ui/badge";
import { Button, IconButton } from "../../shared/ui/button";
import { EmptyState, InlineError, LoadingState } from "../../shared/ui/feedback";
import type { HomeWorkspace } from "./home";
import { recentWork } from "./home-model";
import { errorText, loadRuns } from "./skill-task-run";
import { skillTaskIcon } from "./skill-task-icons";
import type { DirectoryTaskGroup } from "./task-directory";

export function HomeRecent({ workspace, groups }: { workspace: HomeWorkspace; groups: DirectoryTaskGroup[] }) {
  const t = useUiText();
  const copy = t.workbenchIndex.home;
  const [expanded, expand] = useState(false);
  // Share the unfiltered list even while the sidebar is searching. Only live
  // sessions can appear here. Local run records merely add task labels.
  const list = useSessionsInfiniteQuery("", workspace.sidebar.enabled);
  const rows = recentWork(flattenSessionPages(list.data?.pages).items, workspace.sidebar);
  const tasks = useMemo(() => {
    const index = new Map<string, { title: string; icon?: string; time: number }>();
    for (const { tasks } of groups) for (const { skill, task } of tasks) {
      for (const run of loadRuns(skill, task.id)) {
        if ((index.get(run.session_id)?.time ?? -1) < run.created_at)
          index.set(run.session_id, { title: task.title, icon: task.icon, time: run.created_at });
      }
    }
    return index;
  }, [groups]);
  if (!workspace.sidebar.enabled) return null;
  return <section className="home-recent" aria-labelledby="home-recent-title">
    <div className="home-section-header">
      <h2 id="home-recent-title">{copy.recent}</h2>
      {rows.length > 3 && <Button size="sm" variant="ghost" aria-expanded={expanded}
        trailingIcon={expanded ? ChevronUp : ChevronDown} onClick={() => expand(!expanded)}>{expanded ? copy.less : copy.more}</Button>}
      <IconButton icon={Search} size="xs" label={copy.searchHistory} onClick={workspace.actions.openSearch} />
    </div>
    {list.isPending ? <LoadingState layout="inline" /> : list.error ? <InlineError>{errorText(list.error)}</InlineError> :
      !rows.length ? <EmptyState layout="inline">{copy.noHistory}</EmptyState> :
      rows.slice(0, expanded ? 12 : 3).map(({ session, state }) => {
        const task = tasks.get(session.session_id);
        const Icon = task ? skillTaskIcon(task.icon) : MessageSquare;
        const waiting = state.waitingState;
        const running = state.runState === "running" || state.runState === "queued" || state.runState === "stopping";
        return <Button key={session.session_id} variant="plain" className="home-resume"
          onClick={() => workspace.actions.openSession(session)}>
          <span className="home-resume-row">
            <Icon size={ICON.md} aria-hidden />
            <span className="home-truncate">{task?.title ?? (session.title || t.common.unnamedSession)}</span>
            {waiting ? <Badge tone="accent" size="sm">{t.skillTask.states[waiting]}</Badge> :
              running ? <Badge size="sm">{t.sessionStatus[state.runState]}</Badge> : null}
            <span className="home-resume-time">{formatDate(session.last_active_at)}</span>
          </span>
        </Button>;
      })}
  </section>;
}
