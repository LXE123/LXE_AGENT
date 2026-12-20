import { observeActivity } from "../../shared/motion";
import type { CSSProperties } from "react";
import { ChevronDown, ChevronRight, MoreVertical } from "lucide-react";
import type { SessionPayload } from "../../api/payloads";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { Badge } from "../../shared/ui/badge";
import { IconButton } from "../../shared/ui/button";
import { Tooltip } from "../../shared/ui/tooltip";
import { isContextMenuKey, type RowMenuTarget, type useRowMenuPointer } from "./row-menu";
import { sessionRowState, type SessionRowStatuses } from "./session-row-state";

export type SessionRowProps = {
  selectedSessionId: string;
  menuSessionId?: string;
  menuId: string;
  searching: boolean;
  status: SessionRowStatuses;
  onOpen: (session: SessionPayload) => void;
  onRenameSession?: (session: SessionPayload) => void;
  onMenu: (session: SessionPayload, target: RowMenuTarget) => void;
  closeMenu: () => void;
  openAtPointer: ReturnType<typeof useRowMenuPointer>["openAtPointer"];
};

export function SessionRow({
  session, guides = [], branch, selectedSessionId, menuSessionId, menuId, searching, status,
  onOpen, onRenameSession, onMenu, closeMenu, openAtPointer,
}: SessionRowProps & {
  session: SessionPayload;
  guides?: readonly boolean[];
  branch?: { id: string; expanded: boolean; onToggle: () => void };
}) {
  const t = useUiText();
  const selected = selectedSessionId === session.session_id;
  const sessionTitle = session.title || t.common.unnamedSession;
  const menuOpen = menuSessionId === session.session_id;
  const { runState, waitingState, dotState, failure } = sessionRowState(session.session_id, status);
  const waitingLabel = waitingState && t.skillTask.states[waitingState];
  const statusLabel = failure ? `${t.sessionStatus.syncError}: ${failure}`
    : dotState === waitingState && waitingLabel ? waitingLabel : t.sessionStatus[runState];
  const expanded = branch?.expanded;
  const branchLabel = expanded ? t.sessions.collapseBranches(sessionTitle) : t.sessions.expandBranches(sessionTitle);
  function openMenu(target: RowMenuTarget) {
    onMenu(session, target);
  }
  return (
    <div className={`session-index-item${selected ? " active" : ""}${menuOpen ? " menu-open" : ""}${branch ? " has-branches" : ""}`}
      data-session-id={session.session_id} data-waiting={waitingState}
      style={{ "--session-branch-depth": guides.length } as CSSProperties}
      onContextMenu={event => {
        event.preventDefault();
        const rowButton = event.currentTarget.querySelector<HTMLButtonElement>(".session-index-open")!;
        openAtPointer(event, rowButton, openMenu);
      }}
      onClick={event => { if (event.target === event.currentTarget) onOpen(session); }}>
      {guides.length > 0 && <span className="session-branch-guides" aria-hidden="true">
        {guides.map((continues, index) => <span key={index}
          className={`session-branch-guide${continues ? " through" : index === guides.length - 1 ? " elbow" : ""}`} />)}
      </span>}
      <button
        aria-current={selected ? "page" : undefined}
        aria-label={`${sessionTitle} · ${statusLabel}`}
        className="session-index-open"
        title={sessionTitle}
        type="button"
        aria-keyshortcuts="Shift+F10"
        onKeyDown={event => {
          if (!isContextMenuKey(event)) return;
          event.preventDefault();
          openMenu({ anchor: event.currentTarget, focusTarget: event.currentTarget });
        }}
        onClick={() => onOpen(session)}
      >
        <Tooltip content={statusLabel}>
          <span ref={dotState === "running" || dotState === "stopping" ? observeActivity : undefined}
            className="session-index-icon" data-session-state={dotState} role="img" aria-label={statusLabel} />
        </Tooltip>
        <span className="primary-cell" onDoubleClick={event => { if (session.blank) return; event.preventDefault(); onRenameSession?.(session); }}>{sessionTitle}{searching ? <small className="session-workspace-result" title={session.workspace.directory}>{session.workspace.directory}</small> : null}</span>
      </button>
      {branch && <Tooltip content={branchLabel}>
        <button type="button" className="session-branch-toggle" aria-expanded={expanded}
          aria-controls={branch.id} aria-label={branchLabel}
          onClick={branch.onToggle}>
          {expanded ? <ChevronDown size={ICON.xs} aria-hidden="true" /> : <ChevronRight size={ICON.xs} aria-hidden="true" />}
        </button>
      </Tooltip>}
      {/* The row's right end holds one thing: the waiting label, or ⋮. Right-click and Shift+F10 still open the menu. */}
      {waitingLabel ? <Badge className="session-index-waiting" size="sm" tone="accent" aria-hidden="true">{waitingLabel}</Badge> : <IconButton
        size="xs" icon={MoreVertical}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-controls={menuOpen ? menuId : undefined}
        popoverTarget={menuOpen ? menuId : undefined}
        label={t.sessions.actionsFor(sessionTitle)}
        className="session-index-actions"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (menuOpen) closeMenu();
          else openMenu({ anchor: event.currentTarget, focusTarget: event.currentTarget });
        }} />}
    </div>
  );
}
