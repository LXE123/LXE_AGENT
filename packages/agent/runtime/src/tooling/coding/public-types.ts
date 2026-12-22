import type { ExecutionPaths } from "../../permissions/execution-paths";
import type { PermissionApprovalService } from "../../permissions/approvals";
import type { JsonObject } from "@lxe/protocol";
import type { ExecShellAdapter } from "../exec-shell";

export type ProcessStatus = "running" | "completed" | "failed" | "killed";

export interface CodingToolOptions {
  executionPaths?: ExecutionPaths;
  approvals?: PermissionApprovalService;
  repositorySkillsRoot?: string;
  userSkillsRoot?: string;
  homeDirectory?: string;
  /** Bytes of process output kept in memory and shown to the model at once. */
  maxOutputBytes?: number;
  /** Called once when an exec that already yielded reaches a terminal state. */
  onExecComplete?: (snapshot: JsonObject) => Promise<void> | void;
  /** Bounded live previews, including foreground executions and their final state. */
  onExecUpdate?: (snapshot: JsonObject) => Promise<void> | void;
  /** Opt in to standalone grep, find and ls tools. Normal sessions search with exec. */
  includeSearchTools?: boolean;
  ripgrepPath?: string | null;
  fdPath?: string | null;
  execShell?: ExecShellAdapter;
  /** Host-only credentials for one command. Mask literal values in both output streams. */
  execCredentials?: (signal: AbortSignal) => Promise<Record<string, string>>;
  execEnv?: (context: { skillNames: readonly string[]; platform: string | undefined; sessionId: string }) => Record<string, string>;
}
