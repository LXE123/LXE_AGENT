/** Generated from protocol/schemas. DO NOT EDIT. Run bun run protocol:generate.
 * Schema SHA-256: ffb00755738a522bbb1969bf8f5175af5db6ce33f6c50b7a1e55448573465faa
 */

export type ProtocolContracts =
  AgentJob | EmitRequest | DesktopStreamBatchRequest | ConversationTurnMeta;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonPrimitive = boolean | number | string | null;
export type AgentDiagnostic = {
  type: "operation_failure";
  provider: string;
  operation: string;
  stage: string;
  error_name: string;
  observed_error: string;
  redacted: boolean;
  truncated: boolean;
  cause_known: boolean;
  verified_reason?: string;
  mapping_id?: string;
  http_status?: number;
  provider_code?: number | string;
  provider_subcode?: number | string;
  log_id?: string;
  endpoint?: string;
};
export type EmitRequest = {
  session_id: string;
  turn_id: string;
  response_route_id: string;
  content: string;
  thinking: string;
  redacted_thinking_count: number;
  thinking_elapsed_ms: number;
  tool_pending: boolean;
  tool_elapsed_ms: number;
  tool_steps: ToolStep[];
  process_parts?: TurnProcessPart[];
  files: string[];
  emit_kind: "final" | "tool" | "progress" | "stream";
  emit_id: string;
  stream_type: string;
  state: string;
  seq: number;
  display_metrics?: DisplayMetrics;
} & (
  | {
      display_metrics: DisplayMetrics;
      process_parts: TurnProcessPart[];
      stream_type: "final_answer";
      state: "delta" | "final" | "error";
      seq: number;
      emit_kind: "stream";
    }
  | {
      display_metrics?: never;
      process_parts?: never;
      stream_type: "";
      state: "";
      seq: 0;
      emit_kind: "final" | "tool" | "progress";
    }
);
export type ToolStepStatus = "running" | "success" | "error";
export type TurnProcessPart =
  | {
      type: "thinking";
      part_id: string;
      sequence: number;
      status: "streaming" | "completed" | "error";
      text: string;
      redacted_count: number;
    }
  | {
      type: "text";
      part_id: string;
      sequence: number;
      status: "streaming" | "completed" | "error";
      presentation: "process" | "final";
      text: string;
    }
  | {
      type: "tool";
      part_id: string;
      sequence: number;
      tool_step: ToolStep;
    };
export type TurnDisplayStatus = "running" | "completed" | "error" | "cancelled";
export type TurnDisplayPhase =
  | "preparing_context"
  | "compacting_context"
  | "waiting_model"
  | "thinking"
  | "running_tool"
  | "generating_answer";
export type DesktopStreamMutation =
  | {
      kind: "item_upsert";
      item: ConversationItem;
    }
  | {
      kind: "item_delta";
      item_id: string;
      field: "text";
      delta: string;
      revision: number;
    }
  | {
      kind: "turn_updated";
      state: "delta" | "final" | "error";
      display_metrics: DisplayMetrics;
      revision: number;
      persisted_revision?: number;
    };
export type ConversationItem =
  | {
      kind: "user";
      id: string;
      display_group_id: string;
      turn_id?: string;
      /**
       * Epoch milliseconds.
       */
      created_at: number;
      revision: number;
      client_message_id?: string;
      message_id?: string;
      steering?: boolean;
      text: string;
      attachments?: DesktopInputAttachmentPayload[];
    }
  | {
      kind: "thinking";
      id: string;
      display_group_id: string;
      turn_id?: string;
      /**
       * Epoch milliseconds.
       */
      created_at: number;
      revision: number;
      text: string;
      redacted_count: number;
      status: "streaming" | "completed" | "error";
    }
  | {
      kind: "text";
      id: string;
      display_group_id: string;
      turn_id?: string;
      /**
       * Epoch milliseconds.
       */
      created_at: number;
      revision: number;
      text: string;
      presentation: "process" | "final";
      status: "streaming" | "completed" | "error";
    }
  | {
      kind: "tool";
      id: string;
      display_group_id: string;
      turn_id?: string;
      /**
       * Epoch milliseconds.
       */
      created_at: number;
      revision: number;
      call_id: string;
      tool: ToolStep;
    }
  | {
      kind: "compaction";
      id: string;
      display_group_id: string;
      turn_id?: string;
      /**
       * Epoch milliseconds.
       */
      created_at: number;
      revision: number;
      compacted_count?: number;
    }
  | {
      kind: "error";
      id: string;
      display_group_id: string;
      turn_id?: string;
      /**
       * Epoch milliseconds.
       */
      created_at: number;
      revision: number;
      message: string;
    };

export type AgentJob = {
  job_id: string;
  session_id: string;
  session_key: string;
  response_route_id: string;
  /**
   * Request live updates for this route. Omit for final-only delivery.
   */
  response_stream?: {
    tool_use_mode: "off" | "on" | "full";
  };
  user_id: string;
  conversation_id: string;
  is_group: boolean;
  message_id: string;
  user_input: string;
  job_kind: "turn";
  sender_nick: string;
  workspace: WorkspaceContext;
  source: JsonObject;
  raw_data: JsonObject;
  user_content_blocks: JsonObject[];
  /**
   * @maxItems 16
   */
  diagnostics: AgentDiagnostic[];
};
export type WorkspaceContext = {
  directory: string;
  worktree: string;
};
export type JsonObject = {
  [k: string]: JsonValue;
};
export type ToolStep = {
  id: string;
  name: string;
  title: string;
  detail: string;
  input_block?: ToolDisplayBlock;
  icon_token: string;
  status: ToolStepStatus;
  duration_ms: number;
  result_block?: ToolDisplayBlock;
  error_block?: ToolDisplayBlock;
  image_view?: {
    view_id: string;
    name: string;
    media_type: string;
  };
};
export type ToolDisplayBlock = {
  language: "json" | "text";
  content: string;
};
export type DisplayMetrics = {
  status: TurnDisplayStatus;
  phase: TurnDisplayPhase;
  elapsed_ms: number;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  context_tokens: number;
  context_breakdown?: ContextBreakdown;
  context_source?: "estimated" | "usage_calibrated";
  context_window_tokens: number;
};
export type ContextBreakdown = {
  builtin_tools: number;
  system_prompt: number;
  mcp_tools: number;
  workspace_instructions: number;
  skills: number;
  mcp_directory: number;
  messages: number;
  tool_results: number;
  reserved: number;
};
export type DesktopStreamBatchRequest = {
  session_id: string;
  turn_id: string;
  response_route_id: string;
  emit_id: string;
  seq: number;
  /**
   * @minItems 1
   */
  mutations: DesktopStreamMutation[];
};
export type DesktopInputAttachmentPayload = {
  attachment_id: string;
  name: string;
  size_bytes: number;
  media_type: string;
};
export type ConversationTurnMeta = {
  turn_id: string;
  status: "queued" | "running" | "stopping" | "completed" | "cancelled" | "error" | null;
  phase?: TurnDisplayPhase;
  /**
   * Epoch milliseconds.
   */
  started_at?: number;
  elapsed_ms: number | null;
  forkable?: boolean;
  artifacts: SessionArtifactPayload[];
  revision: number;
  persisted_revision?: number;
};
export type SessionArtifactPayload = {
  artifact_id: string;
  turn_id: string;
  tool_call_id: string;
  name: string;
};
