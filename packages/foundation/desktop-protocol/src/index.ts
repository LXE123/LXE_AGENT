export * from "./manual-tools";
export * from "./team-skills";
export * from "./skill-tasks";
import type { TeamSkillsBrowserCommand, TeamSkillsBrowserState, TeamUseRequest } from "./team-skills";
export type * from "./file-preview";
import { parseManagedState, type ManagedLlmState } from "@lxe/core/managed-llm";
import { parseJsonRpcEnvelope, parseJsonRpcJson, JsonRpcError,
  type JsonRpcId, type JsonRpcSuccess, type JsonRpcFailure, type JsonRpcResponse } from "./json-rpc";
export * from "./json-rpc";
export * from "./updates";
import {
  desktopStreamBatchValidationError,
  validateAgentJob,
  validateEmitRequest,
  validateDesktopStreamBatchRequest,
  validateToolStep,
  type ToolStep,
  type AgentJob,
  type AgentSteeringMessage,
  type DesktopStreamBatchRequest,
  type EmitRequest,
  type JsonObject,
  type JsonValue,
  type SessionWorkspaceRequest,
  type WorkspaceContext,
} from "@lxe/protocol";
import {
  parseAgentDashboardRpcCall,
  parseMcpServerPresets,
  type McpServerPreset,
  type AgentDashboardRpcCall,
  type DashboardTransport,
} from "./dashboard-rpc";
import type {
  DesktopConversationEvent,
  DesktopConversationStreamEvent,
  DesktopInputAttachmentPayload,
} from "./dashboard-rpc";

export * from "./dashboard-rpc";
export * from "@lxe/protocol/session-status";
import { validateSessionStatusRequest, type SessionStatusRequest, type SessionStatusSnapshot } from "@lxe/protocol/session-status";

/** Browser draft preview only; never include this value in a sent message. */
export type DesktopDraftAttachmentPayload = DesktopInputAttachmentPayload & {
  preview_data_url?: string;
  /** Path identity for draft deduplication; never hashes or reads file contents. */
  reference_key?: string;
};

export const AGENT_PROTOCOL_VERSION = 34 as const;

/** Bounded process preview, independent of model stream sequence and wait cursors. */
export type ExecTaskSnapshotPayload = {
  revision: number;
  exec_id: string;
  session_id: string;
  origin_turn_id: string;
  status: "running" | "completed" | "failed" | "killed";
  pid: number | null;
  command: string;
  cwd: string;
  started_at: number;
  ended_at: number | null;
  duration_sec: number;
  exit_code: number | null;
  truncated: boolean;
  output_path?: string;
  output_tail: string;
};

export type CredentialSource = "local" | "cloud";

export type DesktopModelProvider = string;

export type MediaKind = "image" | "video";
export type MediaSources = Partial<Record<MediaKind, CredentialSource>>;
export const IMAGE_CREDENTIAL_PIPE = "LXE_IMAGEGEN_PIPE";
export const IMAGE_CREDENTIAL_TOKEN = "LXE_IMAGEGEN_TOKEN";
export const IMAGE_CREDENTIAL_METHOD = "credentials.image.get";
export const VIDEO_CREDENTIAL_PIPE = "LXE_VIDEOGEN_PIPE";
export const VIDEO_CREDENTIAL_TOKEN = "LXE_VIDEOGEN_TOKEN";
export const BAILIAN_CREDENTIAL_METHOD = "credentials.bailian.get";
export type DesktopProviderCapability = "chat" | "image" | "video";
export interface DesktopLocalModelProvider {
  capabilities: DesktopProviderCapability[];
  workspace_id?: string;
  provider: DesktopModelProvider;
  label: string;
  configured: boolean;
}

export type { ManagedLlmState } from "@lxe/core/managed-llm";

export interface ManagedLlmTarget {
  provider: string;
  model: string;
}

export interface ManagedLlmCredential extends ManagedLlmTarget {
  api_key: string;
  credential_revision: string;
  fetched_at: number;
  invalid_revision: string;
}

export class AgentProtocolError extends Error {
  readonly code = "AgentProtocolError";

  constructor(message: string) {
    super(message);
    this.name = "AgentProtocolError";
  }
}

export type AgentInitializePayload = {
  protocol_version: number;
  skills_root: string;
  user_skills_root: string;
  llm_config_root: string;
  data_root: string;
  legacy_workspace: WorkspaceContext;
  allowed_skill_types?: string[];
  known_skill_types?: string[];
  managed_llm_state?: ManagedLlmState;
};

export type AgentCommandPayloads = {
  initialize: AgentInitializePayload;
  sync_mcp_server_presets: { servers: McpServerPreset[] };
  update_skill_permissions: { allowed_skill_types: string[]; known_skill_types?: string[] };
  update_managed_llm_credential: {
    credential: ManagedLlmCredential | null;
    target?: ManagedLlmTarget;
    state?: ManagedLlmState;
  };
  run_turn: { job: AgentJob };
  cancel_turn: { run_id: string; reason?: "user_stop" };
  steer_turn: AgentSteeringMessage & { run_id: string; response_route_id: string; message_id: string };
  ensure_session: { request: SessionWorkspaceRequest };
  resolve_workspace_directory: { session_id: string };
  resolve_artifact: { session_id: string; artifact_id: string };
  resolve_image_view: { session_id: string; view_id: string };
  resolve_image_preview: { session_id: string; kind: "attachment" | "image_view"; id: string };
  resolve_attachment: { session_id: string; attachment_id: string };
  session_attachment_paths: { session_id: string };
  unused_attachment_paths: { candidates: { path: string; session_ids: string[] }[] };
  dashboard_call: AgentDashboardRpcCall;
  session_status: SessionStatusRequest;
  shutdown: Record<string, never>;
};

export type ConversationImagePreviewSource =
  | { source: "history"; image: JsonObject }
  | { source: "current_file"; path: string };

export type AgentCommand = keyof AgentCommandPayloads;

export type { AgentSteeringMessage } from "@lxe/protocol";

