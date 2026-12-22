import { useMemo } from "react";
import { flattenSessionPages, useSessionsInfiniteQuery } from "../../api/queries";
import { formatDate } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { Card } from "../../shared/ui/surface";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
import { EmptyState, InlineError, LoadingState } from "../../shared/ui/feedback";
import type { HomeWorkspace } from "./home";
import { recentWork } from "./home-model";
import { errorText, loadRuns } from "./skill-task-run";
import type { DirectoryTaskGroup } from "./task-directory";

export function HomeRecent({ workspace, groups }: { workspace: HomeWorkspace; groups: DirectoryTaskGroup[] }) {
  const t = useUiText();
  const copy = t.workbenchIndex.home;
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  // Share the unfiltered list even while the sidebar is searching. Only live
  // sessions can appear here. Local run records merely add task labels.
  const list = useSessionsInfiniteQuery("", workspace.sidebar.enabled);
  const rows = recentWork(flattenSessionPages(list.data?.pages).items, workspace.sidebar);
  const tasks = useMemo(() => {
    const index = new Map<string, { title: string; time: number }>();
    for (const { tasks } of groups) for (const { skill, task } of tasks) {
      for (const run of loadRuns(skill, task.id)) {
        if ((index.get(run.session_id)?.time ?? -1) < run.created_at)
          index.set(run.session_id, { title: task.title, time: run.created_at });
      }
    }
    return index;
  }, [groups]);
  if (!workspace.sidebar.enabled) return null;
  return <section className="home-recent" aria-labelledby="home-recent-title">
    <div className="home-section-header">
      <h2 id="home-recent-title">{copy.recent}</h2>
      <Button size="sm" variant="ghost" onClick={workspace.actions.openSearch}>{copy.history}</Button>
    </div>
    {list.isPending ? <LoadingState layout="inline" /> : list.error ? <InlineError>{errorText(list.error)}</InlineError> :
      !rows.length ? <EmptyState layout="inline">{copy.noHistory}</EmptyState> :
      <Card variant="surface" padding="none">{rows.slice(0, 3).map(({ session, state }) => {
        const task = tasks.get(session.session_id);
        const date = new Date(session.last_active_at * 1000);
        const day = date.toDateString() === now.toDateString() ? copy.today :
          date.toDateString() === yesterday.toDateString() ? copy.yesterday : "";
        const time = day ? day + " " + date.toTimeString().slice(0, 5) : formatDate(session.last_active_at);
        const waiting = state.waitingState;
        const running = state.runState === "running" || state.runState === "queued" || state.runState === "stopping";
        return <div className="home-resume-item" key={session.session_id}>
          <Button variant="plain" className="home-resume"
            onClick={() => workspace.actions.openSession(session)}>
            <span className="home-resume-row">
              <span className="home-truncate">{task?.title ?? (session.title || t.common.unnamedSession)}</span>
              {waiting ? <Badge tone="accent" size="sm">{t.skillTask.states[waiting]}</Badge> :
                running ? <Badge size="sm">{t.sessionStatus[state.runState]}</Badge> : null}
              <span className="home-resume-time">{time}</span>
            </span>
          </Button>
        </div>;
      })}</Card>}
  </section>;
}
