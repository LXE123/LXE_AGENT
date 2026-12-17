import { createLogger } from "@lxe/core";
import { safeErrorText } from "@lxe/desktop-protocol/rpc-error";
import { DESKTOP_MCP_META, type DesktopMcpCaller, type HostMcpManifest, type HostMcpServer } from "@lxe/desktop-protocol";
import { parseJSONRPCMessage, Server, type CallToolResult, type Tool } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { checkMcpCaller, type ActiveRun } from "./mcp-caller";

export type DesktopHostMcp = (activeRun: ActiveRun) => HostMcpServer;

export interface DesktopToolCall {
  name: string;
  arguments: Record<string, unknown>;
  caller: DesktopMcpCaller;
  signal: AbortSignal;
  /** Recheck after awaits, immediately before applying a change. */
  assertCurrent(): void;
}

/** Bind an in-process tool service to the active desktop scheduler at Gateway startup. */
export function desktopHostMcp(
  { instructions, ...manifest }: HostMcpManifest & { instructions?: string },
  tools: Tool[],
  call: (request: DesktopToolCall) => Promise<CallToolResult>,
  connected?: (lifetime: AbortSignal) => void,
): DesktopHostMcp {
  const logger = createLogger("desktop.host_mcp");
  const guidance = instructions?.trim();
  return activeRun => ({
    manifest,
    connect(channel) {
      // serveStdio owns the SDK handshake. Its custom transport never touches Electron's stdin/stdout.
      serveStdio(() => {
        // Publish usage guidance during MCP discovery, keeping the Gateway startup manifest unchanged.
        const server = new Server({ name: manifest.name, version: "1.0.0" }, {
          capabilities: { tools: {} },
          ...(guidance && { instructions: guidance }),
        });
        server.setRequestHandler("tools/list", async () => ({ tools }));
        server.setRequestHandler("tools/call", async ({ params }, { mcpReq: { signal } }) => {
          try {
            const { caller, assertCurrent } = checkMcpCaller(params._meta?.[DESKTOP_MCP_META], activeRun, signal, manifest.platforms);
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
      connected?.(channel.signal);
    },
  });
}