export type AgentRunTurnResult = {
  status: "completed" | "cancelled" | "error";
  reply: string;
  input_tokens: number;
  output_tokens: number;
  tool_calls: number;
  /** Steering messages the agent never consumed before the turn ended. */
  remaining_steering: AgentSteeringMessage[];
};

function steeringContentBlocks(value: unknown): JsonObject[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(block => {
    const part = objectValue(block);
    if (part?.type === "text") return typeof part.text === "string" && part.text.trim().length > 0;
    if (part?.type === "local_file") return [part.attachment_id, part.turn_id, part.path, part.media_type].every(
      field => typeof field === "string" && field.trim().length > 0);
    if (part?.type !== "image") return false;
    const source = objectValue(part.source);
    return source?.type === "base64" && typeof source.media_type === "string" && source.media_type.startsWith("image/")
      && typeof source.data === "string" && source.data.length > 0;
  })) {
    throw new AgentProtocolError("agent protocol steering.user_content_blocks is invalid");
  }
  return value;
}

export function parseAgentRunTurnResult(value: unknown): AgentRunTurnResult {
  const object = objectValue(value);
  if (!object) throw new AgentProtocolError("agent protocol run_turn result must be an object");

  const status = object.status;
  if (status !== "completed" && status !== "cancelled" && status !== "error") {
    throw new AgentProtocolError("agent protocol run_turn result.status is invalid");
  }
  if (typeof object.reply !== "string") {
    throw new AgentProtocolError("agent protocol run_turn result.reply must be a string");
  }

  const safeCounter = (name: "input_tokens" | "output_tokens" | "tool_calls"): number => {
    const counter = object[name];
    if (typeof counter !== "number" || !Number.isSafeInteger(counter) || counter < 0) {
      throw new AgentProtocolError(`agent protocol run_turn result.${name} must be a non-negative safe integer`);
    }
    return counter;
  };

  if (!Array.isArray(object.remaining_steering)) {
    throw new AgentProtocolError("agent protocol run_turn result.remaining_steering must be an array");
  }
  const remainingSteering = object.remaining_steering.map((value, index): AgentSteeringMessage => {
    const item = objectValue(value);
    if (!item) {
      throw new AgentProtocolError(
        `agent protocol run_turn result.remaining_steering[${index}] must be an object`,
      );
    }
    const blocks = steeringContentBlocks(item.user_content_blocks);
    if (typeof item.text !== "string" || (!item.text.trim() && !blocks?.length)) {
      throw new AgentProtocolError(
        `agent protocol run_turn result.remaining_steering[${index}].text must be a non-empty string`,
      );
    }
    const responseRouteId = item.response_route_id;
    const messageId = item.message_id;
    for (const [field, fieldValue] of [
      ["response_route_id", responseRouteId],
      ["message_id", messageId],
      ["client_message_id", item.client_message_id],
    ] as const) {
      if (fieldValue !== undefined && typeof fieldValue !== "string") {
        throw new AgentProtocolError(
          `agent protocol run_turn result.remaining_steering[${index}].${field} must be a string`,
        );
      }
    }
    return {
      text: item.text.trim(),
      ...(blocks?.length ? { user_content_blocks: blocks } : {}),
      ...(typeof item.client_message_id === "string" ? { client_message_id: item.client_message_id } : {}),
      ...(typeof responseRouteId === "string" ? { response_route_id: responseRouteId.trim() } : {}),
      ...(typeof messageId === "string" ? { message_id: messageId.trim() } : {}),
    };
  });

  return {
    status,
    reply: object.reply,
    input_tokens: safeCounter("input_tokens"),
    output_tokens: safeCounter("output_tokens"),
    tool_calls: safeCounter("tool_calls"),
    remaining_steering: remainingSteering,
  };
}

export type AgentRequest<C extends AgentCommand = AgentCommand> = C extends AgentCommand
  ? { jsonrpc: "2.0"; id: JsonRpcId; method: C; params: AgentCommandPayloads[C] }
  : never;
export type AgentCall = AgentRequest extends infer R
  ? R extends AgentRequest ? Omit<R, "id"> & { id?: JsonRpcId } : never : never;
export type AgentSuccessResponse = JsonRpcSuccess;
export type AgentErrorResponse = JsonRpcFailure;
export type AgentResponse = JsonRpcResponse;

export type AgentSessionChange = "title" | "messages" | "usage" | "artifacts" | "attachments" | "questions" | "permission" | "approvals";

export type AgentSessionChangedPayload = {
  changes: AgentSessionChange[];
};

export type BackgroundTaskChangedPayload = {
  tool_call_id: string;
  task: ExecTaskSnapshotPayload;
  step: ToolStep;
};

export type AgentEvent =
  | { type: "skills.changed"; payload: { revision: number } }
  | {
      type: "item.completed";
      thread_id: string;
      turn_id: string;
      payload: EmitRequest;
    }
  | {
      type: "conversation.stream.delta";
      thread_id: string;
      turn_id: string;
      payload: DesktopStreamBatchRequest;
    }
  | {
      type: "typing.changed";
      thread_id: string;
      turn_id: string;
      payload: {
        session_id: string;
        turn_id: string;
        response_route_id: string;
        operation: "start" | "stop";
        emit_id: string;
      };
    }
  | {
      type: "background_task.changed";
      thread_id: string;
      turn_id: string;
      payload: BackgroundTaskChangedPayload;
    }
  | {
      type: "managed_llm.authentication_failed";
      payload: {
        provider: string;
        model: string;
        credential_revision: string;
      };
    }
  | {
      type: "session.changed";
      thread_id: string;
      payload: AgentSessionChangedPayload;
    }
  | {
      type: "system.ready" | "system.status";
      payload: JsonObject;
    }
  | {
      type: "thread.started";
      thread_id: string;
      payload: JsonObject;
    }
  | {
      type: "turn.started" | "turn.completed" | "turn.failed";
      thread_id: string;
      turn_id: string;
      payload: JsonObject;
    };

