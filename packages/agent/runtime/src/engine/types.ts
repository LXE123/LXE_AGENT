import type { AssistantMessage, AssistantMessageEvent } from "../messages/assistant-message";
export type { AssistantMessage, AssistantMessageEvent } from "../messages/assistant-message";
import type {
  AgentJob,
  AgentSteeringMessage,
  DesktopStreamBatchRequest,
  EmitRequest,
  JsonObject,
  JsonValue,
  PermissionMode,
  ToolStep,
  ToolStepStatus,
  WorkspaceContext,
} from "@lxe/protocol";
import type { RuntimeWireTraceAttempt } from "../providers/wire-trace";
import type { WorkspaceLease, WorkspaceSnapshot } from "../workspace/instance-manager";
import type { SkillCatalogSnapshot } from "../tooling/skills";
import type { ToolReference } from "../tooling/tool-reference";
import type { MediaUsage } from "@lxe/protocol/media-usage";

export interface TextBlock extends JsonObject {
  type: "text";
  text: string;
}

export interface ToolCallBlock extends JsonObject {
  type: "tool_call";
  id: string;
  name: string;
  arguments: JsonObject;
}

export interface ToolResultBlock extends JsonObject {
  type: "tool_result";
  tool_call_id: string;
  content: string | JsonObject[];
  is_error?: boolean;
}

export type RuntimeContentBlock = TextBlock | ToolCallBlock | ToolResultBlock | JsonObject;

export type RuntimeMessageContent = string | RuntimeContentBlock[];

export interface RuntimeEnvironmentSnapshot {
  current_date: string;
  timezone: string;
  cwd: string;
  worktree: string;
  artifact_root?: string;
  permission_mode?: string;
  permission_description?: string;
  permission_approvals?: string;
  user_skills_root?: string;
  os: string;
  bun_version: string;
  platform: string;
  provider: string;
  model: string;
}

/** Branch-local snapshots. Absence inherits the preceding snapshot; empty means cleared. */
export interface PromptState {
  mcpDirectory?: string;
  tools?: ToolSchema[];
}

export interface RuntimeConversationMessage {
  promptState?: PromptState;
  invoked_skills?: string[];
  /** Length of the injected Skill prefix in a grouped user message, for display accounting only. */
  skillPrefixLength?: number;
  runtimeContextKind?: "turn_aborted" | "skill_invocation";
  contextTokenAnchor?: import("./context-meter").ContextTokenAnchor;
  message_id?: string;
  client_message_id?: string;
  environmentContext?: RuntimeEnvironmentSnapshot;
  role: "user" | "assistant" | "tool" | "system";
  content: RuntimeMessageContent;
}

export interface RuntimeCompactionSummaryMessage {
  promptState?: PromptState;
  contextTokenAnchor?: import("./context-meter").ContextTokenAnchor;
  role: "compactionSummary";
  content?: never;
  summary: string;
  tokensBefore: number;
  details: {
    readFiles: string[];
    modifiedFiles: string[];
  };
}

export type RuntimeMessage = RuntimeConversationMessage | RuntimeCompactionSummaryMessage | AssistantMessage;

export interface RuntimeUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export interface RuntimeProviderUserIdentity {
  platform: string;
  userId: string;
}

export interface RuntimeSummaryRequest {
  temperature?: number;
  messages: RuntimeMessage[];
  signal: AbortSignal;
  kind: "history" | "midturn";
  maxOutputTokens: number;
  userIdentity?: RuntimeProviderUserIdentity;
}

export interface RuntimeSummaryResult {
  text: string;
  usage: RuntimeUsage;
}

export interface RuntimeProviderRequest {
  /** Input tokens for this request, calibrated against provider usage when available. */
  inputTokenEstimate?: number;
  currentMcpDirectory?: string;
  auxiliary?: { maxOutputTokens: number; reasoning: "minimum" };
  temperature?: number;
  system: string;
  messages: RuntimeMessage[];
  tools: ToolSchema[];
  toolChoice: "auto" | "none";
  signal: AbortSignal;
  userIdentity?: RuntimeProviderUserIdentity;
  onEvent?: (event: AssistantMessageEvent) => Promise<void> | void;
  wireTrace?: RuntimeWireTraceAttempt;
  /** A provider-local image projection cannot calibrate the unmodified shared context. */
  onRequestImagesOmitted?: (count: number) => void;
}

