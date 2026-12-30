import { validTeamSkillId, validTeamVersion, parseTeamInstallTicket, type TeamInstallTicket, type TeamInstallResult, type TeamUninstallTarget, type TeamUseTarget } from "./team-skills";
import { AUTOMATION_OPERATIONS, parseAutomationCall, type AutomationRpcSpec, type AutomationOperation } from "./automations";
import type { SkillTask } from "./skill-tasks";
import { parsePermissionMode, type PermissionMode, type PendingApproval, type ApprovalDecision } from "@lxe/protocol";
export type { PermissionMode, PendingApproval, ApprovalDecision } from "@lxe/protocol";
import type { ConversationItem, ConversationTurnMeta, DesktopInputAttachmentPayload, SessionArtifactPayload, DesktopStreamMutation, DisplayMetrics, ToolStep } from "@lxe/protocol";
import type { BackgroundTaskChangedPayload } from "./index";
import { parseUserQuestionSubmission, type PendingUserQuestion, type SubmitUserQuestionAnswer } from "@lxe/protocol/user-questions";
export type { PendingUserQuestion, UserQuestion, UserQuestionAnswer, SubmitUserQuestionAnswer } from "@lxe/protocol/user-questions";
import { validateSessionStatusRequest, type SessionStatusSnapshot } from "@lxe/protocol/session-status";
export type { ConversationItem, ConversationTurnMeta, DesktopInputAttachmentPayload, SessionArtifactPayload, TurnProcessPart } from "@lxe/protocol";

export type CapabilityPayload = {
  provider: string;
  model: string;
  context_window_tokens: number;
  max_tokens: number;
  max_output_tokens?: number;
  supports_vision: boolean;
  supports_thinking: boolean;
  supports_temperature: boolean;
};

export type ThinkingStatePayload = {
  enabled: boolean;
  level: string;
  editable: boolean;
};

export type ModelOptionPayload = {
  model: string;
  display_name?: string;
  thinking_request_style: string;
  thinking_levels: string[];
  thinking_level_labels: Record<string, string>;
  thinking_default: string;
  capabilities: CapabilityPayload;
};

export type ModelDisabledCode = "missing_api_key" | "unsupported_model" | "cloud_unavailable";

export type ModelPayload = {
  session_id?: string;
  selection_version?: number;
  provider: string;
  credential_source: "local" | "cloud";
  label: string;
  api_style: string;
  model: string;
  configured: boolean;
  selectable: boolean;
  /** Stable decision code. disabled_reason is diagnostic text only. */
  disabled_code?: ModelDisabledCode;
  disabled_reason: string;
  model_options: ModelOptionPayload[];
  thinking_request_style: string;
  thinking_levels: string[];
  thinking_level_labels: Record<string, string>;
  thinking_default: string;
  thinking_state: ThinkingStatePayload;
  capabilities: CapabilityPayload;
};

export type ModelMutationPayload = ModelPayload & {
  generation: number;
  effective_from: "next_turn";
};

export type WorkspacePayload = {
  directory: string;
  worktree: string;
};

export type SourceSummary = {
  platform: string;
  chat_type: string;
};

export type SessionPayload = {
  session_id: string;
  permission_mode: PermissionMode;
  blank?: boolean;
  title: string;
  title_version?: number;
  title_source?: string;
  pinned_at: number;
  source: Record<string, unknown>;
  source_summary: SourceSummary;
  workspace: WorkspacePayload;
  workspace_id: string | null;
  model: string;
  reasoning_effort: string;
  model_config: Record<string, unknown>;
  created_at: number;
  last_active_at: number;
  message_count: number;
  tool_call_count: number;
  input_tokens: number;
  output_tokens: number;
  api_call_count: number;
};

export type SessionMessage = {
  display_group_id: string;
  display_id?: string;
  client_message_id?: string;
  message_id?: string;
  source_reason?: string;
  /** Derived from a persisted compaction event, never inferred from message text. */
  context_marker?: { kind: "compaction"; compacted_count?: number };
  role: string;
  /** Epoch seconds from the immutable transcript event. */
  created_at?: number;
  content?: unknown;
  tool_call_id?: string;
  tool_name?: string;
  tool_calls?: unknown;
  turn?: SessionTurnDisplayPayload;
  artifacts?: SessionArtifactPayload[];
  image_views?: Array<NonNullable<ToolStep["image_view"]> & { turn_id: string; tool_call_id: string }>;
  attachments?: DesktopInputAttachmentPayload[];
  [key: string]: unknown;
};

export type SessionTurnDisplayPayload = {
  forkable?: boolean;
  turn_id: string;
  status: "completed" | "cancelled" | "error" | null;
  elapsed_ms: number | null;
};

export type DashboardContentTruncationPayload = {
  truncated: true;
  original_bytes: number;
  preview_bytes: number;
};

export type MessagesPagePayload = {
  /** Epoch milliseconds at which this page was read from the transcript. */
  fetched_at: number;
  total: number;
  raw_message_total: number;
  limit: number;
  oldest_cursor: string | null;
  newest_cursor: string | null;
  previous_cursor: string | null;
  has_previous: boolean;
  next_cursor?: string | null;
  has_next?: boolean;
  group_cursors?: string[];
};

export type SessionDetailPayload = {
  has_forkable_turn?: boolean;
  context_display?: import("@lxe/protocol").ContextDisplaySnapshot | null;
  context_reset_at?: number;
  latest_turn_usage?: import("@lxe/protocol").ContextDisplayUsage | null;
  session: SessionPayload;
  items: ConversationItem[];
  turns: ConversationTurnMeta[];
  messages_page: MessagesPagePayload;
};

export type DesktopConversationTurnState = NonNullable<ConversationTurnMeta["status"]>;

export type DesktopConversationStreamPayload = Pick<ConversationTurnMeta, "revision" | "persisted_revision"> & {
  seq: number;
  state: "delta" | "final" | "error";
  items: ConversationItem[];
  display_metrics: DisplayMetrics;
};

export type DesktopSteeringInput = {
  client_message_id: string;
  message_id: string;
  text: string;
  attachments?: DesktopInputAttachmentPayload[];
  created_at: number;
};

