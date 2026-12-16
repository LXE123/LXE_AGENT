import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMcpConfig, OfficialMcpConnector, readMcpConfigDocument } from "@lxe/runtime";
import { sessionMcpConfig } from "../src/session-mcp";
import {
  collectManagedMcps, mergeManagedMcps, readManagedMcpEnabled, setManagedMcpEnabled, takeManagedPipeEnv,
} from "../src/managed-mcps";

let root: string, path: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lxe-managed-mcps-"));
  path = join(root, "mcp_servers.local.json");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const desktopLaunch = {
  LXE_DESKTOP_MCP_COMMAND: "node", LXE_DESKTOP_MCP_SCRIPT: "desktop.mjs",
  LXE_DESKTOP_MCP_PIPE: "fixture-pipe", LXE_DESKTOP_MCP_TOKEN: "fixture-token",
};

test("host services require injection and reserve their model namespaces on desktop and Feishu", async () => {
  const manifest = { name: "test_service", title: "Fixture", description: "Test", enabled: false };
  const managed = collectManagedMcps(root, { ...desktopLaunch }, [manifest]);
  for (const name of ["lxe-desktop", "imagegen", "videogen"]) {
    expect(() => collectManagedMcps(root, {}, [{ ...manifest, name }])).toThrow("reserved");
  }
  writeFileSync(path, JSON.stringify({ servers: {
    "test-service": { transport: "stdio", command: "other", enabled: true },
    spoof: { transport: "host", enabled: true, command: "fake" },
  } }));
  const merged = mergeManagedMcps(loadMcpConfig(path, {}), managed, { test_service: true });
  expect(merged.errors).toContain(`${path}: unsupported MCP transport: host`);
  expect(merged.errors).toContain('MCP server "test-service" conflicts with the managed test_service service');
  const host = sessionMcpConfig(merged, root, "desktop").servers.find(server => server.name === manifest.name)!;
  expect(host).toMatchObject({ enabled: true, shared: true, transport: "host", callerMetadataKey: "lxe.desktop/caller" });
  await expect(new OfficialMcpConnector().connect(host)).rejects.toThrow("Host MCP transport unavailable");
  for (const platform of ["desktop", "feishu"]) {
    expect(sessionMcpConfig(merged, root, platform).servers.map(server => server.name))
      .toEqual(["imagegen", "videogen", "lxe_desktop", "test_service"]);
  }
  for (const platform of ["cli", "unknown", undefined]) {
    expect(sessionMcpConfig(merged, root, platform).servers.map(server => server.name)).toEqual(["imagegen", "videogen"]);
  }
});

test("per-service platform lists narrow Host MCP access independently of the global switch", () => {
  const common = { title: "Fixture", description: "Test", enabled: true };
  const servers = collectManagedMcps(root, {}, [
    { ...common, name: "both", platforms: ["desktop", "feishu"] },
    { ...common, name: "local", platforms: ["desktop"] },
    { ...common, name: "remote", platforms: ["feishu"] },
    { ...common, name: "none", platforms: [] },
    { ...common, name: "off", enabled: false },
  ]);
  const visible = (platform: string) => sessionMcpConfig({ servers }, root, platform).servers
    .filter(server => server.transport === "host" && server.enabled).map(server => server.name);
  expect(visible("desktop")).toEqual(["both", "local"]);
  expect(visible("feishu")).toEqual(["both", "remote"]);
  expect(visible("cli")).toEqual([]);
});

