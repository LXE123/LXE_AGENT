import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import {
  DESKTOP_MCP_META, DESKTOP_MCP_NAME, DESKTOP_MCP_PLATFORMS, IMAGE_CREDENTIAL_PIPE, IMAGE_CREDENTIAL_TOKEN,
  VIDEO_CREDENTIAL_PIPE, VIDEO_CREDENTIAL_TOKEN, type HostMcpManifest,
} from "@lxe/desktop-protocol";
import { imageMcp } from "@lxe/imagegen-mcp/manifest";
import { videoMcp } from "@lxe/videogen-mcp/manifest";
import { mcpNamespace, readMcpConfigDocument, writeMcpConfigDocument, type McpConfig, type McpServerConfig } from "@lxe/runtime";

type Environment = Record<string, string | undefined>;

const generationServices = [
  { ...imageMcp, command: "image-mcp" },
  { ...videoMcp, command: "video-mcp" },
];
const managedNamespaces = new Set([DESKTOP_MCP_NAME, ...generationServices.map(service => service.name)].map(mcpNamespace));

export const isManagedMcp = (name: string): boolean => managedNamespaces.has(mcpNamespace(name));
export const managedMcpReserveError = (name: string): string =>
  `The ${mcpNamespace(name)} namespace is reserved for a host-managed MCP service`;

/** Consume launch settings before exec or third-party MCPs can inherit them. */
export function takeManagedPipeEnv(environment: Environment, keys: readonly string[]): Environment {
  return Object.fromEntries(keys.map(key => {
    const value = environment[key];
    delete environment[key];
    delete process.env[key];
    return [key, value];
  }));
}

export function takeDesktopMcpConfig(environment: Environment): McpServerConfig | undefined {
  const {
    LXE_DESKTOP_MCP_COMMAND: command, LXE_DESKTOP_MCP_SCRIPT: script,
    LXE_DESKTOP_MCP_PIPE: pipe, LXE_DESKTOP_MCP_TOKEN: token, LXE_DESKTOP_MCP_ENABLED: enabled,
  } = takeManagedPipeEnv(environment, [
    "LXE_DESKTOP_MCP_COMMAND", "LXE_DESKTOP_MCP_SCRIPT", "LXE_DESKTOP_MCP_PIPE", "LXE_DESKTOP_MCP_TOKEN", "LXE_DESKTOP_MCP_ENABLED",
  ]);
  if (!command && !script && !pipe && !token) return undefined;
  if (!command || !script || !pipe || !token) throw new Error("Incomplete desktop MCP launch configuration");
  return {
    name: DESKTOP_MCP_NAME, enabled: enabled !== "0", shared: true, transport: "stdio", protocolMode: "2026-07-28",
    command, args: [script], cwd: "", env: { LXE_DESKTOP_MCP_PIPE: pipe, LXE_DESKTOP_MCP_TOKEN: token },
    url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "", connectorId: "", connectorName: "桌面应用",
    connectorDescription: "Manage scheduled tasks in the desktop app.", startupTimeoutMs: 10_000, toolTimeoutMs: 30_000,
    enabledTools: new Set(), disabledTools: new Set(), exposure: "codemode", platforms: DESKTOP_MCP_PLATFORMS, callerMetadataKey: DESKTOP_MCP_META,
  };
}

/** Source, bundled JS and compiled CLI all launch the same independent stdio servers. */
export function generationMcpConfigs(dataRoot: string, environment: Environment): McpServerConfig[] {
  const entry = Bun.embeddedFiles.length ? [] : [join(import.meta.dir, "main" + extname(import.meta.path))];
  const imageEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(takeManagedPipeEnv(environment, [IMAGE_CREDENTIAL_PIPE, IMAGE_CREDENTIAL_TOKEN]))) {
    if (value) imageEnv[key] = value;
  }
  const videoEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(takeManagedPipeEnv(environment, [VIDEO_CREDENTIAL_PIPE, VIDEO_CREDENTIAL_TOKEN]))) {
    if (value) videoEnv[key] = value;
  }
  return generationServices.map(service => ({
    name: service.name, enabled: true, shared: true, transport: "stdio", protocolMode: "2026-07-28",
    command: process.execPath, args: [...entry, service.command, "--data-root", dataRoot],
    cwd: dataRoot, env: service.name === videoMcp.name ? videoEnv : imageEnv,
    url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "", connectorId: service.name,
    connectorName: service.title, connectorDescription: service.description,
    startupTimeoutMs: 15_000, toolTimeoutMs: 600_000, exposure: "codemode", enabledTools: new Set(), disabledTools: new Set(),
    callerMetadataKey: service.callerMetadataKey, workspaceArtifacts: true,
  }));
}

export function collectManagedMcps(dataRoot: string, environment: Environment, hostServers: readonly HostMcpManifest[] = []): McpServerConfig[] {
  const servers = generationMcpConfigs(dataRoot, environment);
  const desktop = takeDesktopMcpConfig(environment);
  if (desktop) servers.push(desktop);
  for (const { name, title, description, enabled, platforms = DESKTOP_MCP_PLATFORMS } of hostServers) {
    if (isManagedMcp(name)) throw new Error(managedMcpReserveError(name));
    servers.push({
      name, enabled, shared: true, transport: "host", protocolMode: "2026-07-28",
      command: "", args: [], cwd: "", env: {}, url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "",
      connectorId: name, connectorName: title, connectorDescription: description,
      startupTimeoutMs: 10_000, toolTimeoutMs: 30_000, enabledTools: new Set(), disabledTools: new Set(),
      exposure: "codemode", platforms, callerMetadataKey: DESKTOP_MCP_META,
    });
  }
  return servers;
}

function switchMap(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function readManagedMcpEnabled(configPath: string): Record<string, boolean> {
  let root: Record<string, unknown>;
  try {
    root = switchMap(JSON.parse(readFileSync(configPath, "utf8")));
  } catch {
    // loadMcpConfig reports unreadable or malformed JSON. Managed services can still use their defaults.
    return {};
  }
  return Object.fromEntries([
    ...Object.entries(switchMap(root.builtin_enabled)),
    ...Object.entries(switchMap(root.managed_enabled)),
  ].filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
}

export function mergeManagedMcps(userConfig: McpConfig, managed: readonly McpServerConfig[], enabledOverrides: Readonly<Record<string, boolean>>): McpConfig {
  const managedByNamespace = new Map(managed.map(server => [mcpNamespace(server.name), server]));
  const errors = [...(userConfig.errors ?? [])];
  const servers = userConfig.servers.filter(user => {
    const owner = managedByNamespace.get(mcpNamespace(user.name));
    if (!owner) return true;
    errors.push(`MCP server "${user.name}" conflicts with the managed ${owner.name} service`);
    return false;
  });
  for (const server of managed) {
    const enabled = enabledOverrides[server.name];
    servers.push({ ...server, enabled: typeof enabled === "boolean" ? enabled : server.enabled });
  }
  return { servers, errors };
}

export function setManagedMcpEnabled(configPath: string, serverName: string, enabled: boolean): void {
  let root: Record<string, unknown>;
  try {
    root = readMcpConfigDocument(configPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    root = {};
  }
  root.managed_enabled = { ...switchMap(root.managed_enabled), [serverName]: enabled };
  const legacy = switchMap(root.builtin_enabled);
  if (Object.hasOwn(legacy, serverName)) {
    delete legacy[serverName];
    if (!Object.keys(legacy).length) delete root.builtin_enabled;
  }
  writeMcpConfigDocument(configPath, root);
}