export interface RuntimeProvider {
  /** Bind lazy credentials once for a turn and its auxiliary work. */
  captureForTurn?(): RuntimeProvider;
  turn(request: RuntimeProviderRequest): Promise<AssistantMessage>;
  summarize(request: RuntimeSummaryRequest): Promise<RuntimeSummaryResult>;
}

export interface RuntimeHandle {
  readonly signal: AbortSignal;
  readonly cancelled: boolean;
  readonly cancelReason?: "user_stop" | undefined;
  drainSteering(): AgentSteeringMessage[];
  registerProcess(process: { kill(): void | Promise<void>; forceKill(): void | Promise<void> }): () => void;
}

/** Complete, credential-free selection persisted for one conversation. */
export interface RuntimeModelSelection extends JsonObject {
  provider: string;
  model: string;
  credential_source: "local" | "cloud";
  effort: string;
  thinking_enabled: boolean;
}

export interface RuntimeSessionRecord {
  session_id: string;
  permission_mode: PermissionMode;
  source: JsonObject;
  workspace: WorkspaceContext;
  model_selection?: RuntimeModelSelection;
  model_selection_version?: number;
}

export interface ToolTurnUsage extends JsonObject {
  name: string;
  calls: number;
  errors: number;
  duration_ms: number;
}

export interface SkillActivationUsage extends JsonObject {
  skill: string;
  module: string;
}

export interface SkillUse extends JsonObject {
  team_skill_id?: string;
  team_skill_version?: string;
  skill: string;
  module: string;
  source: "explicit" | "implicit";
}

export interface RuntimeTurnUsageRecord extends JsonObject {
  credential_source?: "personal" | "company" | "unknown";
  upload_owner?: string;
  turn_id: string;
  started_at: number;
  platform?: string;
  bot_app_id?: string;
  bot_id?: string;
  bot_name?: string;
  provider?: string;
  model?: string;
  status: string;
  elapsed_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  tool_calls: number;
  api_calls: number;
  tools: ToolTurnUsage[];
  activations: SkillActivationUsage[];
  uses?: SkillUse[];
}

export interface RuntimeTurnContextRecord extends JsonObject {
  model_selection_version?: number;
  turn_id: string;
  job_kind: "turn";
  provider: string;
  model: string;
  credential_source?: "local" | "cloud";
  effort: string;
  thinking_enabled: boolean;
  provider_generation: number;
  context_window_tokens: number;
  ts: number;
}

export interface RuntimeArtifactRecord extends JsonObject {
  artifact_id: string;
  turn_id: string;
  tool_call_id: string;
  path: string;
  name: string;
  ts: number;
}

export interface RuntimeImageViewRecord extends JsonObject {
  view_id: string;
  turn_id: string;
  tool_call_id: string;
  path: string;
  name: string;
  media_type: string;
  ts: number;
}

export interface RuntimeAttachmentRecord extends JsonObject {
  attachment_id: string;
  turn_id: string;
  path: string;
  name: string;
  size_bytes: number;
  media_type: string;
  ts: number;
}

export type RuntimeSkillSnapshot = SkillCatalogSnapshot;

export type ToolResultDisplay = Pick<ToolStep, "id" | "status" | "duration_ms" | "result_block" | "error_block"> & {
  /** Identity of a yielded command, independent of any trimming of the model's result. */
  exec_id?: string;
};

export interface MessageWriteReceipt {
  display_group_id: string;
  created_at: number;
  persisted_revision: number;
}

export interface MediaUsageRecord extends MediaUsage {
  upload_owner?: string;
  session_id: string;
  turn_id: string;
  tool_call_id: string;
  created_at: number;
  duration_ms: number;
  status: "success" | "error";
}

