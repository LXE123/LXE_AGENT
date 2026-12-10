import { extname, join } from "node:path";
import { IMAGE_CALL_META, IMAGE_MCP_NAME } from "@lxe/imagegen-mcp";
import type { McpServerConfig } from "@lxe/runtime";

export { IMAGE_CALL_META, IMAGE_MCP_NAME };

/** The source CLI, built JS CLI and compiled executable all serve the same stdio protocol. */
export function imageMcpConfig(dataRoot: string): McpServerConfig {
  const entry = Bun.embeddedFiles.length ? [] : [join(import.meta.dir, "main" + extname(import.meta.path))];
  return {
    name: IMAGE_MCP_NAME, enabled: true, transport: "stdio", protocolMode: "2026-07-28",
    command: process.execPath, args: [...entry, "image-mcp", "--data-root", dataRoot], cwd: dataRoot, env: {},
    url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "", connectorId: IMAGE_MCP_NAME,
    connectorName: "Image Generation", connectorDescription: "Generate or edit workspace images with OpenAI or Volcengine Seedream.",
    startupTimeoutMs: 15_000, toolTimeoutMs: 600_000, exposure: "codemode", enabledTools: new Set(), disabledTools: new Set(),
    callerMetadataKey: IMAGE_CALL_META, workspaceArtifacts: true,
  };
}
