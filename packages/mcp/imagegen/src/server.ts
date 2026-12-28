import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { parsePermissionMode, type JsonObject } from "@lxe/protocol";
import { MEDIA_USAGE_META, type MediaUsage } from "@lxe/protocol/media-usage";
import { ExecutionPaths } from "@lxe/runtime/permissions/execution-paths";
import { readLocalApiKey } from "@lxe/runtime/providers/local-auth";
import { ToolExecutionError } from "@lxe/runtime/tooling/registry";
import { isAbsolute, join } from "node:path";
import { createImageService, imageTools } from "./imagegen";

import { imageMcp } from "./manifest";

export const IMAGE_MCP_NAME = imageMcp.name;
export const IMAGE_CALL_META = imageMcp.callerMetadataKey;

export function serveImageMcp(dataRoot: string, resolveKey?: Parameters<typeof createImageService>[1]) {
  if (!isAbsolute(dataRoot)) throw new Error("image-mcp requires an absolute --data-root");
  const auth = join(dataRoot, "config", "auth.json");
  const generate = createImageService(new ExecutionPaths(dataRoot), resolveKey ?? (provider => ({
    apiKey: readLocalApiKey(auth, provider), credential_source: "personal",
  })));
  const server = new Server({ name: IMAGE_MCP_NAME, version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler("tools/list", async () => ({ tools: imageTools }));
  server.setRequestHandler("tools/call", async ({ params }, { mcpReq }) => {
    const meta: { files?: string[]; [MEDIA_USAGE_META]?: MediaUsage } = {};
    try {
      const caller = params._meta?.[IMAGE_CALL_META] as JsonObject | undefined;
      if (typeof caller?.session_id !== "string" || !caller.session_id
        || typeof caller.workspace !== "string" || !isAbsolute(caller.workspace)) throw new Error("Missing session workspace for image tool");
      const policy = { mode: parsePermissionMode(caller.permission), workspaceRoot: caller.workspace, sessionId: caller.session_id };
      const input = (params.arguments ?? {}) as JsonObject;
      const result = await generate(params.name, input, policy, mcpReq.signal, usage => { meta[MEDIA_USAGE_META] = usage; });
      meta.files = [result.path];
      return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }], _meta: meta };
    } catch (error) {
      return { isError: true, ...(meta[MEDIA_USAGE_META] && { _meta: meta }), content: [{ type: "text", text: error instanceof ToolExecutionError ? error.modelContent()
        : error instanceof Error ? error.message : String(error) }] };
    }
  });
  const transport = serveStdio(() => server);
  const close = () => { void transport.close(); };
  process.once("SIGTERM", close);
  process.once("SIGINT", close);
  process.stdin.once("end", close);
}