/** Persistence timestamps are informational; display handoff uses message identity. */
export type DesktopConversationTurnPayload = {
  steering?: DesktopSteeringInput[];
  turn_id: string;
  message_id: string;
  client_message_id?: string;
  text: string;
  attachments?: DesktopInputAttachmentPayload[];
  state: DesktopConversationTurnState;
  /** Epoch milliseconds captured when the desktop message was created. */
  created_at?: number;
  /** Epoch milliseconds; zero until the scheduler starts this turn. */
  started_at: number;
  user_persisted_at: number;
  settled_at: number;
  stream?: DesktopConversationStreamPayload;
};

export type DesktopConversationActivityPayload = {
  session_id: string;
  active: DesktopConversationTurnPayload | null;
  queued: DesktopConversationTurnPayload[];
  latest: DesktopConversationTurnPayload | null;
};

export type DesktopConversationEvent = {
  activity: DesktopConversationActivityPayload;
};

export type DesktopConversationStreamBatch = {
  session_id: string;
  turn_id: string;
  emit_id: string;
  seq: number;
  mutations: DesktopStreamMutation[];
};

export type DesktopConversationStreamEvent = {
  batch: DesktopConversationStreamBatch;
};

export type DesktopConversationSendPayload = {
  session_id: string;
  turn_id: string;
  message_id: string;
  client_message_id?: string;
  created: boolean;
  state: "running" | "queued" | "steered";
};

export type DesktopConversationStopPayload = {
  session_id: string;
  stopped_turn_id: string | null;
  cleared_turn_ids: string[];
};

/** `error` carries the operating system's own failure text, never a stand-in. */
export type DesktopConversationFileOpenPayload = {
  opened: boolean;
  error: string;
};

/**
 * `error` carries the operating system's own failure text where one exists.
 * shell.showItemInFolder reports nothing back, so a reveal can only speak for
 * the steps that do report: resolving the artifact, and confirming the file is
 * still on disk. Past that point `revealed` means the request was made, and the
 * payload says nothing it cannot know.
 */
export type DesktopConversationFileRevealPayload = {
  revealed: boolean;
  error: string;
};

export type SessionSummaryPayload = {
  total_sessions: number;
  tool_call_count: number;
  token_count: number;
};

export type ApiList<T> = {
  items: T[];
  total: number;
  limit?: number;
  offset?: number;
};

export type SessionListPayload = ApiList<SessionPayload> & {
  summary: SessionSummaryPayload;
};

export type WorkspaceReloadPayload = {
  changed: boolean;
  generation: number;
  loaded_at: number;
  instruction_count: number;
  skill_count: number;
};

export type SkillReferencePayload = {
  path: string;
  description: string;
};

export type SkillPayload = {
  name_zh?: string;
  name: string;
  type: string;
  description: string;
  location: string;
  references: SkillReferencePayload[];
  source?: "repository" | "user" | "shared";
  diagnostics?: Array<{
    code: "user_skill_shadowed" | "skill_invalid" | "skill_name_conflict";
    message: string;
    skill_name: string;
    repository_path?: string;
    user_path: string;
  }>;
  /** Workbench tasks from the skill's valid `agents/lxe.yaml`. */
  tasks?: SkillTask[];
  /** Why `agents/lxe.yaml` was not used; the skill still works in conversations. */
  tasks_error?: string;
};

export type UserSkillPayload = SkillPayload & {
  id: string;
  version: string;
  source: "user";
  enabled: boolean;
  available: boolean;
  unavailable_reason: string;
};
export type UserSkillContentPayload = UserSkillPayload & {
  files: Array<{ path: string; size: number }>;
  file: string;
  content: string;
  binary: boolean;
  truncated: boolean;
};

export type SkillContentPayload = SkillPayload & {
  content: string;
};

export type SkillReferenceContentPayload = {
  skill_name: string;
  path: string;
  description: string;
  location: string;
  content: string;
};

export type CliCommandPayload = {
  command: string;
  name: string;
  visibility: "business" | "browser" | "maintenance" | "internal";
};

export type ToolPayload = {
  name: string;
  raw_name: string;
  description: string;
  parameters: Record<string, unknown>;
  requires_resource: string | null;
  source: string;
  exposure: string;
  connector_name: string;
};

export type McpServerAddInput =
  | { name: string; transport: "stdio"; command: string; args?: string[]; env?: Record<string, string>; cwd?: string; shared?: boolean }
  | { name: string; transport: "streamable-http"; url: string; headers?: Record<string, string>;
      env_headers?: Record<string, string>; bearer_token_env_var?: string; shared?: boolean };

/** Host-defined connection and description; enabled is used only when adding a missing entry. */
export type McpServerPreset = McpServerAddInput & { enabled: boolean; connector_description?: string };

export function parseMcpServerPresets(value: unknown): McpServerPreset[] {
  if (!Array.isArray(value)) return rpcError("MCP presets must be an array");
  const names = new Set<string>();
  return value.map(raw => {
    const input = objectValue(raw, "MCP preset");
    const { enabled, connector_description, ...definition } = input;
    const description = textValue(connector_description, "MCP preset.connector_description", { optional: true });
    const preset = {
      ...parseMcpServerAdd(definition),
      enabled: booleanValue(enabled, "MCP preset.enabled"),
      ...(description && { connector_description: description }),
    };
    const namespace = preset.name.replaceAll("-", "_");
    if (names.has(namespace)) return rpcError(`Duplicate MCP preset namespace: ${namespace}`);
    names.add(namespace);
    return preset;
  });
}

export type McpServerPayload = {
  name: string;
  enabled: boolean;
  transport: string;
  server_title: string;
  connector_id: string;
  connector_name: string;
  connector_description: string;
  exposure: string;
};

export type ToolsetPayload = {
  name: string;
  label: string;
  enabled: boolean;
  tools: ToolPayload[];
};

export type McpServerListPayload = ApiList<McpServerPayload>;

export type ChannelHealthPayload = {
  ready?: boolean;
  running?: boolean;
  thread_alive?: boolean;
  connection_alive?: boolean;
  connection_state?: string;
  restart_monitor_alive?: boolean;
  restart_in_progress?: boolean;
  next_restart_at?: string;
  last_restart_at?: string;
  last_restart_error?: string;
  last_connected_at?: string;
  last_disconnected_at?: string;
  last_error?: string;
};

export type ChannelHealthList = {
  items: Record<string, ChannelHealthPayload>;
  total: number;
};

