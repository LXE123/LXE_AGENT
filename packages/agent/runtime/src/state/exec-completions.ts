import type { Database } from "bun:sqlite";

/** Display metadata only. In particular, never append the process snapshot or its output. */
export type ExecCompletion = {
  turn_id: string;
  tool_call_id: string;
  exec_id: string;
  status: "completed" | "failed" | "killed";
  exit_code: number | null;
  duration_ms: number;
  ts: number;
};

export function transcriptExecCompletion(event: Record<string, unknown>): ExecCompletion | undefined {
  if (event.kind !== "exec_finished") return;
  const { turn_id, tool_call_id, exec_id, status, exit_code, duration_ms, ts } = event;
  if (typeof turn_id !== "string" || !turn_id || typeof tool_call_id !== "string" || !tool_call_id
    || typeof exec_id !== "string" || !exec_id
    || (status !== "completed" && status !== "failed" && status !== "killed")
    || (exit_code !== null && (typeof exit_code !== "number" || !Number.isSafeInteger(exit_code)))
    || typeof duration_ms !== "number" || !Number.isSafeInteger(duration_ms) || duration_ms < 0
    || typeof ts !== "number" || !Number.isFinite(ts) || ts < 0) return;
  return { turn_id, tool_call_id, exec_id, status, exit_code, duration_ms, ts };
}

export function indexExecCompletion(db: Database, sessionId: string, completion: ExecCompletion): void {
  db.query(`INSERT OR IGNORE INTO transcript_exec_completions
    (session_id, turn_id, tool_call_id, exec_id, status, exit_code, duration_ms, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(sessionId, completion.turn_id, completion.tool_call_id, completion.exec_id, completion.status,
      completion.exit_code, completion.duration_ms, completion.ts);
}
