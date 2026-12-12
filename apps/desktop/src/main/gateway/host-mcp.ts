import { createLogger } from "@lxe/core";
import { safeErrorText } from "@lxe/desktop-protocol/rpc-error";
import { DESKTOP_MCP_META, type DesktopMcpCaller, type HostMcpManifest, type HostMcpServer } from "@lxe/desktop-protocol";
import { parseJSONRPCMessage, Server, type CallToolResult, type Tool } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

export type DesktopHostMcp = (isActive: (caller: DesktopMcpCaller) => boolean) => HostMcpServer;

interface DesktopToolCall {
  name: string;
  arguments: Record<string, unknown>;
  caller: DesktopMcpCaller;
  signal: AbortSignal;
  /** Recheck after awaits, immediately before applying a change. */
  assertCurrent(): void;
}

function desktopCaller(value: unknown): DesktopMcpCaller {
  const caller = value as Partial<DesktopMcpCaller> | undefined;
  if (caller?.platform !== "desktop" || typeof caller.session_id !== "string" || !caller.session_id
    || typeof caller.turn_id !== "string" || !caller.turn_id
    || typeof caller.tool_call_id !== "string" || !caller.tool_call_id) {
    throw new Error("Desktop caller metadata is required");
  }
  return { platform: "desktop", session_id: caller.session_id, turn_id: caller.turn_id, tool_call_id: caller.tool_call_id };
}

/** Bind an in-process tool service to the active desktop scheduler at Gateway startup. */
export function desktopHostMcp(
  manifest: HostMcpManifest,
  tools: Tool[],
  call: (request: DesktopToolCall) => Promise<CallToolResult>,
): DesktopHostMcp {
  const logger = createLogger("desktop.host_mcp");
  return isActive => ({
    manifest,
    connect(channel) {
      // serveStdio owns the SDK handshake. Its custom transport never touches Electron's stdin/stdout.
      serveStdio(() => {
        const server = new Server({ name: manifest.name, version: "1.0.0" }, { capabilities: { tools: {} } });
        server.setRequestHandler("tools/list", async () => ({ tools }));
        server.setRequestHandler("tools/call", async ({ params }, { mcpReq: { signal } }) => {
          try {
            const caller = desktopCaller(params._meta?.[DESKTOP_MCP_META]);
            const assertCurrent = () => {
              signal.throwIfAborted();
              if (!isActive(caller)) throw new Error("Desktop caller is not an active desktop turn");
            };
            assertCurrent();
            if (!tools.some(tool => tool.name === params.name)) throw new Error(`Unknown Host MCP tool: ${params.name}`);
            return await call({ name: params.name, arguments: params.arguments ?? {}, caller, signal, assertCurrent });
          } catch (error) {
            const text = safeErrorText(error instanceof Error ? error.message : String(error));
            return { isError: true, content: [{ type: "text" as const, text }] };
          }
        });
        return server;
      }, {
        transport: channel.transport(parseJSONRPCMessage),
        legacy: "reject",
        onerror: error => logger.warn("host_mcp_server_failed", { server: manifest.name, error }),
      });
    },
  });
}
