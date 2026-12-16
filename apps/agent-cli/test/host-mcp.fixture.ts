import { HostMcpBridge, type HostMcpServer } from "@lxe/desktop-protocol";
import { parseJSONRPCMessage } from "@modelcontextprotocol/client";
import { collectManagedMcps } from "../src/managed-mcps";

export const scheduler = { name: "scheduler", title: "定时任务", description: "Manage scheduled tasks in the desktop app.", enabled: true };
export const schedulerConfig = () => collectManagedMcps("", {}, [scheduler]).find(server => server.name === scheduler.name)!;

export function connectHost(server: HostMcpServer) {
  const host: HostMcpBridge = new HostMcpBridge(frame => client.accept(frame), [server]);
  const client: HostMcpBridge = new HostMcpBridge(frame => host.accept(frame));
  return { servers: [server.manifest], transport: (name: string) => client.clientTransport(name, parseJSONRPCMessage) };
}