export type AgentNotification = AgentEvent extends infer E
  ? E extends AgentEvent ? { jsonrpc: "2.0"; method: E["type"]; params: Omit<E, "type"> } : never : never;
export type AgentWireMessage = AgentCall | AgentResponse | AgentNotification;
export type AgentServerOutput = AgentResponse | AgentNotification | AgentResponse[];

export type DesktopComponentState = "stopped" | "starting" | "ready" | "error";

export type DesktopPlatform = "win32" | "darwin" | "linux";

export type DesktopLogProfile = "off" | "standard" | "diagnostic";

export type DesktopLogRetentionDays = 3 | 7 | 14 | 30;

export type DesktopLogLevel = "debug" | "info" | "warn" | "error";

export interface DesktopLoggingSinkStatus extends JsonObject {
  local_file_enabled: boolean;
  file_path: string;
  disabled_reason: "" | "disabled_by_config" | "missing_log_file" | "sink_failed";
  last_error: string;
  console_level: DesktopLogLevel;
  file_level: DesktopLogLevel;
}

export type DesktopZiniaoVersion = "v5" | "v6";
export interface DesktopZiniaoApp {
  path: string;
  version: DesktopZiniaoVersion;
}

export type DesktopCloudConnectionState =
  | "not_configured"
  | "migrating"
  | "provisioning"
  | "connecting"
  | "connected"
  | "offline"
  | "error"
  | "unsupported";

export type DesktopCloudDestination =
  | "agent_dashboard"
  | "erp_dashboard"
  | "admin_dashboard";

export type DesktopPermissionProfile = string;

export type DesktopCloudPermissionStatus =
  | "pending_verification"
  | "verified"
  | "cached"
  | "unassigned"
  | "denied"
  | "error";

export type DesktopCloudDependencyState =
  | "not_required"
  | "ready"
  | "homebrew_missing"
  | "installing_homebrew"
  | "wireguard_tools_missing"
  | "installing_wireguard_tools"
  | "error";

export function isAccountPrincipalKind(kind: string): kind is "feishu_user" | "account_user" {
  return kind === "feishu_user" || kind === "account_user";
}

export interface DesktopObservedDevice {
  server_url: string;
  id: string;
  kind: "managed_device" | "system_administrator" | "feishu_user" | "account_user";
  display_name: string;
  wireguard_ip: string;
}

export interface DesktopDeviceContextState {
  server_url: string;
  device: DesktopObservedDevice | null;
  pending_device: DesktopObservedDevice | null;
  skill_types: string[];
  server_capabilities: string[] | null;
  erp_actions: string[] | null;
}

export interface DesktopSkillType {
  id: string;
  name_zh: string;
  name_en: string;
  description: string;
  sort_order: number;
}

export interface DesktopCloudPermissionSnapshot {
  observed_device?: DesktopObservedDevice;
  server_capabilities?: string[];
  erp_actions?: string[];
  device_id: string;
  permission_schema: 1 | 2;
  permission_profile: DesktopPermissionProfile | null;
  permission_version: number;
  profile_revision: number;
  profile_labels: Record<string, string>;
  allowed_skill_types: string[];
  skill_type_catalog?: DesktopSkillType[];
  desktop_features: string[];
  verified_at: number;
}

export interface DesktopNativeCloudAccess {
  media?: MediaKind[];
  status: "pending" | "checking" | "connected" | "offline" | "denied" | "error";
  model_status: "pending" | "ready" | "cached" | "unavailable" | "upgrade_required";
  last_error: string;
  verified_at: number;
  is_admin: boolean;
}

export interface DesktopAccountProfile {
  name: string;
  role?: "member" | "admin";
  web_destinations?: DesktopCloudDestination[];
  departments: string[];
  department_sync_status: "ok" | "failed";
  offline?: boolean;
  expired?: boolean;
}

export interface DesktopCloudState {
  auth_mode?: "account" | "device";
  account_role?: "member" | "admin";
  account_web_destinations?: DesktopCloudDestination[];
  account_expired?: boolean;
  native_access?: DesktopNativeCloudAccess;
  device_context?: DesktopDeviceContextState;
  configured: boolean;
  is_admin: boolean;
  device_name: string;
  device_id: string;
  vpn_ip: string;
  connection: DesktopCloudConnectionState;
  last_error: string;
  last_checked_at: number;
  dependency_state: DesktopCloudDependencyState;
  dependency_error: string;
  permission_status: DesktopCloudPermissionStatus;
  permission_error?: string;
  permission_profile: DesktopPermissionProfile | null;
  permission_version: number;
  profile_revision: number;
  profile_labels: Record<string, string>;
  desktop_features: string[];
  skill_type_catalog?: DesktopSkillType[];
  permission_verified_at: number;
}

export interface DesktopCloudEnrollmentSelection {
  enrollment_id: string;
  file_name: string;
  expires_at: number;
}

export interface DesktopCloudActivationInput {
  enrollment_id: string;
  password: string;
}

export type DesktopDashboardDataDomain =
  | "automations"
  | "sessions"
  | "stats"
  | "channels"
  | "models"
  | "skills"
  | "tools";

export interface DesktopDashboardInvalidation {
  revision: number;
  domains: DesktopDashboardDataDomain[];
  session_ids: string[];
}

export interface DesktopHealth {
  gateway: DesktopComponentState;
  agent_cli: DesktopComponentState;
  lxeskill: DesktopComponentState;
  message: string;
  version: string;
  resource_root: string;
  data_root: string;
  workspace_root: string;
  logging: {
    desktop: DesktopLoggingSinkStatus;
    agent_cli?: DesktopLoggingSinkStatus;
  };
}

