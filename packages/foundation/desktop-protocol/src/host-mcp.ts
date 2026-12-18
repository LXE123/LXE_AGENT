import { isDesktopMcpPlatform, type DesktopMcpPlatform } from "./desktop-mcp";
import { JsonRpcError, parseJsonRpcEnvelope, type JsonRpcCall, type JsonRpcResponse } from "./json-rpc";

/** The only part of a host registration sent to agent-cli. */
export interface HostMcpManifest {
  name: string;
  title: string;
  description: string;
  enabled: boolean;
  /** Per-call budget in milliseconds. Omit for the agent's 30 second default. */
  tool_timeout_ms?: number;
  /** Omission allows all supported conversation sources. An empty list allows none. */
  platforms?: readonly DesktopMcpPlatform[];
}

const validName = (name: unknown): name is string =>
  typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name);

export function parseHostMcpServers(value: unknown): HostMcpManifest[] {
  if (!Array.isArray(value)) throw new Error("host_mcp_servers must be an array");
  const names = new Set<string>();
  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
      || Object.keys(entry).some(key => !["name", "title", "description", "enabled", "platforms", "tool_timeout_ms"].includes(key))
      || !validName(entry.name) || typeof entry.title !== "string" || !entry.title.trim()
      || typeof entry.description !== "string" || typeof entry.enabled !== "boolean") {
      throw new Error(`Invalid host_mcp_servers[${index}]`);
    }
    const { name, title, description, enabled, platforms, tool_timeout_ms } = entry;
    // Larger values overflow JS timers and can accidentally become a 1 ms timeout.
    if (tool_timeout_ms !== undefined && (!Number.isInteger(tool_timeout_ms) || tool_timeout_ms < 1 || tool_timeout_ms > 2_147_483_647)) {
      throw new Error(`Invalid host_mcp_servers[${index}].tool_timeout_ms`);
    }
    if (platforms !== undefined && (!Array.isArray(platforms) || !platforms.every(isDesktopMcpPlatform)
      || new Set(platforms).size !== platforms.length)) {
      throw new Error(`Invalid host_mcp_servers[${index}].platforms`);
    }
    // As in the model tool registry, '-' and '_' refer to the same namespace.
    const namespace = name.replaceAll("-", "_");
    if (names.has(namespace)) throw new Error(`Duplicate Host MCP namespace: ${name}`);
    names.add(namespace);
    return { name, title, description, enabled, ...(platforms !== undefined && { platforms: [...platforms] }),
      ...(tool_timeout_ms !== undefined && { tool_timeout_ms }) };
  });
}

type Address = { server: string; channel: number };
type Message = JsonRpcCall | JsonRpcResponse;
export type HostMcpNotification =
  | { jsonrpc: "2.0"; method: "host_mcp.open" | "host_mcp.close"; params: Address }
  | { jsonrpc: "2.0"; method: "host_mcp.message"; params: Address & { message: Message } };

function checkSize(message: Message): void {
  if (new TextEncoder().encode(JSON.stringify(message)).length > 10 * 1024 * 1024) {
    throw new JsonRpcError(-32603, "Host MCP message exceeds 10 MiB");
  }
}

export function encodeHostMcpMessage(address: Address, value: unknown): HostMcpNotification {
  let message = parseJsonRpcEnvelope(value);
  try { checkSize(message); }
  catch (error) {
    // A dropped reply would leave the SDK client waiting until the tool timeout.
    if ("method" in message || !(error instanceof JsonRpcError)) throw error;
    message = { jsonrpc: "2.0", id: message.id, error: { code: error.rpcCode, message: error.message } };
  }
  return { jsonrpc: "2.0", method: "host_mcp.message", params: { ...address, message } };
}

export function parseHostMcpNotification(call: JsonRpcCall): HostMcpNotification {
  const { method, params } = call;
  if ("id" in call || !params || typeof params !== "object" || Array.isArray(params)) {
    throw new JsonRpcError(-32600, "Host MCP requires a notification with object params");
  }
  const { server, channel, message } = params as Record<string, unknown>;
  if (!validName(server) || typeof channel !== "number" || !Number.isSafeInteger(channel) || channel < 1
    || Object.keys(params).some(key => key !== "server" && key !== "channel" && !(method === "host_mcp.message" && key === "message"))) {
    throw new JsonRpcError(-32602, "Invalid Host MCP channel parameters");
  }
  if (method === "host_mcp.open" || method === "host_mcp.close") return { jsonrpc: "2.0", method, params: { server, channel } };
  if (method !== "host_mcp.message") throw new JsonRpcError(-32601, `Unknown Host MCP method: ${method}`);
  const inner = parseJsonRpcEnvelope(message);
  checkSize(inner);
  return { jsonrpc: "2.0", method, params: { server, channel, message: inner } };
}
