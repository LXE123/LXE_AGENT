import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { sessionActions } from "../../api/session-actions";
import { conversationDeleted, errorText, runOutcome, runState, settled, type SkillTaskRun, type SkillTaskRunState } from "./skill-task-run";

const POLL_MS = 4_000;
/** Request the run’s display groups around its turn cursor. */
const TURN_MESSAGES = 200;

type Outcome = { run: string } & ReturnType<typeof runOutcome>;

export type TaskRunError = string | { run: string; message: string };

export function useTaskRunProgress(
  runs: readonly SkillTaskRun[], activeId: string | null, ready: boolean, setError: (error: TaskRunError) => void,
) {
  const active = runs.find(run => run.id === activeId) ?? null;
  const activeIdRef = useRef(activeId);
  useLayoutEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  const [state, setState] = useState<SkillTaskRunState | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pastStates, setPastStates] = useState<Record<string, SkillTaskRunState>>({});
  // Runs whose conversation was deleted; what they delivered went with it.
  const [deleted, setDeleted] = useState<Record<string, true>>({});
  const markDeleted = useCallback((id: string) => setDeleted(previous => ({ ...previous, [id]: true })), []);

  const conversationGone = useCallback(async (run: SkillTaskRun) => {
    try { await sessionActions.detail({ session_id: run.session_id, message_limit: 1 }); return false; }
    catch (cause) { return conversationDeleted(cause); }
  }, []);

  const loadOutcome = useCallback(async (run: SkillTaskRun) => {
    try {
      const detail = await sessionActions.detail({ session_id: run.session_id, message_turn_id: run.turn_id, message_limit: TURN_MESSAGES });
      if (activeIdRef.current === run.id) setOutcome({ run: run.id, ...runOutcome(detail, run.turn_id) });
    } catch (cause) {
      if (conversationDeleted(cause)) markDeleted(run.id);
      else if (activeIdRef.current === run.id) setError({ run: run.id, message: errorText(cause) });
    }
  }, [markDeleted, setError]);

  useEffect(() => {
    setState(null); setOutcome(null);
    if (!active || !ready) return;
    let current = true, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const { state: phase } = await sessionActions.turnState(active.session_id, active.turn_id);
        let waiting = { question: false, approval: false };
        if (phase === "running") {
          const [questions, approvals] = await Promise.all([sessionActions.questions(), sessionActions.approvals()]);
          waiting = {
            question: questions.items.some(item => item.session_id === active.session_id),
            approval: approvals.items.some(item => item.session_id === active.session_id),
          };
        }
        if (!current) return;
        const next = runState(phase, waiting);
        setState(next);
        setPastStates(previous => previous[active.id] === next ? previous : { ...previous, [active.id]: next });
        if (settled(next)) {
          if (await conversationGone(active)) { if (current) markDeleted(active.id); return; }
          if (current && next !== "missing") await loadOutcome(active);
          return;
        }
      } catch (cause) { if (current) setError(errorText(cause)); }
      if (current) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { current = false; if (timer) clearTimeout(timer); };
  }, [active, ready, loadOutcome, conversationGone, markDeleted, setError]);

  // Elapsed time ticks only while the shown run is still going.
  const ticking = state !== null && !settled(state);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [ticking]);

  // Older runs in the history are looked up until they settle, so each row shows how it ended.
  const pastRef = useRef(pastStates); pastRef.current = pastStates;
  useEffect(() => {
    if (!ready || runs.length < 2) return;
    let current = true, timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const open = runs.filter(run => run.id !== activeId && !(pastRef.current[run.id] && settled(pastRef.current[run.id]!)));
      if (!open.length) return;
      const found = await Promise.all(open.map(async run => {
        try { return [run.id, runState((await sessionActions.turnState(run.session_id, run.turn_id)).state, { question: false, approval: false })] as const; }
        catch { return [run.id, "unknown" as const] as const; }
      }));
      if (!current) return;
      setPastStates(previous => ({ ...previous, ...Object.fromEntries(found) }));
      if (found.some(([, value]) => !settled(value))) timer = setTimeout(() => void check(), POLL_MS);
    };
    void check();
    return () => { current = false; if (timer) clearTimeout(timer); };
  }, [ready, runs, activeId]);

  return { active, state, outcome, pastStates, deleted, now, markDeleted, loadOutcome };
}