export type FeishuGroupsPayload = {
  groups: { chat_id: string; name: string; enabled: boolean; joined: boolean }[];
  error: string;
};

/** Personal owner or team administrator, paired by private message. */
export type FeishuOwnerPayload = {
  bot_name?: string;
  /** Pairing is available once the Feishu connection is ready to receive messages. */
  available: boolean;
  connection_state?: "starting" | "reconnecting" | "failed";
  connection_error?: string;
  paired: boolean;
  owner_open_id_masked: string;
  paired_at: string;
  pairing: { code: string; expires_at: string } | null;
};

export type SkillStatPayload = {
  name_zh?: string;
  name: string;
  module: string;
  activations: number;
  uses: number;
  last_used_at: number;
};

export type SkillUsageDetailPayload = {
  name: string;
  days: number;
  daily: Array<{
    day: string;
    activations: number;
    uses: number;
  }>;
};

export type ToolStatPayload = {
  name: string;
  calls: number;
  errors: number;
  duration_ms: number;
  turns: number;
  last_used_at: number;
};

export type UsageCredentialSource = "personal" | "company" | "unknown";

export type ImageStatPayload = {
  provider: string;
  model: string;
  credential_source: UsageCredentialSource;
  calls: number;
  errors: number;
  duration_ms: number;
  input_images: number;
  generated_images: number;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  input_image_tokens: number | null;
  input_text_tokens: number | null;
  output_image_tokens: number | null;
  output_text_tokens: number | null;
};

export type ActivityPeriod = {
  days: number;
  /** Inclusive local calendar dates, YYYY-MM-DD. */
  start_day: string;
  end_day: string;
};

type ChatCounters = {
  llm_calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  total_tokens: number;
};

export type ModelStatsPayload = ActivityPeriod & {
  daily: Array<ChatCounters & { day: string }>;
  items: Array<ChatCounters & { provider: string; model: string }>;
};

type ImageCounters = Pick<ImageStatPayload, "calls" | "input_images" | "generated_images" | "duration_ms">;
export type ImageStatsPayload = ActivityPeriod & {
  totals: ImageCounters;
  daily: Array<ImageCounters & { day: string }>;
  items: ImageStatPayload[];
};

export type StatsOverviewPayload = ActivityPeriod & {
  /** Local hour of day the operator is busiest in, or null when nothing ran. */
  peak_hour: number | null;
  totals: {
    turns: number;
    error_turns: number;
    tool_calls: number;
    llm_calls: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
    skill_activations: number;
    active_days: number;
  };
  daily: Array<{
    day: string;
    turns: number;
    tool_calls: number;
    error_turns: number;
  }>;
};

export type DashboardRpcEmptyInput = Record<string, never>;

export interface WorkspaceSummaryPayload {
  workspace_id: string;
  directory: string;
  display_name: string | null;
  created_at: number;
  session_count: number;
  last_active_at: number;
}

