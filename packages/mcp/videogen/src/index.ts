import { isAbsolute } from "node:path";
import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { parsePermissionMode, type JsonObject } from "@lxe/protocol";
import { ExecutionPaths } from "@lxe/runtime/permissions/execution-paths";
import { ToolExecutionError } from "@lxe/runtime/tooling/registry";
import { VIDEO_TOOL, videoTool } from "./request";
import { createVideoService, type BailianCredentials } from "./service";

import { videoMcp } from "./manifest";

export function serveVideoMcp(dataRoot: string, credentials: (signal: AbortSignal, resume?: string | null) => Promise<BailianCredentials>) {
  if (!isAbsolute(dataRoot)) throw new Error("video-mcp requires an absolute --data-root");
  const run = createVideoService(new ExecutionPaths(dataRoot), credentials);
  const server = new Server({ name: videoMcp.name, version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler("tools/list", async () => ({ tools: [videoTool] }));
  server.setRequestHandler("tools/call", async ({ params }, { mcpReq }) => {
    try {
      if (params.name !== VIDEO_TOOL) throw new Error("Unknown video tool: " + params.name);
      const caller = params._meta?.[videoMcp.callerMetadataKey] as JsonObject | undefined;
      if (typeof caller?.session_id !== "string" || !caller.session_id || typeof caller.workspace !== "string" || !isAbsolute(caller.workspace)) {
        throw new Error("Missing session workspace for video tool.");
      }
      const result = await run(params.arguments ?? {}, { mode: parsePermissionMode(caller.permission), workspaceRoot: caller.workspace,
        sessionId: caller.session_id }, mcpReq.signal);
      return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }],
        ...(result.path && { _meta: { files: [result.path] } }) };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error instanceof ToolExecutionError ? error.modelContent()
        : error instanceof Error ? error.message : String(error) }] };
    }
  });
  const transport = serveStdio(() => server);
  const close = () => { void transport.close(); };
  process.once("SIGTERM", close);
  process.once("SIGINT", close);
  process.stdin.once("end", close);
}
