import type { JsonObject } from "@lxe/protocol";
import type { ToolExposure } from "../registry";
import type { MediaUsage } from "@lxe/protocol/media-usage";

/** "host" is only available through an injected transport, never through user configuration. */
export type McpTransportKind = "stdio" | "streamable-http" | "host";
export type McpProtocolMode = "auto" | "legacy" | "2026-07-28";

export interface McpOAuthSettings {
  clientId?: string;
  clientSecret?: string;
  callbackPort?: number;
  clientName?: string;
  clientRegistration?: "dcr";
}

export interface McpServerConfig {
  name: string;
  /** Supplied only by the host, never loaded from user MCP configuration. */
  callerMetadataKey?: string;
  /** Host-owned local service. Receives call policy and may publish workspace file artifacts. */
  workspaceArtifacts?: boolean;
  /** Only set by the host for a managed service, never read from user JSON. */
  mediaUsageKind?: MediaUsage["kind"];
  platforms?: readonly string[];
  enabled: boolean;
  shared?: boolean;
  transport: McpTransportKind;
  protocolMode?: McpProtocolMode;
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  url: string;
  headers: Record<string, string>;
  envHeaders: Record<string, string>;
  bearerTokenEnvVar: string;
  oauth?: McpOAuthSettings;
  connectorId: string;
  connectorName: string;
  connectorDescription: string;
  startupTimeoutMs: number;
  toolTimeoutMs: number;
  enabledTools: Set<string>;
  disabledTools: Set<string>;
  exposure: ToolExposure;
}

export interface McpConfig {
  servers: McpServerConfig[];
  errors?: string[];
}

export interface McpRemoteTool {
  name: string;
  description?: string;
  inputSchema?: JsonObject;
  outputSchema?: JsonObject;
}

export interface McpConnection {
  tools: McpRemoteTool[];
  resources?: boolean;
  instructions?: string;
  /** Subscribe to transport closure; late subscribers are notified immediately. */
  onClose?(listener: () => void): () => void;
  protocolVersion?: string;
  protocolEra?: "modern" | "legacy";
  callTool(name: string, arguments_: JsonObject, signal?: AbortSignal, metadata?: JsonObject, timeoutMs?: number): Promise<McpCallResult>;
  close(): Promise<void>;
}

export interface McpCallResult {
  content: JsonObject[];
  structuredContent?: unknown;
  meta?: JsonObject;
  isError?: boolean;
}

export interface McpConnector {
  connect(server: McpServerConfig, signal?: AbortSignal): Promise<McpConnection>;
  /** Stable while this shared configuration stays enabled, independent of transport health. */
  sharedConfigId?(server: McpServerConfig): symbol | undefined;
  invalidate?(server: McpServerConfig): Promise<void>;
}

export type McpConnectionState = "configured" | "disabled" | "connecting" | "needs_auth" | "ready" | "error" | "disconnected";

export interface McpServerStatus {
  state: McpConnectionState;
  connected: boolean;
  /** Last observed failure; a tool failure alone does not change connection state. */
  error: string;
  toolCount: number;
  tools: Array<{ rawName: string; modelName: string }>;
  resources?: boolean;
}
