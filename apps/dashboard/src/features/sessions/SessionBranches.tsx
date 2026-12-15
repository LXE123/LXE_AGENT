import { Fragment, useEffect, useMemo, useState } from "react";
import type { SessionPayload } from "../../api/payloads";
import { groupSidebarSessions } from "./model";
import { sessionBranchPath, sessionTree, type SessionBranch } from "./session-tree";
import { SessionRow, type SessionRowProps } from "./SessionRow";

export function useSessionBranches(sessions: SessionPayload[], searching: boolean, selectedSessionId: string) {
  const { pinned, recent } = useMemo(() => groupSidebarSessions(sessions, searching), [sessions, searching]);
  const trees = useMemo(() => ({
    pinned: sessionTree(pinned, sessions),
    recent: sessionTree(recent, sessions),
  }), [pinned, recent, sessions]);
  const [collapsedBranches, setCollapsedBranches] = useState<ReadonlySet<string>>(() => new Set());
  const selectedPath = JSON.stringify(sessionBranchPath([...trees.pinned, ...trees.recent], selectedSessionId).slice(0, -1));
  useEffect(() => {
    const ancestors = JSON.parse(selectedPath) as string[];
    setCollapsedBranches(previous => {
      if (!ancestors.some(id => previous.has(id))) return previous;
      const next = new Set(previous);
      for (const id of ancestors) next.delete(id);
      return next;
    });
  }, [selectedSessionId, selectedPath]);

  function toggleBranch(id: string) {
    setCollapsedBranches(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return { trees, recentSessions: recent, collapsedBranches, toggleBranch };
}

export function SessionBranches({ branches, rowProps, collapsed, onToggle }: {
  branches: readonly SessionBranch[];
  rowProps: SessionRowProps;
  collapsed: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  function renderBranch({ session, children }: SessionBranch, guides: readonly boolean[]) {
    const id = session.session_id;
    const branch = children.length ? {
      id: `session-branches-${id}`, expanded: !collapsed.has(id), onToggle: () => onToggle(id),
    } : undefined;
    return <Fragment key={id}>
      <SessionRow {...rowProps} session={session} guides={guides} branch={branch} />
      {branch && <div className="session-branch-children" id={branch.id} hidden={!branch.expanded}>
        {children.map((child, index) => renderBranch(child, [...guides, index < children.length - 1]))}
      </div>}
    </Fragment>;
  }
  return branches.map(branch => renderBranch(branch, []));
}
