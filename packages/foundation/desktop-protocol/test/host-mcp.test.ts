import { expect, test } from "bun:test";
import {
  AGENT_PROTOCOL_VERSION, encodeHostMcpMessage, HostMcpBridge, isAgentEvent, parseAgentCall,
  parseAgentWireValue, type HostMcpNotification, type HostMcpServer,
} from "../src";

const manifest = { name: "test_service", title: "Fixture", description: "Echo", enabled: true };
const address = { server: manifest.name, channel: 1 };
const message = { jsonrpc: "2.0" as const, id: "inner", method: "tools/list", params: {} };
const frame = { jsonrpc: "2.0" as const, method: "host_mcp.message", params: { ...address, message } };

test("initialize accepts only declarative, namespace-unique host manifests", () => {
  const wire = (host_mcp_servers: unknown) => ({
    jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocol_version: AGENT_PROTOCOL_VERSION, skills_root: "skills", user_skills_root: "user", data_root: "data",
      llm_config_root: "llm", legacy_workspace: { directory: "work", worktree: "work" }, host_mcp_servers,
    },
  });
  expect(parseAgentCall(wire([manifest]))).toMatchObject({ params: { host_mcp_servers: [manifest] } });
  const timed = { ...manifest, tool_timeout_ms: 45_000 };
  expect(parseAgentCall(wire([timed]))).toMatchObject({ params: { host_mcp_servers: [timed] } });
  for (const tool_timeout_ms of [null, false, "45000", 0, -1, 1.5, 2_147_483_648]) {
    expect(() => parseAgentCall(wire([{ ...manifest, tool_timeout_ms }]))).toThrow("host_mcp_servers[0].tool_timeout_ms");
  }
  for (const platforms of [[], ["desktop"], ["feishu"], ["desktop", "feishu"]]) {
    const scoped = { ...manifest, platforms };
    expect(parseAgentCall(wire([scoped]))).toMatchObject({ params: { host_mcp_servers: [scoped] } });
  }
  for (const platforms of [null, "desktop", {}, [false], ["cli"], ["feishu", "unknown"], ["desktop", "desktop"]]) {
    expect(() => parseAgentCall(wire([{ ...manifest, platforms }]))).toThrow("host_mcp_servers[0].platforms");
  }
  for (const invalid of [null, {}, [null], [manifest, manifest], [manifest, { ...manifest, name: "test-service" }],
    [{ ...manifest, name: "a.b" }], [{ ...manifest, enabled: 1 }], [{ ...manifest, command: "not allowed" }]]) {
    expect(() => parseAgentCall(wire(invalid))).toThrow();
  }
  expect(() => parseAgentCall({ jsonrpc: "2.0", method: "sync_mcp_server_presets",
    params: { servers: [{ name: "fake", transport: "host", enabled: true }] } })).toThrow("Unsupported MCP transport");
});

test("Host MCP uses notification-only outer envelopes and preserves inner IDs, errors and cancellations", () => {
  for (const inner of [message, { jsonrpc: "2.0", id: 0, result: { tools: [] } },
    { jsonrpc: "2.0", id: 1, error: { code: -32603, message: "fixture" } },
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }]) {
    const input = { ...frame, params: { ...address, message: inner } };
    expect(parseAgentWireValue(input)).toEqual(expect.objectContaining(input));
    expect(isAgentEvent(parseAgentWireValue(input))).toBe(false);
  }
  for (const invalid of [{ ...frame, id: null }, { ...frame, method: "host_mcp.close" }, { ...frame, params: address },
    { ...frame, params: { ...frame.params, channel: 0 } }, { ...frame, params: { ...address, message: { ...message, result: {} } } }]) {
    expect(() => parseAgentWireValue(invalid)).toThrow();
  }
});

test("oversize replies fail the matching request immediately, oversize calls never go on the wire", () => {
  const text = "测".repeat(3_500_000);
  expect(() => encodeHostMcpMessage(address, { ...message, params: { text } })).toThrow("10 MiB");
  expect(encodeHostMcpMessage(address, { jsonrpc: "2.0", id: 7, result: { text } })).toMatchObject({
    params: { message: { id: 7, error: { code: -32603, message: expect.stringContaining("10 MiB") } } },
  });
});

test("a newer open replaces a channel whose close was lost, ignoring late frames from the old channel", async () => {
  const events: string[] = [];
  const host = new HostMcpBridge(() => {}, [{
    manifest,
    connect(link) {
      const transport = link.transport(value => value);
      events.push(`open ${link.channel}`);
      transport.onclose = () => events.push(`close ${link.channel}`);
      transport.onmessage = () => events.push(`message ${link.channel}`);
      void transport.start();
    },
  }]);
  const open = (channel: number) => host.accept({ jsonrpc: "2.0", method: "host_mcp.open", params: { ...address, channel } });
  open(1);
  open(2);
  open(1);
  open(2);
  host.accept(frame);
  host.accept({ jsonrpc: "2.0", method: "host_mcp.close", params: address });
  host.accept({ ...frame, params: { ...frame.params, channel: 2 } });
  host.dispose();
  expect(events).toEqual(["open 1", "close 1", "open 2", "message 2", "close 2"]);
});

test("late messages, duplicate opens and closes cannot revive a channel or reach a different service", async () => {
  const received: string[] = [], closed: string[] = [];
  const services: HostMcpServer[] = ["test_service", "another"].map(name => ({
    manifest: { ...manifest, name },
    connect(channel) {
      const server = channel.transport(value => value);
      server.onmessage = () => received.push(name);
      server.onclose = () => closed.push(name);
      void server.start();
    },
  }));
  const frames: HostMcpNotification[] = [];
  const host = new HostMcpBridge(() => {}, services);
  const client = new HostMcpBridge(frame => { frames.push(frame); host.accept(frame); });
  const first = client.clientTransport(manifest.name, value => value);
  const other = client.clientTransport("another", value => value);
  // The SDK can finish starting the second service before the first one.
  await other.start();
  await first.start();
  await first.send(message);
  await first.close();
  await first.close();
  expect(closed).toEqual(["test_service"]);
  for (const late of frames.slice(1, 3)) host.accept(late);
  expect(() => host.accept({ jsonrpc: "2.0", method: "host_mcp.open", params: { server: "missing", channel: 5 } })).toThrow("Unregistered");
  expect(() => client.accept(frames[0]!)).toThrow("Unregistered");
  const next = client.clientTransport(manifest.name, value => value);
  await next.start();
  host.accept(frames[2]!);
  host.accept(frames[3]!);
  host.accept({ ...frame, params: { ...frame.params, server: "another" } });
  await next.send(message);
  await other.send(message);
  expect(received).toEqual(["test_service", "test_service", "another"]);
  host.dispose();
  host.dispose();
  expect(closed.sort()).toEqual(["another", "test_service", "test_service"]);
  client.dispose();
  await expect(other.send(message)).rejects.toThrow("closed");
});
