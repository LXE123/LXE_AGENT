import type { DashboardRpcCall } from "@lxe/desktop-protocol";
import type { UiText } from "../shared/i18n";
import { callDashboard } from "./client";

// Protocol requests only. Selection, drafts and cache coordination belong to the session workflow.
export const sessionActions = {
  create: (workspace_id: string) => callDashboard({ operation: "sessions.create", input: { workspace_id } }),
  registerWorkspace: (directory: string) => callDashboard({ operation: "workspaces.register", input: { directory } }),
  renameWorkspace: (workspace_id: string, display_name: string) => callDashboard({ operation: "workspaces.rename", input: { workspace_id, display_name } }),
  deleteWorkspace: (workspace_id: string) => callDashboard({ operation: "workspaces.delete", input: { workspace_id } }),
  setPermission: (session_id: string, permission_mode: DashboardRpcCall<"sessions.permission.set">["input"]["permission_mode"]) =>
    callDashboard({ operation: "sessions.permission.set", input: { session_id, permission_mode } }),
  send: async (input: DashboardRpcCall<"sessions.send">["input"], models: UiText["models"]) => {
    const result = await callDashboard({ operation: "sessions.send", input });
    if (result.state === "blocked") {
      const messages = { missing_api_key: models.missingPersonalKey };
      throw new Error(messages[result.code]);
    }
    return result;
  },
  turnState: (session_id: string, turn_id: string) => callDashboard({ operation: "sessions.turn.lookup", input: { session_id, turn_id } }),
  questions: () => callDashboard({ operation: "sessions.questions", input: {} }),
  approvals: () => callDashboard({ operation: "sessions.approvals", input: {} }),
  stop: (session_id: string, turn_id?: string) => callDashboard({ operation: "sessions.stop", input: { session_id, ...(turn_id ? { turn_id } : {}) } }),
  detail: (input: DashboardRpcCall<"sessions.detail">["input"]) => callDashboard({ operation: "sessions.detail", input }),
  fork: (session_id: string, turn_id?: string) => callDashboard({ operation: "sessions.fork", input: { session_id, ...(turn_id ? { turn_id } : {}) } }),
  rename: (session_id: string, title: string) => callDashboard({ operation: "sessions.rename", input: { session_id, title } }),
  pin: (session_id: string, pinned: boolean) => callDashboard({ operation: "sessions.pin", input: { session_id, pinned } }),
  delete: (session_id: string) => callDashboard({ operation: "sessions.delete", input: { session_id } }),
  openFile: (session_id: string, artifactId: string) => callDashboard({ operation: "sessions.file.open", input: { session_id, artifact_id: artifactId } }),
  revealFile: (session_id: string, artifactId: string) => callDashboard({ operation: "sessions.file.reveal", input: { session_id, artifact_id: artifactId } }),
  openAttachment: (session_id: string, attachmentId: string) => callDashboard({ operation: "sessions.attachment.open", input: { session_id, attachment_id: attachmentId } }),
} as const;