export interface DesktopSetupState {
  media_sources?: MediaSources;
  complete: boolean;
  provider: DesktopModelProvider;
  local_provider: DesktopModelProvider;
  credential_source: CredentialSource;
  managed_model_configured: boolean;
  local_model_providers: DesktopLocalModelProvider[];
  local_auth_path: string;
  local_auth_error: string;
  workspace_root: string;
  ziniao: {
    managed: boolean;
    configured: boolean;
    issues: string[];
    company: string;
    username: string;
    password_configured: boolean;
    app_version: DesktopZiniaoVersion;
    app_path: string;
    readonly app_path_missing: boolean;
    webdriver_path: string;
    readonly webdriver_default_path: string;
  };
  mabangTms: { managed: boolean; configured: boolean; issues: string[]; account: string; password_configured: boolean };
  yacang: { managed: boolean; configured: boolean; issues: string[]; mobile: string; password_configured: boolean };
  shangman: {
    managed: boolean; configured: boolean; issues: string[];
    tenant_id: string; username: string;
    password_configured: boolean;
  };
  mabang: {
    managed: boolean;
    configured: boolean;
    issues: string[];
    account: string;
    password_configured: boolean;
  };
  feishu: {
    managed: boolean;
    configured: boolean;
    issues: string[];
    app_id: string;
    app_secret_configured: boolean;
  };
  logging: {
    profile: DesktopLogProfile;
    retention_days: DesktopLogRetentionDays;
    directory: string;
  };
}

export type DesktopZiniaoSetupInput =
  | { action: "clear" }
  | {
      action: "save";
      company: string;
      username: string;
      password?: string;
      app_version: DesktopZiniaoVersion;
      app_path: string;
      webdriver_path?: string;
    };

export type DesktopMabangTmsSetupInput =
  | { action: "clear" }
  | { action: "save"; account: string; password?: string };

export type DesktopYacangSetupInput =
  | { action: "clear" }
  | { action: "save"; mobile: string; password?: string };

export type DesktopShangmanSetupInput =
  | { action: "clear" }
  | { action: "save"; tenant_id: string; username: string; password?: string };

export type DesktopMabangSetupInput =
  | { action: "clear" }
  | { action: "save"; account: string; password?: string };

export type DesktopFeishuSetupInput =
  | { action: "clear" }
  | { action: "save"; app_id: string; app_secret?: string };

export interface DesktopSetupInput {
  workspace_root: string;
  ziniao?: DesktopZiniaoSetupInput;
  mabangTms?: DesktopMabangTmsSetupInput;
  yacang?: DesktopYacangSetupInput;
  shangman?: DesktopShangmanSetupInput;
  mabang?: DesktopMabangSetupInput;
  feishu?: DesktopFeishuSetupInput;
  logging?: {
    profile: DesktopLogProfile;
    retention_days: DesktopLogRetentionDays;
  };
}

export interface DesktopLocalModelCredentialInput {
  workspace_id?: string;
  provider: DesktopModelProvider;
  api_key: string;
}

export type DesktopSyntheticPerformerSourceKind = "files" | "folder";

export interface DesktopSyntheticPerformerSourceSelection {
  selection_id: string;
  kind: DesktopSyntheticPerformerSourceKind;
  display_path: string;
  selected_count: number;
}

export interface DesktopSyntheticPerformerOutputSelection {
  output_id: string;
  display_path: string;
}

export type DesktopSyntheticPerformerScanStatus =
  | "needs_tag"
  | "already_tagged"
  | "unsupported"
  | "failed";

export type DesktopSyntheticPerformerApplyStatus = "tagged" | "copied" | "failed";

export interface DesktopSyntheticPerformerItem {
  name: string;
  relative_path: string;
  media_type: "image" | "video";
  status: DesktopSyntheticPerformerScanStatus | DesktopSyntheticPerformerApplyStatus;
  size_bytes: number;
  error?: string;
}

export type DesktopSyntheticPerformerTaskInput =
  | {
      action: "scan";
      selection_id: string;
      recursive: boolean;
    }
  | {
      action: "apply";
      selection_id: string;
      output_id: string;
      recursive: boolean;
    };

export interface DesktopSyntheticPerformerTask {
  task_id: string;
  action: "scan" | "apply";
  state: "queued" | "running" | "completed" | "cancelled" | "failed";
  stage: "idle" | "scan" | "apply" | "verify" | "done";
  processed: number;
  total: number;
  current_file: string;
  selection_id: string;
  recursive: boolean;
  items: DesktopSyntheticPerformerItem[];
  counts: Record<string, number>;
  error: string;
}

/** One stored generation of a long-lived user asset. */
export interface DesktopInputAssetVersion {
  file_name: string;
  path: string;
  size_bytes: number;
  updated_at: string;
}

export interface DesktopInputAssetSlot {
  slot: string;
  management: "command" | "desktop";
  manifest_revision: string | null;
  current_error?: string;
  previous_error?: string;
  manifest_error?: string;
  display_name: string;
  used_by: string[];
  holds: string;
  directory: string;
  /** The version commands use when the field is omitted; null when never filled. */
  current: DesktopInputAssetVersion | null;
  /** Retained rollback copy. Shown to the user, never to the model. */
  previous: DesktopInputAssetVersion | null;
}

export type DesktopLogisticsProviderId = "wesa" | "feiwo" | "yuntuo" | "tiantai" | "jiufang";
export interface DesktopLogisticsProfileInput {
  profile_id?: string;
  display_name: string;
  provider_id: DesktopLogisticsProviderId;
  enabled: boolean;
  /** Legacy company metadata. No longer a configuration input or login identity. */
  account_name?: string | null;
  login_username?: string | null;
  /** Omitted: keep saved password. Null: clear it. String: replace it. Write-only. */
  password?: string | null;
}
export interface DesktopLogisticsProfile extends Omit<DesktopLogisticsProfileInput, "password"> {
  profile_id: string;
  account_name: string | null;
  login_username: string | null;
  password_configured: boolean;
  created_at: string;
  updated_at: string;
}
export interface DesktopLogisticsProviderSpec {
  provider_id: DesktopLogisticsProviderId;
  label: string;
  transport: "account_browser" | "public_http";
  /** Query adapter needs current-page company verification, not a settings field. */
  requires_account_name: boolean;
}
export interface DesktopLogisticsSettingsState {
  schema_version: 3;
  revision: number;
  profiles: DesktopLogisticsProfile[];
  providers: DesktopLogisticsProviderSpec[];
}