export interface DashboardRpcSpec extends AutomationRpcSpec {
  "titles.generate": {
    input: { text: string; session_id?: string; model?: { provider: string; model: string; credential_source: "local" | "cloud" } };
    result: { title: string };
  };
  "sessions.turn.lookup": {
    input: { session_id: string; turn_id: string };
    result: { state: import("@lxe/protocol/session-status").SessionRunPhase | "missing" };
  };
  "sessions.create": {
    input: { workspace_id: string };
    result: SessionPayload;
  };
  "sessions.workspaces": {
    input: DashboardRpcEmptyInput;
    result: { items: WorkspaceSummaryPayload[] };
  };
  "workspaces.register": {
    input: { directory: string };
    result: WorkspaceSummaryPayload;
  };
  "workspaces.rename": {
    input: { workspace_id: string; display_name: string };
    result: WorkspaceSummaryPayload;
  };
  "workspaces.delete": { input: { workspace_id: string }; result: { deleted: true } };
  "sessions.permission.set": { input: { session_id: string; permission_mode: PermissionMode }; result: { session_id: string; permission_mode: PermissionMode } };
  "sessions.approvals": { input: DashboardRpcEmptyInput; result: { items: PendingApproval[] } };
  "sessions.approval.decide": { input: ApprovalDecision; result: { accepted: true; request_id: string } };
  "sessions.questions": { input: DashboardRpcEmptyInput; result: { items: PendingUserQuestion[] } };
  "sessions.answer": { input: SubmitUserQuestionAnswer; result: { accepted: true; request_id: string } };
  "sessions.list": {
    input: { query?: string; limit?: number; offset?: number; workspace_id?: string | null };
    result: SessionListPayload;
  };
  "sessions.detail": {
    input: { session_id: string; message_limit?: number; message_before?: string; message_after?: string; message_turn_id?: string };
    result: SessionDetailPayload;
  };
  "sessions.execTasks": {
    input: { session_id: string };
    result: { items: BackgroundTaskChangedPayload[] };
  };
  "sessions.fork": { input: { session_id: string; turn_id?: string }; result: SessionPayload };
  "sessions.rename": { input: { session_id: string; title: string }; result: SessionPayload };
  "sessions.pin": {
    input: { session_id: string; pinned: boolean };
    result: SessionPayload;
  };
  "sessions.delete": {
    input: { session_id: string };
    result: { session_id: string; deleted: true };
  };
  "sessions.send": {
    input: { session_id?: string; directory?: string; text: string; attachment_ids?: string[]; client_message_id?: string; steer_turn_id?: string };
    // The selection can lose its key after the composer checked it. A blocked
    // message never entered the queue and has no session/turn receipt.
    result: DesktopConversationSendPayload | { state: "blocked"; code: "missing_api_key" };
  };
  "sessions.stop": {
    input: { session_id: string; turn_id?: string };
    result: DesktopConversationStopPayload;
  };
  "sessions.activity": {
    input: { session_id: string };
    result: DesktopConversationActivityPayload;
  };
  "sessions.status.list": { input: { session_ids: string[] }; result: SessionStatusSnapshot };
  "sessions.status.ack": { input: { session_id:string; turn_id:string; version:number }; result: SessionStatusSnapshot };
  "sessions.file.open": {
    input: { session_id: string; artifact_id: string };
    result: DesktopConversationFileOpenPayload;
  };
  "sessions.file.reveal": {
    input: { session_id: string; artifact_id: string };
    result: DesktopConversationFileRevealPayload;
  };
  "sessions.attachment.open": {
    input: { session_id: string; attachment_id: string };
    result: DesktopConversationFileOpenPayload;
  };
  "sessions.image_view.preview": {
    input: { session_id: string; view_id: string; variant?: "thumbnail" | "expanded" };
    result: { data_url: string; source: "history" | "current_file" };
  };
  "sessions.attachment.preview": {
    input: { session_id: string; attachment_id: string; variant?: "thumbnail" | "expanded" };
    result: { data_url: string; source: "history" | "current_file" };
  };
  "sessions.files.candidates": { input: { session_id: string; query: string }; result: { items: Array<{ path: string; kind: "file" | "directory" }> } };
  "sessions.workspace.reload": {
    input: { session_id: string };
    result: WorkspaceReloadPayload;
  };
  "skills.team.versions": { input: { ids: string[] }; result: Record<string, string> };
  "skills.team.uninstallTarget": { input: { id: string; version: string }; result: TeamUninstallTarget };
  "skills.team.useTarget": { input: { id: string }; result: TeamUseTarget };
  "skills.team.install": { input: { ticket: TeamInstallTicket; replaceLocalName?: string }; result: TeamInstallResult };
  "skills.user.list": { input: DashboardRpcEmptyInput; result: ApiList<UserSkillPayload> };
  "skills.user.content": { input: { id: string; path?: string }; result: UserSkillContentPayload };
  "skills.user.setEnabled": { input: { id: string; version: string; enabled: boolean }; result: UserSkillPayload };
  "skills.user.delete": { input: { id: string; version: string; permanent: true }; result: { id: string; deleted: boolean } };
  "skills.list": { input: { session_id?: string }; result: ApiList<SkillPayload> };
  "skills.content": { input: { name: string; session_id?: string }; result: SkillContentPayload };
  "skills.reference": {
    input: { name: string; path: string };
    result: SkillReferenceContentPayload;
  };
  "commands.list": { input: DashboardRpcEmptyInput; result: ApiList<CliCommandPayload> };
  "toolsets.list": { input: DashboardRpcEmptyInput; result: ApiList<ToolsetPayload> };
  "mcp.servers.add": { input: McpServerAddInput; result: { name: string } };
  "mcp.servers.list": { input: DashboardRpcEmptyInput; result: McpServerListPayload };
  "mcp.servers.update": { input: { name: string; enabled: boolean }; result: McpServerPayload };
  "channels.health": { input: DashboardRpcEmptyInput; result: ChannelHealthList };
  "channels.feishu.groups": { input: { app_id: string }; result: FeishuGroupsPayload };
  "channels.feishu.groups.update": { input: { app_id: string; chat_id: string; enabled: boolean }; result: { ok: true } };
  "channels.feishu.owner": { input: { app_id?: string }; result: FeishuOwnerPayload };
  "channels.feishu.owner.pair": { input: { app_id?: string }; result: FeishuOwnerPayload };
  "channels.feishu.reconnect": { input: { app_id?: string }; result: FeishuOwnerPayload };
  "stats.overview": { input: { days?: number }; result: StatsOverviewPayload };
  "stats.summary": { input: { days?: number }; result: ActivityPeriod & {
    total_tokens: number;
    skill_uses: number;
    generated_images: number;
  } };
  "stats.models": { input: { days?: number; credential_source?: UsageCredentialSource }; result: ModelStatsPayload };
  "stats.images": { input: { days?: number; credential_source?: UsageCredentialSource }; result: ImageStatsPayload };
  "stats.skills.list": { input: { days?: number }; result: ApiList<SkillStatPayload> & ActivityPeriod & {
    daily: SkillUsageDetailPayload["daily"];
  } };
  "stats.skills.detail": { input: { name: string; days?: number }; result: SkillUsageDetailPayload };
  "stats.tools.list": { input: { days?: number }; result: ApiList<ToolStatPayload> & ActivityPeriod & {
    daily: Array<Pick<ToolStatPayload, "calls" | "errors" | "duration_ms"> & { day: string }>;
  } };
  "models.list": { input: DashboardRpcEmptyInput; result: ApiList<ModelPayload> };
  "models.current": { input: { session_id?: string }; result: ModelPayload };
  "models.update": {
    input: { provider: string; model?: string; credential_source?: "local" | "cloud"; session_id?: string; selection_version?: number; remember_default?: boolean };
    result: ModelMutationPayload;
  };
  "models.thinking.update": { input: { level: string; session_id?: string; selection_version?: number; remember_default?: boolean }; result: ModelMutationPayload };
}

export type DashboardRpcOperation = keyof DashboardRpcSpec;

export type DashboardRpcCall<
  O extends DashboardRpcOperation = DashboardRpcOperation,
> = O extends DashboardRpcOperation
  ? { operation: O; input: DashboardRpcSpec[O]["input"] }
  : never;

export type DashboardRpcResult<O extends DashboardRpcOperation> =
  DashboardRpcSpec[O]["result"];

export type AgentDashboardRpcOperation = Exclude<
  DashboardRpcOperation,
  AutomationOperation | "commands.list" | "channels.health" | "channels.feishu.owner" | "channels.feishu.owner.pair"
    | "channels.feishu.groups" | "channels.feishu.groups.update"
    | "channels.feishu.reconnect" | "sessions.send" | "sessions.stop" | "sessions.activity"
    | "sessions.status.list" | "sessions.status.ack"
    | "sessions.file.open" | "sessions.file.reveal" | "sessions.attachment.open" | "sessions.attachment.preview" | "sessions.image_view.preview"
>;

export type AgentDashboardRpcCall<
  O extends AgentDashboardRpcOperation = AgentDashboardRpcOperation,
> = DashboardRpcCall<O>;

export type AgentDashboardRpcHandlers = {
  [O in AgentDashboardRpcOperation]: (
    input: DashboardRpcSpec[O]["input"],
  ) => DashboardRpcSpec[O]["result"] | Promise<DashboardRpcSpec[O]["result"]>;
};

export interface DashboardTransport {
  call<O extends DashboardRpcOperation>(
    call: DashboardRpcCall<O>,
  ): Promise<DashboardRpcResult<O>>;
}

export type DashboardRpcErrorCode =
  | "invalid_request"
  | "invalid_argument"
  | "not_found"
  | "failed_precondition"
  | "unavailable";

export class DashboardRpcError extends Error {
  override readonly name = "DashboardRpcError";

