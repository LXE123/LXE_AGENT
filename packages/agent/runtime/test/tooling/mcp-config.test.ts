import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { addMcpServer, loadMcpConfig, setMcpServerEnabled } from "../../src/tooling/mcp";

const roots: string[] = [];
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-mcp-json-"));
  roots.push(root);
  return { root, path: join(root, "mcp_servers.local.json") };
};
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

test("JSON loading ignores a neighboring YAML file and never rewrites it", () => {
  const { root, path } = fixture();
  const legacy = join(root, "mcp_servers.local.yaml");
  const old = "mcpServers:\n  old:\n    enabled: true\n    command: must-not-launch\n";
  writeFileSync(legacy, old);
  expect(loadMcpConfig(path, {}).servers).toEqual([]);
  writeFileSync(path, '{"servers":{}}');
  expect(loadMcpConfig(path, {}).servers).toEqual([]);
  expect(readFileSync(legacy, "utf8")).toBe(old);
});

test("a user server cannot replace the built-in service or hide unrelated servers", () => {
  const { path } = fixture();
  const builtin = addMcpServer(path, "imagegen", { command: "host-image-mcp" }, {}, "");
  writeFileSync(path, JSON.stringify({ servers: { imagegen: { command: "custom" }, other: { command: "other" } } }));
  const loaded = loadMcpConfig(path, {}, "", [builtin]);
  expect(loaded.errors).toEqual([expect.stringContaining("conflicts with the built-in imagegen")]);
  expect(loaded.servers.map(server => server.command)).toEqual(["other", "host-image-mcp"]);
  writeFileSync(path, "{");
  const malformed = loadMcpConfig(path, {}, "", [builtin]);
  expect(malformed.errors).toHaveLength(1);
  expect(malformed.servers.map(server => server.command)).toEqual(["host-image-mcp"]);
});

test("toggle preserves JSON fields and unresolved credentials without storing runtime state", () => {
  const { path } = fixture();
  const config = { servers: {
    local: { enabled: false, command: "node", args: ["server.js"], env: { SECRET: "${SECRET}" } },
    remote: { enabled: true, transport: "streamable-http", url: "https://example.com/mcp", headers: { Authorization: "Bearer ${TOKEN}" } },
  }, notes: "keep this field" };
  writeFileSync(path, JSON.stringify(config));
  const loaded = loadMcpConfig(path, { SECRET: "resolved-only-in-memory" });
  expect(loaded.servers[0]?.env.SECRET).toBe("resolved-only-in-memory");
  setMcpServerEnabled(path, "local", true);
  config.servers.local.enabled = true;
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(config);
  expect(readFileSync(path, "utf8")).not.toContain("resolved-only-in-memory");
  expect(() => setMcpServerEnabled(path, "unknown", true)).toThrow("MCP server not found");
});

test("malformed JSON and invalid configuration shapes fail explicitly", () => {
  const { path } = fixture();
  for (const text of ["servers: {}", "{", "[]", "null", '{"servers":null}', '{"servers":[]}', '{"servers":{"bad":null}}', '{"servers":{},"mcpServers":{}}']) {
    writeFileSync(path, text);
    expect(loadMcpConfig(path, {}).errors).toHaveLength(1);
    expect(loadMcpConfig(path, {}).servers).toEqual([]);
  }
  for (const server of [
    { enabled: true }, { command: "" }, { transport: "streamable-http" },
    { command: "node", enabled: "true" }, { command: "node", args: "server.js" },
    { command: "node", env: [] }, { command: "node", headers: { Token: 123 } }, { command: "node", exposure: "tool_search" },
  ]) {
    writeFileSync(path, JSON.stringify({ servers: { invalid: server } }));
    expect(loadMcpConfig(path, {}).errors).toHaveLength(1);
    expect(loadMcpConfig(path, {}).servers).toEqual([]);
  }
});

test("normalizes server exposure without rewriting user configuration", () => {
  const { path } = fixture();
  for (const [input, expected] of [[undefined, "codemode"], [null, "codemode"], ["auto", "codemode"], ["codemode", "codemode"],
    ["deferred", "deferred"], ["direct", "direct"], ["hidden", "hidden"]] as const) {
    const json = JSON.stringify({ servers: { example: { enabled: true, command: "node", exposure: input } } });
    writeFileSync(path, json);
    expect(loadMcpConfig(path, {}).servers[0]?.exposure).toBe(expected);
    expect(readFileSync(path, "utf8")).toBe(json);
  }
});

for (const definition of [{ transport: "stdio", command: "node" }, { transport: "streamable-http", url: "https://example.com/mcp" }]) {
  test(`${definition.transport} sharing is opt-in and requires a boolean`, () => {
    const { path } = fixture();
    for (const shared of [true, false, undefined]) {
      writeFileSync(path, JSON.stringify({ servers: { example: { ...definition, shared } } }));
      const config = loadMcpConfig(path, {});
      expect(config.servers).toHaveLength(1);
      expect(config.servers[0]!.shared).toBe(shared || undefined);
    }
    for (const shared of ["true", 1, null]) {
      expect(() => addMcpServer(path, "invalid", { ...definition, shared }, {}, "")).toThrow("MCP invalid.shared must be a boolean");
    }
  });
}

test("bad entries are reported while valid servers remain loadable and editable", () => {
  const { path } = fixture();
  const source = { marker: "keep", servers: { broken: null, valid: { command: "node", enabled: false } } };
  writeFileSync(path, JSON.stringify(source));
  const config = loadMcpConfig(path, {});
  expect(config.errors).toEqual([expect.stringContaining("server broken must be an object")]);
  expect(config.servers.map(server => server.name)).toEqual(["valid"]);
  addMcpServer(path, "docs", { transport: "streamable-http", url: "https://example.com/mcp", oauth: {
    clientId: "fixture", clientSecret: "${NOT_SET_UNTIL_LOGIN}", callbackPort: 8765, clientName: "Fixture", clientRegistration: "dcr",
  } }, {}, "");
  expect(loadMcpConfig(path, {}).servers[0]?.oauth?.clientSecret).toBe("${NOT_SET_UNTIL_LOGIN}");
  expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject(source);
  const unchanged = readFileSync(path, "utf8");
  for (const oauth of [{ clientSecret: "secret" }, { callbackPort: 0 }, { callbackPort: 65536 }, { clientName: "" }, { clientRegistration: "cimd" }]) {
    expect(() => addMcpServer(path, "invalid", { transport: "streamable-http", url: "https://example.com/mcp", oauth }, {}, "")).toThrow();
    expect(readFileSync(path, "utf8")).toBe(unchanged);
  }
});