export interface RuntimeStore {
  start(): Promise<void>;
  stop(): Promise<void>;
  getSession(sessionId: string): Promise<RuntimeSessionRecord | undefined>;
  loadMessages(sessionId: string): Promise<RuntimeMessage[]>;
  readLoadedTools(sessionId: string): Promise<ToolReference[]>;
  appendLoadedTools(sessionId: string, turnId: string, tools: ToolReference[], signal: AbortSignal): Promise<void>;
  appendTurnContext(sessionId: string, context: RuntimeTurnContextRecord): Promise<void>;
  appendImageView(sessionId: string, view: RuntimeImageViewRecord, image?: JsonObject): Promise<void>;
  clearPendingImageViews(sessionId: string, turnId?: string): void;
  resolveImageView(sessionId: string, viewId: string): Promise<RuntimeImageViewRecord | undefined>;
  appendArtifact(sessionId: string, artifact: RuntimeArtifactRecord): Promise<void>;
  appendTurnEnd(sessionId: string, turnId: string, status: TurnOutcome["status"]): Promise<void>;
  appendTurnError(sessionId: string, turnId: string, message: string): Promise<MessageWriteReceipt | void>;
  resolveArtifact(sessionId: string, artifactId: string): Promise<RuntimeArtifactRecord | undefined>;
  resolveAttachment(sessionId: string, attachmentId: string): Promise<RuntimeAttachmentRecord | undefined>;
  attachmentPaths(sessionId: string): Promise<string[]>;
  appendMessage(sessionId: string, message: RuntimeMessage, reason?: string, turnId?: string, titleInput?: string, toolDisplay?: ToolResultDisplay): Promise<MessageWriteReceipt | void>;
  replaceMessages(
    sessionId: string,
    messages: RuntimeMessage[],
    replacementKind: "compaction" | "repair" | "history_limit" | "context_replacement",
    metadata?: JsonObject,
  ): Promise<void>;
  beginContextDisplay?(sessionId: string, startedAt?: number): Promise<string | undefined>;
  saveContextDisplay?(sessionId: string, epoch: string, snapshot: import("@lxe/protocol").ContextDisplaySnapshot): Promise<void>;
  patchSessionState(sessionId: string, patch: JsonObject): Promise<void>;
  recordTurn(sessionId: string, metrics: RuntimeTurnUsageRecord): Promise<void>;
  recordMediaUsage?(record: MediaUsageRecord): void | Promise<void>;
}

export interface SystemPromptContext {
  platform: string;
  /** Explicit job source used by tool exposure and execution. */
  toolPlatform: string;
  provider: string;
  model: string;
  skillPrompt: string;
  workspace: WorkspaceContext;
  workspaceSnapshot?: WorkspaceSnapshot;
}

export interface RuntimeWorkspaceInstanceProvider {
  acquire(workspace: WorkspaceContext): Promise<WorkspaceLease>;
  disposeAll(reason: string): Promise<void>;
}

export interface ToolSchema {
  name: string;
  description: string;
  input_schema: JsonObject;
}

export interface ToolExecutionResult {
  /** Programmatic result for tools with a declared output schema. */
  structuredContent?: unknown;
  /** Display-only metadata; never included in model content. */
  image_view?: { path: string; name: string; media_type: string };
  content: JsonObject[];
  state_patch?: JsonObject;
  files?: string[];
  /** Allows a yielded tool call to remain visually running after its handler returns. */
  display_status?: ToolStepStatus;
  display_exec_id?: string;
}

export interface RuntimeEmitter {
  emit(request: EmitRequest): Promise<void>;
  desktopStream?(request: DesktopStreamBatchRequest): Promise<void>;
  typing(request: {
    session_id: string;
    turn_id: string;
    response_route_id: string;
    operation: "start" | "stop";
    emit_id: string;
  }): Promise<void>;
}

export interface TurnOutcome {
  status: "completed" | "cancelled" | "error";
  reply: string;
  input_tokens: number;
  output_tokens: number;
  tool_calls: number;
}

export interface RuntimeEventMap {
  before_turn: { readonly type: "before_turn"; readonly userInput: string };
  before_model_step: { readonly type: "before_model_step"; readonly step: number };
}

export interface RuntimeTurnEventContext {
  readonly sessionId: string;
  readonly turnId: string;
  readonly workspace: Readonly<WorkspaceContext>;
  readonly platform: string;
  readonly toolPlatform: string;
  readonly signal: AbortSignal;
}

export type RuntimeEventHandler<K extends keyof RuntimeEventMap> =
  (event: RuntimeEventMap[K], ctx: RuntimeTurnEventContext) => void | Promise<void>;

export interface AgentRuntime {
  on<K extends keyof RuntimeEventMap>(type: K, handler: RuntimeEventHandler<K>): () => void;
  start(): Promise<void>;
  stop(): Promise<void>;
  runTurn(job: AgentJob, handle: RuntimeHandle): Promise<TurnOutcome>;
}

export const objectValue = (value: JsonValue | undefined): JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