  constructor(
    readonly code: DashboardRpcErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const MAX_INPUT_BYTES = 1_000_000;
const MAX_TEXT_LENGTH = 8_192;

const rpcError = (message: string): never => {
  throw new DashboardRpcError("invalid_request", message);
};

const objectValue = (value: unknown, label: string): Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return rpcError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
};

const exactKeys = (value: Record<string, unknown>, allowed: readonly string[], label: string): void => {
  const allowedSet = new Set(allowed);
  const unsupported = Object.keys(value).filter((key) => !allowedSet.has(key));
  if (unsupported.length > 0) rpcError(`${label} has unsupported fields: ${unsupported.join(", ")}`);
};

const textValue = (
  value: unknown,
  label: string,
  options: { optional?: boolean; allowEmpty?: boolean; conversation?: boolean } = {},
): string | undefined => {
  if (value === undefined && options.optional) return undefined;
  if (typeof value !== "string") throw new DashboardRpcError("invalid_request", `${label} must be a string`);
  if (!options.conversation && value.length > MAX_TEXT_LENGTH) rpcError(`${label} is too long`);
  const normalized = value.trim();
  if (!normalized && !options.allowEmpty) rpcError(`${label} must be a non-empty string`);
  return normalized;
};

const integerValue = (
  value: unknown,
  label: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number => {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new DashboardRpcError("invalid_request", `${label} must be a safe integer`);
  }
  return Math.max(minimum, Math.min(value, maximum));
};

const booleanValue = (value: unknown, label: string): boolean => {
  if (typeof value !== "boolean") {
    throw new DashboardRpcError("invalid_request", `${label} must be a boolean`);
  }
  return value;
};

const attachmentIdsValue = (value: unknown, label: string): string[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return rpcError(`${label} must be an array`);
  const ids = value.map((item, index) => textValue(item, `${label}[${index}]`)!);
  if (new Set(ids).size !== ids.length) rpcError(`${label} must not contain duplicate IDs`);
  return ids.length > 0 ? ids : undefined;
};

const emptyInput = (input: Record<string, unknown>, operation: string): DashboardRpcEmptyInput => {
  exactKeys(input, [], `${operation}.input`);
  return {};
};

const modelSelectionScope = (input: Record<string, unknown>, operation: string) => {
  if (input.remember_default !== undefined && input.session_id === undefined) {
    throw new DashboardRpcError("invalid_request", `${operation}.remember_default requires a session`);
  }
  if (input.selection_version !== undefined && (input.session_id === undefined
    || !Number.isSafeInteger(input.selection_version) || Number(input.selection_version) < 0)) {
    throw new DashboardRpcError("invalid_request", `${operation}.selection_version requires a session and a nonnegative integer`);
  }
  return {
    ...(input.session_id === undefined ? {} : { session_id: textValue(input.session_id, `${operation}.session_id`)! }),
    ...(input.selection_version === undefined ? {} : { selection_version: Number(input.selection_version) }),
    ...(input.remember_default === undefined ? {} : { remember_default: booleanValue(input.remember_default, `${operation}.remember_default`) }),
  };
};

function parseMcpServerAdd(input: Record<string, unknown>): McpServerAddInput {
  const name = textValue(input.name, "name")!;
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return rpcError("Invalid MCP service name");
  const envName = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const headerName = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
  function strings(field: string, keyPattern: RegExp, validValue: (s: string) => boolean) {
    if (input[field] === undefined) return undefined;
    const entries = Object.entries(objectValue(input[field], field));
    return Object.fromEntries(entries.map(([key, value]) => {
      if (!keyPattern.test(key) || typeof value !== "string" || !validValue(value)) return rpcError(`Invalid entry in ${field}`);
      return [key, value] as const;
    }));
  }
  const shared = input.shared === undefined ? undefined : booleanValue(input.shared, "shared");
  if (input.transport === "stdio") {
    exactKeys(input, ["name", "transport", "command", "args", "env", "cwd", "shared"], "mcp.servers.add");
    const args = input.args;
    if (args !== undefined && (!Array.isArray(args) || !args.every(arg => typeof arg === "string" && !arg.includes("\0")))) {
      return rpcError("args must be an array of strings without NUL characters");
    }
    const command = textValue(input.command, "command")!;
    const env = strings("env", envName, value => !value.includes("\0"));
    const cwd = textValue(input.cwd, "cwd", { optional: true });
    if (command.includes("\0") || cwd?.includes("\0")) return rpcError("MCP process paths cannot contain NUL characters");
    return { name, transport: "stdio", command, ...(args && { args }), ...(env && { env }), ...(cwd && { cwd }), ...(shared !== undefined && { shared }) };
  }
  if (input.transport !== "streamable-http") return rpcError("Unsupported MCP transport");
  exactKeys(input, ["name", "transport", "url", "headers", "env_headers", "bearer_token_env_var", "shared"], "mcp.servers.add");
  const url = textValue(input.url, "url")!;
  if (!URL.canParse(url) || !["https:", "http:"].includes(new URL(url).protocol)) return rpcError("Expected an HTTP or HTTPS service URL");
  const token = textValue(input.bearer_token_env_var, "bearer_token_env_var", { optional: true });
  if (token && !envName.test(token)) return rpcError("Invalid bearer token environment variable name");
  const headers = strings("headers", headerName, value => !/[\r\n\0]/.test(value));
  const envHeaders = strings("env_headers", headerName, value => envName.test(value));
  const names = [...Object.keys(headers ?? {}), ...Object.keys(envHeaders ?? {}), ...(token ? ["authorization"] : [])].map(k => k.toLowerCase());
  if (new Set(names).size !== names.length) return rpcError("Duplicate HTTP header");
  return { name, transport: "streamable-http", url, ...(headers && { headers }), ...(envHeaders && { env_headers: envHeaders }),
    ...(token && { bearer_token_env_var: token }), ...(shared !== undefined && { shared }) };
}

export function parseDashboardRpcCall(value: unknown): DashboardRpcCall {
  const call = objectValue(value, "Dashboard RPC call");
  exactKeys(call, ["operation", "input"], "Dashboard RPC call");
  if (typeof call.operation !== "string") rpcError("Dashboard RPC operation must be a string");
  const operation = call.operation;
  const input = objectValue(call.input, `${operation}.input`);
  let encoded: string;
  try {
    // Bound metadata independently of the user-authored message body.
    encoded = JSON.stringify(operation === "sessions.send" && typeof input.text === "string" ? { ...input, text: "" } : input);
  } catch {
    return rpcError("Dashboard RPC input must be JSON serializable");
  }
  if (new TextEncoder().encode(encoded).byteLength > MAX_INPUT_BYTES) {
    rpcError("Dashboard RPC input is too large");
  }

  if (AUTOMATION_OPERATIONS.includes(operation as AutomationOperation)) {
    try { return parseAutomationCall(String(operation), input); }
    catch (error) { throw new DashboardRpcError("invalid_request", error instanceof Error ? error.message : String(error)); }
  }

  switch (operation) {
    case "titles.generate": {
      exactKeys(input, ["text", "session_id", "model"], `${operation}.input`);
      const text = textValue(input.text, `${operation}.text`)!;
      if (text.length > 32768) return rpcError("titles.generate.text exceeds 32768 characters");
      if (input.model !== undefined && input.session_id !== undefined) return rpcError("titles.generate accepts either model or session_id");
      let model: DashboardRpcSpec["titles.generate"]["input"]["model"];
      if (input.model !== undefined) {
        const value = objectValue(input.model, "titles.generate.model");
        exactKeys(value, ["provider", "model", "credential_source"], "titles.generate.model");
        if (value.credential_source !== "local" && value.credential_source !== "cloud") return rpcError("Invalid title model credential_source");
        model = { provider: textValue(value.provider, "provider")!, model: textValue(value.model, "model")!, credential_source: value.credential_source };
      }
      return { operation, input: { text, ...(model ? { model } : {}),
        ...(input.session_id === undefined ? {} : { session_id: textValue(input.session_id, "session_id")! }) } };
    }
    case "sessions.turn.lookup":
      exactKeys(input, ["session_id", "turn_id"], `${operation}.input`);
      return { operation, input: { session_id: textValue(input.session_id, "session_id")!, turn_id: textValue(input.turn_id, "turn_id")! } };
    case "sessions.create":
    case "workspaces.delete":
      exactKeys(input, ["workspace_id"], `${operation}.input`);
      return { operation, input: { workspace_id: textValue(input.workspace_id, `${operation}.workspace_id`)! } };
    case "workspaces.register":
      exactKeys(input, ["directory"], `${operation}.input`);
      return { operation, input: { directory: textValue(input.directory, `${operation}.directory`)! } };
    case "workspaces.rename":
      exactKeys(input, ["workspace_id", "display_name"], `${operation}.input`);
      return { operation, input: {
        workspace_id: textValue(input.workspace_id, `${operation}.workspace_id`)!,
        display_name: textValue(input.display_name, `${operation}.display_name`, { allowEmpty: true })!,
      } };
    case "sessions.workspaces":
    case "sessions.approvals":
    case "sessions.questions":
      exactKeys(input, [], `${operation}.input`);
      return { operation, input: {} };
    case "sessions.permission.set":
      exactKeys(input, ["session_id", "permission_mode"], `${operation}.input`);
      try { return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)!, permission_mode: parsePermissionMode(input.permission_mode) } }; }
      catch (error) { return rpcError(error instanceof Error ? error.message : String(error)); }
    case "sessions.approval.decide":
      exactKeys(input, ["session_id", "request_id", "decision"], `${operation}.input`);
      if (input.decision !== "allow" && input.decision !== "deny") return rpcError("approval decision must be allow or deny");
      return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)!, request_id: textValue(input.request_id, `${operation}.request_id`)!, decision: input.decision } };
    case "sessions.answer":
      exactKeys(input, ["session_id", "request_id", "answers"], `${operation}.input`);
      try { return { operation, input: parseUserQuestionSubmission(input) }; }
      catch (error) { return rpcError(error instanceof Error ? error.message : String(error)); }
    case "sessions.list":
      exactKeys(input, ["query", "limit", "offset", "workspace_id"], `${operation}.input`);
      return { operation, input: {
        ...(input.workspace_id === undefined ? {} : { workspace_id: input.workspace_id === null ? null : textValue(input.workspace_id, `${operation}.workspace_id`)! }),
        query: textValue(input.query, `${operation}.query`, { optional: true, allowEmpty: true }) ?? "",
        limit: integerValue(input.limit, `${operation}.limit`, 50, 1, 200),
        offset: integerValue(input.offset, `${operation}.offset`, 0, 0, Number.MAX_SAFE_INTEGER),
      } };
    case "sessions.detail": {
      exactKeys(input, ["session_id", "message_limit", "message_before", "message_after", "message_turn_id"], `${operation}.input`);
      if (input.message_before !== undefined && input.message_after !== undefined) rpcError("before and after are mutually exclusive");
      if (input.message_turn_id !== undefined && (input.message_before !== undefined || input.message_after !== undefined)) rpcError("turn and page cursors are mutually exclusive");
      const messageTurn = textValue(input.message_turn_id, `${operation}.message_turn_id`, { optional: true });
      const messageAfter = textValue(input.message_after, `${operation}.message_after`, { optional: true });
      const messageBefore = textValue(input.message_before, `${operation}.message_before`, { optional: true });
      return { operation, input: {
        session_id: textValue(input.session_id, `${operation}.session_id`)!,
        message_limit: integerValue(input.message_limit, `${operation}.message_limit`, 10, 1, 200),
        ...(messageBefore === undefined ? {} : { message_before: messageBefore }),
        ...(messageAfter === undefined ? {} : { message_after: messageAfter }),
        ...(messageTurn === undefined ? {} : { message_turn_id: messageTurn }),
      } };
    }
    case "sessions.fork":
      exactKeys(input, ["session_id", "turn_id"], `${operation}.input`);
      return { operation, input: {
        session_id: textValue(input.session_id, "session_id")!,
        ...(input.turn_id === undefined ? {} : { turn_id: textValue(input.turn_id, "turn_id")! }),
      } };
    case "sessions.rename":
      exactKeys(input, ["session_id", "title"], `${operation}.input`);
      return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)!, title: textValue(input.title, `${operation}.title`)! } };
    case "sessions.pin":
      exactKeys(input, ["session_id", "pinned"], `${operation}.input`);
      return { operation, input: {
        session_id: textValue(input.session_id, `${operation}.session_id`)!,
        pinned: booleanValue(input.pinned, `${operation}.pinned`),
      } };
    case "sessions.delete":
      exactKeys(input, ["session_id"], `${operation}.input`);
      return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)! } };
    case "sessions.send": {
      exactKeys(input, ["session_id", "directory", "text", "attachment_ids", "client_message_id", "steer_turn_id"], `${operation}.input`);
      if (input.session_id !== undefined && input.directory !== undefined) rpcError("Existing sessions cannot change workspace");
      const text = textValue(input.text, `${operation}.text`, { allowEmpty: true, conversation: true })!;
      if (input.steer_turn_id !== undefined && !input.session_id) rpcError("Steering requires an existing session");
      const attachmentIds = attachmentIdsValue(input.attachment_ids, `${operation}.attachment_ids`);
      if (!text && !attachmentIds?.length) rpcError(`${operation} requires text or an attachment`);
      return { operation, input: {
        ...(input.directory === undefined ? {} : { directory: textValue(input.directory, `${operation}.directory`)! }),
        ...(input.session_id === undefined
          ? {}
          : { session_id: textValue(input.session_id, `${operation}.session_id`)! }),
        text,
        ...(attachmentIds ? { attachment_ids: attachmentIds } : {}),
        ...(input.steer_turn_id === undefined ? {} : { steer_turn_id: textValue(input.steer_turn_id, `${operation}.steer_turn_id`)! }),
        ...(input.client_message_id === undefined ? {} : { client_message_id: textValue(input.client_message_id, `${operation}.client_message_id`)! }),
      } };
    }
    case "sessions.stop":
      exactKeys(input, ["session_id", "turn_id"], `${operation}.input`);
      return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)!,
        ...(input.turn_id === undefined ? {} : { turn_id: textValue(input.turn_id, `${operation}.turn_id`)! }),
      } };
    case "sessions.activity":
    case "sessions.execTasks":
      exactKeys(input, ["session_id"], `${operation}.input`);
      return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)! } };
    case "sessions.status.list":
      exactKeys(input,["session_ids"],`${operation}.input`);
      validateSessionStatusRequest({action:"list",...input});
      return {operation,input:{session_ids:input.session_ids as string[]}};
    case "sessions.status.ack":
      exactKeys(input,["session_id","turn_id","version"],`${operation}.input`);
      validateSessionStatusRequest({action:"ack",...input});
      return {operation,input:{session_id:input.session_id as string,turn_id:input.turn_id as string,version:input.version as number}};
    case "sessions.file.open":
    case "sessions.file.reveal":
      exactKeys(input, ["session_id", "artifact_id"], `${operation}.input`);
      return { operation, input: {
        session_id: textValue(input.session_id, `${operation}.session_id`)!,
        artifact_id: textValue(input.artifact_id, `${operation}.artifact_id`)!,
      } };
    case "sessions.image_view.preview":
      exactKeys(input, ["session_id", "view_id", "variant"], `${operation}.input`);
      if (input.variant !== undefined && input.variant !== "thumbnail" && input.variant !== "expanded") {
        return rpcError("sessions.image_view.preview.variant must be thumbnail or expanded");
      }
      return { operation, input: {
        session_id: textValue(input.session_id, `${operation}.session_id`)!,
        view_id: textValue(input.view_id, `${operation}.view_id`)!,
        ...(input.variant ? { variant: input.variant } : {}),
      } };
    case "sessions.attachment.preview":
      exactKeys(input, ["session_id", "attachment_id", "variant"], `${operation}.input`);
      if (input.variant !== undefined && input.variant !== "thumbnail" && input.variant !== "expanded") {
        return rpcError("sessions.attachment.preview.variant must be thumbnail or expanded");
      }
      return { operation, input: {
        session_id: textValue(input.session_id, `${operation}.session_id`)!,
        attachment_id: textValue(input.attachment_id, `${operation}.attachment_id`)!,
        ...(input.variant ? { variant: input.variant } : {}),
      } };
    case "sessions.attachment.open":
      exactKeys(input, ["session_id", "attachment_id"], `${operation}.input`);
      return { operation, input: {
        session_id: textValue(input.session_id, `${operation}.session_id`)!,
        attachment_id: textValue(input.attachment_id, `${operation}.attachment_id`)!,
      } };
    case "sessions.workspace.reload":
      exactKeys(input, ["session_id"], `${operation}.input`);
      return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)! } };
    case "sessions.files.candidates":
      exactKeys(input, ["session_id", "query"], `${operation}.input`);
      if (typeof input.query !== "string" || input.query.length > 8192) throw new DashboardRpcError("invalid_request", "Invalid file query");
      return { operation, input: { session_id: textValue(input.session_id, `${operation}.session_id`)!, query: input.query } };
    case "skills.list":
    case "models.current":
      exactKeys(input, ["session_id"], `${operation}.input`);
      return { operation, input: input.session_id === undefined ? {} : { session_id: textValue(input.session_id, `${operation}.session_id`)! } };
    case "skills.team.versions":
      exactKeys(input, ["ids"], operation);
      if (!Array.isArray(input.ids) || input.ids.length > 100 || !input.ids.every(validTeamSkillId)) return rpcError("Invalid team skill IDs");
      return { operation, input: { ids: input.ids } };
    case "skills.team.uninstallTarget":
      exactKeys(input, ["id", "version"], operation);
      if (!validTeamSkillId(input.id) || !validTeamVersion(input.version)) return rpcError("Invalid team skill ID or installed version");
      return { operation, input: { id: input.id, version: input.version } };
    case "skills.team.useTarget":
      exactKeys(input, ["id"], operation);
      if (!validTeamSkillId(input.id)) return rpcError("Invalid team skill ID");
      return { operation, input: { id: input.id } };
    case "skills.team.install": {
      exactKeys(input, ["ticket", "replaceLocalName"], operation);
      const ticket = parseTeamInstallTicket(input.ticket);
      if (input.replaceLocalName === undefined) return { operation, input: { ticket } };
      if (typeof input.replaceLocalName !== "string" || !input.replaceLocalName || input.replaceLocalName.length > 160) return rpcError("Invalid local skill name");
      return { operation, input: { ticket, replaceLocalName: input.replaceLocalName } };
    }
    case "skills.user.list":
    case "commands.list":
    case "toolsets.list":
    case "mcp.servers.list":
    case "channels.health":
    case "models.list":
      return { operation, input: emptyInput(input, operation) } as DashboardRpcCall;
    case "channels.feishu.groups":
      exactKeys(input, ["app_id"], `${operation}.input`);
      return { operation, input: { app_id: textValue(input.app_id, `${operation}.app_id`)! } };
    case "channels.feishu.groups.update":
      exactKeys(input, ["app_id", "chat_id", "enabled"], `${operation}.input`);
      return { operation, input: {
        app_id: textValue(input.app_id, `${operation}.app_id`)!,
        chat_id: textValue(input.chat_id, `${operation}.chat_id`)!,
        enabled: booleanValue(input.enabled, `${operation}.enabled`),
      } };
    case "channels.feishu.owner":
    case "channels.feishu.owner.pair":
    case "channels.feishu.reconnect":
      exactKeys(input, ["app_id"], `${operation}.input`);
      return { operation, input: input.app_id === undefined ? {} : { app_id: textValue(input.app_id, `${operation}.app_id`)! } };
    case "skills.user.content":
      exactKeys(input, ["id", "path"], `${operation}.input`);
      return { operation, input: { id: textValue(input.id, `${operation}.id`)!,
        ...(input.path === undefined ? {} : { path: textValue(input.path, `${operation}.path`)! }) } };
    case "skills.user.setEnabled":
      exactKeys(input, ["id", "version", "enabled"], `${operation}.input`);
      return { operation, input: { id: textValue(input.id, `${operation}.id`)!,
        version: textValue(input.version, `${operation}.version`)!, enabled: booleanValue(input.enabled, `${operation}.enabled`) } };
    case "skills.user.delete":
      exactKeys(input, ["id", "version", "permanent"], `${operation}.input`);
      // Older clients expected a reversible move and did not prompt for permanent deletion.
      if (input.permanent !== true) return rpcError("Permanent skill deletion requires explicit confirmation");
      return { operation, input: { id: textValue(input.id, `${operation}.id`)!, version: textValue(input.version, `${operation}.version`)!, permanent: true } };
    case "skills.content":
      exactKeys(input, ["name", "session_id"], `${operation}.input`);
      return { operation, input: { name: textValue(input.name, `${operation}.name`)!, ...(input.session_id === undefined ? {} : { session_id: textValue(input.session_id, `${operation}.session_id`)! }) } };
    case "skills.reference":
      exactKeys(input, ["name", "path"], `${operation}.input`);
      return { operation, input: {
        name: textValue(input.name, `${operation}.name`)!,
        path: textValue(input.path, `${operation}.path`)!,
      } };
    case "mcp.servers.add":
      return { operation, input: parseMcpServerAdd(input) };
    case "mcp.servers.update":
      exactKeys(input, ["name", "enabled"], `${operation}.input`);
      return { operation, input: {
        name: textValue(input.name, `${operation}.name`)!,
        enabled: booleanValue(input.enabled, `${operation}.enabled`),
      } };
    case "stats.models":
    case "stats.images":
      exactKeys(input, ["days", "credential_source"], `${operation}.input`);
      if (input.credential_source !== undefined && input.credential_source !== "personal" && input.credential_source !== "company" && input.credential_source !== "unknown") {
        return rpcError(`${operation}.credential_source must be personal, company or unknown`);
      }
      return { operation, input: {
        days: integerValue(input.days, `${operation}.days`, 30, 1, 365),
        ...(input.credential_source === undefined ? {} : { credential_source: input.credential_source }),
      } };
    case "stats.summary":
    case "stats.overview":
    case "stats.skills.list":
    case "stats.tools.list":
      exactKeys(input, ["days"], `${operation}.input`);
      return { operation, input: { days: integerValue(input.days, `${operation}.days`, 30, 1, 365) } } as DashboardRpcCall;
    case "stats.skills.detail":
      exactKeys(input, ["name", "days"], `${operation}.input`);
      return { operation, input: {
        name: textValue(input.name, `${operation}.name`)!,
        days: integerValue(input.days, `${operation}.days`, 30, 1, 365),
      } };
    case "models.update":
      exactKeys(input, ["provider", "model", "credential_source", "session_id", "selection_version", "remember_default"], `${operation}.input`);
      if (input.credential_source !== undefined
        && input.credential_source !== "local"
        && input.credential_source !== "cloud") {
        return rpcError(`${operation}.credential_source must be local or cloud`);
      }
      return { operation, input: {
        provider: textValue(input.provider, `${operation}.provider`)!,
        ...modelSelectionScope(input, operation),
        ...(input.model === undefined ? {} : { model: textValue(input.model, `${operation}.model`, { allowEmpty: true })! }),
        ...(input.credential_source === undefined ? {} : { credential_source: input.credential_source }),
      } };
    case "models.thinking.update":
      exactKeys(input, ["level", "session_id", "selection_version", "remember_default"], `${operation}.input`);
      return { operation, input: { level: textValue(input.level, `${operation}.level`)!, ...modelSelectionScope(input, operation) } };
    default:
      return rpcError(`unsupported Dashboard RPC operation: ${operation}`);
  }
}

export function parseAgentDashboardRpcCall(value: unknown): AgentDashboardRpcCall {
  const call = parseDashboardRpcCall(value);
  if (call.operation === "automations.list" || call.operation === "automations.save" || call.operation === "automations.status" || call.operation === "automations.delete" || call.operation === "automations.run" || call.operation === "automations.runs" || call.operation === "automations.preview" || call.operation === "automations.editing" || call.operation === "commands.list"
    || call.operation === "channels.health"
    || call.operation === "channels.feishu.groups"
    || call.operation === "channels.feishu.groups.update"
    || call.operation === "channels.feishu.owner"
    || call.operation === "channels.feishu.owner.pair"
    || call.operation === "channels.feishu.reconnect"
    || call.operation === "sessions.send"
    || call.operation === "sessions.stop"
    || call.operation === "sessions.activity"
    || call.operation === "sessions.status.list"
    || call.operation === "sessions.status.ack"
    || call.operation === "sessions.file.open"
    || call.operation === "sessions.file.reveal"
    || call.operation === "sessions.attachment.open"
    || call.operation === "sessions.attachment.preview"
    || call.operation === "sessions.image_view.preview") {
    return rpcError(`${call.operation} is owned by Electron Main`);
  }
  return call;
}