test("pipe settings are taken from the supplied environment and removed from both environments", () => {
  const keys = ["LXE_TEST_MANAGED_PIPE", "LXE_TEST_MANAGED_TOKEN"] as const;
  const previous = keys.map(key => process.env[key]);
  try {
    for (const key of keys) process.env[key] = "process-only";
    const env: Record<string, string | undefined> = { LXE_TEST_MANAGED_PIPE: "launch-pipe", OTHER: "keep" };
    expect(takeManagedPipeEnv(env, keys)).toEqual({ LXE_TEST_MANAGED_PIPE: "launch-pipe", LXE_TEST_MANAGED_TOKEN: undefined });
    expect(env).toEqual({ OTHER: "keep" });
    for (const key of keys) expect(process.env[key]).toBeUndefined();
  } finally {
    keys.forEach((key, index) => {
      const original = previous[index];
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
  }
});

test("managed definitions win namespace collisions and preserve unrelated user servers and diagnostics", () => {
  writeFileSync(path, JSON.stringify({ servers: {
    imagegen: { command: "user-image" }, videogen: { command: "user-video" }, "lxe-desktop": { command: "user-desktop" },
    other: { command: "user-other" }, invalid: null,
  } }));
  const user = loadMcpConfig(path, {});
  const original = structuredClone(user);
  const managed = collectManagedMcps(root, { ...desktopLaunch });
  const merged = mergeManagedMcps(user, managed, { imagegen: false });

  expect(merged.servers[0]).toMatchObject({ name: "other", command: "user-other" });
  expect(merged.servers.slice(1)).toEqual(managed.map(server => server.name === "imagegen" ? { ...server, enabled: false } : server));
  expect(merged.errors).toHaveLength(4);
  expect(merged.errors).toContain(user.errors![0]!);
  for (const [name, service] of [["imagegen", "imagegen"], ["videogen", "videogen"], ["lxe-desktop", "lxe_desktop"]]) {
    expect(merged.errors).toContain(`MCP server "${name}" conflicts with the managed ${service} service`);
  }
  expect(user).toEqual(original);
  expect(managed[0]?.enabled).toBe(true);
});

test("malformed user JSON keeps all managed services available and survives a failed toggle", () => {
  writeFileSync(path, "{");
  const managed = collectManagedMcps(root, { ...desktopLaunch });
  const user = loadMcpConfig(path, {});
  const overrides = readManagedMcpEnabled(path);
  expect(overrides).toEqual({});
  const config = mergeManagedMcps(user, managed, overrides);
  expect(config.errors).toEqual([expect.stringContaining(path)]);
  expect(config.servers.map(server => server.name)).toEqual(["imagegen", "videogen", "lxe_desktop"]);
  expect(() => setManagedMcpEnabled(path, "imagegen", false)).toThrow(SyntaxError);
  expect(readFileSync(path, "utf8")).toBe("{");
});

test("managed switches override legacy booleans and migrate one service per write", () => {
  const user = { mcpServers: { local: { command: "node", enabled: false } }, note: "keep" };
  writeFileSync(path, JSON.stringify({
    ...user, builtin_enabled: { imagegen: false, videogen: true }, managed_enabled: { imagegen: true, videogen: "invalid" },
  }));
  expect(readManagedMcpEnabled(path)).toEqual({ imagegen: true, videogen: true });

  setManagedMcpEnabled(path, "imagegen", false);
  expect(readMcpConfigDocument(path)).toEqual({
    ...user, builtin_enabled: { videogen: true }, managed_enabled: { imagegen: false, videogen: "invalid" },
  });
  setManagedMcpEnabled(path, "videogen", false);
  expect(readMcpConfigDocument(path)).toEqual({ ...user, managed_enabled: { imagegen: false, videogen: false } });
  expect(readManagedMcpEnabled(path)).toEqual({ imagegen: false, videogen: false });
});

test("desktop keeps the legacy launch default until a managed switch is saved", () => {
  const loadDesktop = () => {
    const managed = collectManagedMcps(root, { ...desktopLaunch, LXE_DESKTOP_MCP_ENABLED: "0" });
    return mergeManagedMcps(loadMcpConfig(path, {}), managed, readManagedMcpEnabled(path))
      .servers.find(server => server.name === "lxe_desktop");
  };
  expect(readManagedMcpEnabled(path)).toEqual({});
  expect(loadDesktop()?.enabled).toBe(false);
  setManagedMcpEnabled(path, "imagegen", false);
  expect(loadDesktop()?.enabled).toBe(false);
  setManagedMcpEnabled(path, "lxe_desktop", true);
  expect(loadDesktop()?.enabled).toBe(true);
  expect(readMcpConfigDocument(path)).toEqual({ managed_enabled: { imagegen: false, lxe_desktop: true } });
});

test("invalid servers field preserves managed toggles while still reporting the servers error", () => {
  writeFileSync(path, JSON.stringify({ servers: [], managed_enabled: { lxe_desktop: false } }));
  const managed = collectManagedMcps(root, { ...desktopLaunch });
  const overrides = readManagedMcpEnabled(path);
  expect(overrides).toEqual({ lxe_desktop: false });

  const config = mergeManagedMcps(loadMcpConfig(path, {}), managed, overrides);
  expect(config.servers.find(server => server.name === "lxe_desktop")?.enabled).toBe(false);
  expect(config.errors).toEqual([expect.stringMatching(/servers must be an object/i)]);
  expect(config.errors?.[0]).toContain(path);
});
