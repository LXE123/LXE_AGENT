import { extname, join } from "node:path";
import { imageMcp } from "@lxe/imagegen-mcp/manifest";
import { videoMcp } from "@lxe/videogen-mcp/manifest";
import { mcpNamespace, type McpServerConfig } from "@lxe/runtime";
import { VIDEO_CREDENTIAL_PIPE, VIDEO_CREDENTIAL_TOKEN } from "@lxe/desktop-protocol";

const services = [
  { ...imageMcp, command: "image-mcp" },
  { ...videoMcp, command: "video-mcp" },
];

export const isGenerationMcp = (name: string) => services.some(service => mcpNamespace(name) === mcpNamespace(service.name));

/** Source, bundled JS and compiled CLI all launch the same independent stdio servers. */
export function generationMcpConfigs(dataRoot: string, environment: Record<string, string | undefined>): McpServerConfig[] {
  const entry = Bun.embeddedFiles.length ? [] : [join(import.meta.dir, "main" + extname(import.meta.path))];
  const videoEnv: Record<string, string> = {};
  for (const key of [VIDEO_CREDENTIAL_PIPE, VIDEO_CREDENTIAL_TOKEN]) {
    if (environment[key]) videoEnv[key] = environment[key];
    delete environment[key];
    delete process.env[key];
  }
  return services.map(service => ({
    name: service.name, enabled: true, shared: true, transport: "stdio", protocolMode: "2026-07-28",
    command: process.execPath, args: [...entry, service.command, "--data-root", dataRoot],
    cwd: dataRoot, env: service.name === videoMcp.name ? videoEnv : {},
    url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "", connectorId: service.name,
    connectorName: service.title, connectorDescription: service.description,
    startupTimeoutMs: 15_000, toolTimeoutMs: 600_000, exposure: "codemode", enabledTools: new Set(), disabledTools: new Set(),
    callerMetadataKey: service.callerMetadataKey, workspaceArtifacts: true,
  }));
}