export interface DesktopAmazonV2Settings {
  peak_boost_enabled: boolean;
  peak_boost_days: number | null;
}

export interface DesktopUsageBalance {
  status: "ready" | "error" | "unconfigured";
  source: CredentialSource | null;
  balances: Array<{ currency: "CNY" | "USD"; total_balance: string }>;
  updated_at: number | null;
  error: string | null;
}

export interface WorkspaceApplication { id: string; name: string; icon: string | null }

export type { DesktopTitlebarAction, DesktopTitlebarMenuRequest } from "./titlebar";
export type ConversationFileLinkRef = Extract<import("./file-preview").SessionFileRef, { path: string }>;
export type ConversationLinkMenuRequest = { language: "zh" | "en"; x: number; y: number; selection?: "copy" | "copy-and-quote" } & (
  | { kind: "message"; copyMessage: boolean; fork: boolean }
  | { kind: "web"; url: string; copyMessage: boolean; fork: boolean }
  | { kind: "file"; ref: ConversationFileLinkRef }
);
export type ConversationLinkMenuAction = "sidebar" | "preview" | "copy-message" | "copy-selection" | "quote-selection" | "fork" | null;

export interface LxeDesktopBridge {
  tools?: import("./manual-tools").ManualToolsBridge;
  files: import("./file-preview").DesktopFilesBridge;
  dashboard: DashboardTransport;
  desktop: {
    readonly platform: DesktopPlatform;
    showTitlebarMenu?(request: import("./titlebar").DesktopTitlebarMenuRequest): Promise<import("./titlebar").DesktopTitlebarAction>;
    showConversationLinkMenu?(request: ConversationLinkMenuRequest): Promise<ConversationLinkMenuAction>;
    getUpdateState?(): Promise<import("./updates").DesktopUpdateState>;
    checkForUpdate?(): Promise<import("./updates").DesktopUpdateState>;
    downloadUpdate?(target: import("./updates").DesktopUpdateIdentity): Promise<import("./updates").DesktopUpdateState>;
    installUpdate?(target: import("./updates").DesktopUpdateIdentity): Promise<import("./updates").DesktopUpdateState>;
    selectWorkspace(): Promise<string | null>;
    getWorkspaceApplications(input?: { refresh?: boolean }): Promise<WorkspaceApplication[]>;
    openWorkspace(directory: string, applicationId?: string): Promise<void>;
    detectZiniaoApps(): Promise<DesktopZiniaoApp[]>;
    selectZiniaoApp(): Promise<string | null>;
    selectZiniaoWebDriverDirectory(): Promise<string | null>;
    selectCloudEnrollment(): Promise<DesktopCloudEnrollmentSelection | null>;
    activateCloudEnrollment(input: DesktopCloudActivationInput): Promise<DesktopCloudState>;
    prepareCloudDependencies(): Promise<DesktopCloudState>;
    getAccount(): Promise<DesktopAccountProfile | null>;
    signInAccount(): Promise<DesktopAccountProfile>;
    cancelAccountLogin(): Promise<void>;
    signOutAccount(): Promise<void>;
    getCloudState(): Promise<DesktopCloudState>;
    retryCloudConnection(): Promise<DesktopCloudState>;
    clearCloudModelCache(): Promise<DesktopCloudState>;
  refreshCloudContext(): Promise<DesktopCloudState>;
    confirmCloudDevice(): Promise<DesktopCloudState>;
    openCloudDestination(destination: DesktopCloudDestination): Promise<void>;
    openLogsDirectory(): Promise<void>;
    /** Apply the selected theme to native chrome and embedded web content. */
    applyAppearance(appearance: "system" | "light" | "dark"): Promise<void>;
    getHealth(): Promise<DesktopHealth>;
    restartAgent(): Promise<DesktopHealth>;
    getSetupState(): Promise<DesktopSetupState>;
    getUsageBalance(): Promise<DesktopUsageBalance>;
    saveSetup(input: DesktopSetupInput): Promise<DesktopSetupState>;
    selectMediaSource(kind: MediaKind, source: CredentialSource): Promise<DesktopSetupState>;
    saveLocalModelCredential(input: DesktopLocalModelCredentialInput): Promise<DesktopSetupState>;
    deleteLocalModelCredential(provider: DesktopModelProvider): Promise<DesktopSetupState>;
    selectSyntheticPerformerSources(
      kind: DesktopSyntheticPerformerSourceKind,
    ): Promise<DesktopSyntheticPerformerSourceSelection | null>;
    selectSyntheticPerformerOutput(): Promise<DesktopSyntheticPerformerOutputSelection | null>;
    selectConversationFiles(options?: { extensions?: string[]; multiple?: boolean }): Promise<DesktopInputAttachmentPayload[]>;
    stageDroppedConversationFiles(files: File[]): Promise<DesktopInputAttachmentPayload[]>;
    stagePastedConversationText(text: string, name: string): Promise<DesktopDraftAttachmentPayload>;
    stagePastedConversationFiles(files: File[]): Promise<DesktopDraftAttachmentPayload[]>;
    previewDraftConversationFile(attachmentId: string, variant?: "thumbnail" | "expanded"): Promise<{ data_url: string }>;
    discardConversationFiles(attachmentIds: string[]): Promise<void>;
    startSyntheticPerformerTask(
      input: DesktopSyntheticPerformerTaskInput,
    ): Promise<DesktopSyntheticPerformerTask>;
    getSyntheticPerformerTask(): Promise<DesktopSyntheticPerformerTask | null>;
    cancelSyntheticPerformerTask(taskId: string): Promise<DesktopSyntheticPerformerTask | null>;
    openSyntheticPerformerOutput(taskId: string): Promise<void>;
    listInputAssets(): Promise<DesktopInputAssetSlot[]>;
    revealInputAssetSlot(slot: string): Promise<void>;
    getLogisticsSettings(): Promise<DesktopLogisticsSettingsState>;
    saveLogisticsProfile(input: DesktopLogisticsProfileInput, expectedRevision: number): Promise<DesktopLogisticsSettingsState>;
    deleteLogisticsProfile(profileId: string, expectedRevision: number): Promise<DesktopLogisticsSettingsState>;
    teamSkillsBrowser(mountSrc: string, command: TeamSkillsBrowserCommand): Promise<TeamSkillsBrowserState | null>;
    teamSkillsView(action: "show" | "hide" | "retry"): Promise<string | null>;
    /** Acknowledge task navigation or draft creation, reporting the actual failure if any. */
    teamSkillUseResult(requestId: string, error?: string): Promise<void>;
    getAmazonV2Settings(): Promise<DesktopAmazonV2Settings>;
    saveAmazonV2Settings(input: DesktopAmazonV2Settings): Promise<DesktopAmazonV2Settings>;
    onSyntheticPerformerTaskChanged(
      listener: (task: DesktopSyntheticPerformerTask) => void,
    ): () => void;
    onCloudStateChanged(listener: (state: DesktopCloudState) => void): () => void;
    onConversationEvent(listener: (event: DesktopConversationEvent) => void): () => void;
    onSessionStatus(listener: (snapshot: SessionStatusSnapshot) => void): () => void;
    onConversationStreamEvent(listener: (event: DesktopConversationStreamEvent) => void): () => void;
    onExecUpdate(listener: (update: BackgroundTaskChangedPayload) => void): () => void;
    onDashboardInvalidated(listener: (invalidation: DesktopDashboardInvalidation) => void): () => void;
    /** Open a local task form or conversation for an installed team skill. */
    onTeamSkillUse(listener: (request: TeamUseRequest) => void): () => void;
    onStatusChanged(listener: (health: DesktopHealth) => void): () => void;
  };
}

const objectValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;

const agentCommands = new Set<AgentCommand>([
  "initialize",
  "sync_mcp_server_presets",
  "update_skill_permissions",
  "update_managed_llm_credential",
  "run_turn",
  "cancel_turn",
  "steer_turn",
  "ensure_session",
  "resolve_workspace_directory",
  "resolve_artifact",
  "resolve_image_view",
  "resolve_image_preview",
  "resolve_attachment",
  "session_attachment_paths",
  "unused_attachment_paths",
  "dashboard_call",
  "session_status",
  "shutdown",
]);
const agentEventTypes = new Set<AgentEvent["type"]>([
  "skills.changed",
  "item.completed",
  "conversation.stream.delta",
  "typing.changed",
  "background_task.changed",
  "managed_llm.authentication_failed",
  "session.changed",
  "system.ready",
  "system.status",
  "thread.started",
  "turn.started",
  "turn.completed",
  "turn.failed",
]);

const isAgentCommand = (value: string): value is AgentCommand =>
  agentCommands.has(value as AgentCommand);

const validateRequestPayload = (command: AgentCommand, payload: Record<string, unknown>): void => {
  const requireText = (name: string): void => {
    if (typeof payload[name] !== "string" || !payload[name].trim()) {
      throw new Error(`agent protocol ${command}.${name} must be a non-empty string`);
    }
  };
  const requireObject = (name: string): void => {
    if (!objectValue(payload[name])) throw new Error(`agent protocol ${command}.${name} must be an object`);
  };
  const requireStringArray = (name: string): void => {
    const values = payload[name];
    if (!Array.isArray(values) || values.some(value => typeof value !== "string")) {
      throw new Error(`agent protocol ${command}.${name} must be a string array`);
    }
  };
  const requireWorkspace = (value: unknown, field: string): void => {
    const workspace = objectValue(value);
    if (!workspace) throw new Error(`agent protocol ${field} must be an object`);
    const unsupported = Object.keys(workspace).filter((name) => name !== "directory" && name !== "worktree");
    if (unsupported.length > 0) {
      throw new Error(`agent protocol ${field} has unsupported fields: ${unsupported.join(", ")}`);
    }
    for (const name of ["directory", "worktree"]) {
      if (typeof workspace[name] !== "string" || !String(workspace[name]).trim()) {
        throw new Error(`agent protocol ${field}.${name} must be a non-empty string`);
      }
    }
  };
  switch (command) {
    case "sync_mcp_server_presets":
      if (Object.keys(payload).some(key => key !== "servers")) {
        throw new Error("agent protocol sync_mcp_server_presets has unsupported fields");
      }
      payload.servers = parseMcpServerPresets(payload.servers);
      break;
    case "initialize":
      if (!Number.isSafeInteger(payload.protocol_version)) {
        throw new Error("agent protocol initialize.protocol_version must be an integer");
      }
      requireText("skills_root");
      requireText("user_skills_root");
      requireText("llm_config_root");
      requireText("data_root");
      requireWorkspace(payload.legacy_workspace, "initialize.legacy_workspace");
      if (payload.managed_llm_state !== undefined) parseManagedState(payload.managed_llm_state);
      if (payload.allowed_skill_types !== undefined) requireStringArray("allowed_skill_types");
      if (payload.known_skill_types !== undefined) requireStringArray("known_skill_types");
      break;
    case "update_skill_permissions":
      requireStringArray("allowed_skill_types");
      if (payload.known_skill_types !== undefined) requireStringArray("known_skill_types");
      break;
    case "update_managed_llm_credential": {
      if (payload.state !== undefined) parseManagedState(payload.state);
      if (payload.target !== undefined) {
        const target = objectValue(payload.target);
        if (!target
          || typeof target.provider !== "string"
          || !/^[a-z][a-z0-9_-]{0,63}$/u.test(target.provider)
          || typeof target.model !== "string"
          || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u.test(target.model)) {
          throw new Error("agent protocol update_managed_llm_credential.target is invalid");
        }
      }
      if (payload.credential === null) break;
      const credential = objectValue(payload.credential);
      if (!credential
        || typeof credential.provider !== "string"
        || !/^[a-z][a-z0-9_-]{0,63}$/u.test(credential.provider)
        || typeof credential.model !== "string"
        || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u.test(credential.model)
        || typeof credential.api_key !== "string"
        || !credential.api_key.trim()
        || credential.api_key.length > 4_096
        || typeof credential.credential_revision !== "string"
        || !/^[a-f0-9]{64}$/u.test(credential.credential_revision)
        || typeof credential.fetched_at !== "number"
        || !Number.isSafeInteger(credential.fetched_at)
        || credential.fetched_at <= 0
        || typeof credential.invalid_revision !== "string"
        || (credential.invalid_revision !== ""
          && !/^[a-f0-9]{64}$/u.test(credential.invalid_revision))) {
        throw new Error("agent protocol update_managed_llm_credential.credential is invalid");
      }
      break;
    }
    case "run_turn":
      requireObject("job");
      if (!validateAgentJob(payload.job)) throw new Error("agent protocol run_turn.job is invalid");
      break;
    case "cancel_turn":
      requireText("run_id");
      if (payload.reason !== undefined && payload.reason !== "user_stop") throw new Error("agent protocol cancel_turn.reason is invalid");
      break;
    case "steer_turn": {
      for (const name of ["run_id", "response_route_id", "message_id"]) requireText(name);
      const blocks = steeringContentBlocks(payload.user_content_blocks);
      if (typeof payload.text !== "string" || (!payload.text.trim() && !blocks?.length)) requireText("text");
      if (payload.client_message_id !== undefined) requireText("client_message_id");
      break;
    }
    case "ensure_session":
      requireObject("request");
      requireWorkspace(objectValue(payload.request)?.workspace, `${command}.request.workspace`);
      break;
    case "resolve_workspace_directory":
      requireText("session_id");
      break;
    case "resolve_artifact":
      requireText("session_id");
      requireText("artifact_id");
      break;
    case "resolve_image_preview":
      requireText("session_id");
      requireText("id");
      if (payload.kind !== "attachment" && payload.kind !== "image_view") throw new Error("resolve_image_preview.kind must be attachment or image_view");
      break;
    case "resolve_image_view":
      requireText("session_id");
      requireText("view_id");
      break;
    case "resolve_attachment":
      requireText("session_id");
      requireText("attachment_id");
      break;
    case "session_attachment_paths":
      requireText("session_id");
      break;
    case "unused_attachment_paths":
      if (!Array.isArray(payload.candidates) || payload.candidates.length > 128 || !payload.candidates.every(value => {
        const candidate = objectValue(value);
        return typeof candidate?.path === "string" && candidate.path.length > 0 && Array.isArray(candidate.session_ids)
          && candidate.session_ids.every(id => typeof id === "string" && id.length > 0);
      })) throw new Error("unused_attachment_paths requires up to 128 paths with originating session IDs");
      break;
    case "dashboard_call":
      parseAgentDashboardRpcCall(payload);
      break;
    case "session_status":
      validateSessionStatusRequest(payload);
      break;
    case "shutdown":
      break;
  }
};

export function parseAgentCall(value: unknown): AgentCall {
  const message = parseJsonRpcEnvelope(value);
  if (!("method" in message)) throw new JsonRpcError(-32600, "agent-cli accepts calls only");
  if (!isAgentCommand(message.method)) throw new JsonRpcError(-32601, `Unknown method: ${message.method}`);
  const params = "params" in message ? message.params : {};
  try {
    const object = objectValue(params);
    if (!object) throw new Error(`agent protocol ${message.method}.params must be an object`);
    validateRequestPayload(message.method, object);
    return { ...message, params: message.method === "dashboard_call" ? parseAgentDashboardRpcCall(object) : object } as AgentCall;
  } catch (cause) {
    throw new JsonRpcError(-32602, cause instanceof Error ? cause.message : String(cause));
  }
}

export function encodeAgentEvent(event: AgentEvent): AgentNotification {
  const { type, ...params } = event;
  return { jsonrpc: "2.0", method: type, params } as AgentNotification;
}

export function decodeAgentEvent(notification: AgentNotification): AgentEvent {
  const object = { ...notification.params, type: notification.method } as Record<string, unknown>;
  if (!agentEventTypes.has(object.type as AgentEvent["type"]) || !objectValue(object.payload)) {
    throw new JsonRpcError(-32602, "Unknown or malformed agent notification");
  }
  if (object.type === "skills.changed") {
    const payload = object.payload as Record<string, unknown>;
    if (!Number.isSafeInteger(payload.revision) || Number(payload.revision) < 1) {
      throw new JsonRpcError(-32602, "skills.changed.revision must be a positive integer");
    }
  }
  const scoped = ["item.completed", "conversation.stream.delta", "typing.changed", "background_task.changed", "thread.started", "turn.started", "turn.completed", "turn.failed", "session.changed"];
  if (scoped.includes(String(object.type))) {
    for (const field of object.type === "thread.started" || object.type === "session.changed" ? ["thread_id"] : ["thread_id", "turn_id"]) {
      if (typeof object[field] !== "string" || !String(object[field]).trim()) {
        throw new JsonRpcError(-32602, `agent protocol ${object.type}.${field} must be a non-empty string`);
      }
    }
  }
  if (object.type === "item.completed" || object.type === "typing.changed") {
    const payload = objectValue(object.payload)!;
    if (object.type === "item.completed" && !validateEmitRequest(payload)) {
      throw new JsonRpcError(-32602, "agent protocol item.completed payload is invalid: " +
        (validateEmitRequest.errors ?? []).map((error) => `${error.instancePath}: ${error.message}`).join("; "));
    }
    if (object.type === "typing.changed" && (
      !("operation" in payload) || !["start", "stop"].includes(String(payload.operation)) ||
      ["response_route_id", "emit_id"].some((field) => typeof payload[field] !== "string" || !String(payload[field]).trim())
    )) throw new JsonRpcError(-32602, "agent protocol typing.changed payload is invalid");
    if (payload.session_id !== object.thread_id || payload.turn_id !== object.turn_id) {
      throw new JsonRpcError(-32602, `agent protocol ${object.type} envelope does not match payload`);
    }
  }
    if (object.type === "session.changed") {
      if (typeof object.thread_id !== "string" || !object.thread_id.trim()) {
        throw new Error("agent protocol session.changed.thread_id must be a non-empty string");
      }
      const payload = objectValue(object.payload)!;
      const unsupported = Object.keys(payload).filter((name) => name !== "changes");
      if (unsupported.length > 0) {
        throw new Error(`agent protocol session.changed payload has unsupported fields: ${unsupported.join(", ")}`);
      }
      if (!Array.isArray(payload.changes) || payload.changes.length === 0) {
        throw new Error("agent protocol session.changed.changes must be a non-empty array");
      }
      const changes = [...new Set(payload.changes)];
      if (changes.some((change) => change !== "title" && change !== "messages" && change !== "usage"
        && change !== "artifacts" && change !== "attachments" && change !== "questions" && change !== "permission" && change !== "approvals")) {
        throw new Error("agent protocol session.changed.changes contains an unsupported change type");
      }
      payload.changes = changes;
    }
    if (object.type === "managed_llm.authentication_failed") {
      const payload = objectValue(object.payload)!;
      const unsupported = Object.keys(payload).filter((name) =>
        name !== "provider" && name !== "model" && name !== "credential_revision");
      if (unsupported.length > 0
        || typeof payload.provider !== "string"
        || !/^[a-z][a-z0-9_-]{0,63}$/u.test(payload.provider)
        || typeof payload.model !== "string"
        || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u.test(payload.model)
        || typeof payload.credential_revision !== "string"
        || !/^[a-f0-9]{64}$/u.test(payload.credential_revision)) {
        throw new Error("agent protocol managed LLM authentication event is invalid");
      }
    }
    if (object.type === "background_task.changed") {
      if (typeof object.thread_id !== "string" || !object.thread_id.trim()
        || typeof object.turn_id !== "string" || !object.turn_id.trim()) {
        throw new Error("agent protocol background_task.changed identifiers must be non-empty strings");
      }
      const payload = objectValue(object.payload)!;
      const task = objectValue(payload.task);
      const status = task?.status;
      const payloadFields = Object.keys(payload).filter((name) => !["tool_call_id", "task", "step"].includes(name));
      const taskFields = task ? Object.keys(task).filter((name) => ![
        "exec_id", "session_id", "origin_turn_id", "status", "pid", "command", "cwd", "started_at",
        "ended_at", "duration_sec", "exit_code", "truncated", "output_path", "output_tail", "revision",
      ].includes(name)) : [];
      if (payloadFields.length > 0 || taskFields.length > 0
        || typeof payload.tool_call_id !== "string" || !payload.tool_call_id.trim()
        || !task
        || typeof task.exec_id !== "string" || !task.exec_id.trim()
        || task.session_id !== object.thread_id
        || task.origin_turn_id !== object.turn_id
        || !["running", "completed", "failed", "killed"].includes(String(status))
        || !Number.isSafeInteger(task.revision) || Number(task.revision) < 0
        || !validateToolStep(payload.step) || payload.step.id !== payload.tool_call_id
        || payload.step.name !== "exec"
        || payload.step.status !== (status === "running" ? "running" : status === "completed" ? "success" : "error")
        || (task.pid !== null && (typeof task.pid !== "number" || !Number.isSafeInteger(task.pid) || task.pid <= 0))
        || typeof task.command !== "string" || typeof task.cwd !== "string"
        || typeof task.started_at !== "number" || !Number.isFinite(task.started_at)
        || (task.ended_at !== null && (typeof task.ended_at !== "number" || !Number.isFinite(task.ended_at)))
        || typeof task.duration_sec !== "number" || !Number.isFinite(task.duration_sec) || task.duration_sec < 0
        || (task.exit_code !== null && (typeof task.exit_code !== "number" || !Number.isSafeInteger(task.exit_code)))
        || typeof task.truncated !== "boolean"
        || (task.output_path !== undefined && typeof task.output_path !== "string")
        || typeof task.output_tail !== "string") {
        throw new Error("agent protocol background_task.changed payload is invalid");
      }
    }
    if (object.type === "conversation.stream.delta") {
      if (typeof object.thread_id !== "string" || !object.thread_id.trim()
        || typeof object.turn_id !== "string" || !object.turn_id.trim()) {
        throw new Error("agent protocol conversation.stream.delta identifiers must be non-empty strings");
      }
      const payload = objectValue(object.payload)!;
      if (!validateDesktopStreamBatchRequest(payload)) {
        throw new Error(
          `agent protocol conversation.stream.delta payload is invalid: ${desktopStreamBatchValidationError(payload)}`,
        );
      }
      if (payload.session_id !== object.thread_id || payload.turn_id !== object.turn_id) {
        throw new Error("agent protocol conversation.stream.delta envelope does not match payload");
      }
    }
  return object as AgentEvent;
}

export function parseAgentWireValue(value: unknown): AgentWireMessage {
  const message = parseJsonRpcEnvelope(value);
  if (!("method" in message)) return message;
  if (!("id" in message) && agentEventTypes.has(message.method as AgentEvent["type"])) {
    const notification = message as AgentNotification;
    decodeAgentEvent(notification);
    return notification;
  }
  return parseAgentCall(message);
}

export function parseAgentWireMessage(line: string): AgentWireMessage {
  return parseAgentWireValue(parseJsonRpcJson(line));
}

export function isAgentResponse(message: AgentWireMessage): message is AgentResponse {
  return "result" in message || "error" in message;
}

export function isAgentEvent(message: AgentWireMessage): message is AgentNotification {
  return "method" in message && !("id" in message) && agentEventTypes.has(message.method as AgentEvent["type"]);
}

export * from "./composer-references";

export * from "./automations";
export * from "./desktop-mcp";
