import { createHash } from "node:crypto";
import { createLogger } from "@lxe/core";
import { McpLoginRequired } from "./connector";
import { withTimeout } from "./support";
import type { McpConnection, McpConnector, McpServerConfig } from "./types";

export function sharedMcpConnectionKey(server: McpServerConfig): string {
  const { name, transport, protocolMode, command, args, env, cwd, url, headers, envHeaders,
    bearerTokenEnvVar, oauth, startupTimeoutMs } = server;
  const fields = [name, transport, protocolMode ?? "auto", command, args, env, cwd, url, headers,
    envHeaders, bearerTokenEnvVar, oauth, startupTimeoutMs];
  const canonical = JSON.stringify(fields, (_key, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash("sha256").update(canonical).digest("hex");
}

interface Instance {
  key: string;
  name: string;
  lifetime: AbortController;
  startup: Promise<McpConnection>;
  connection?: McpConnection;
  unsubscribe?: (() => void) | undefined;
  waiters: Set<(reason: unknown) => void>;
}

/** Process-owned transports. Managers own only leases and their tool registrations. */
export class SharedMcpConnectionPool {
  private readonly instances = new Map<string, Instance>();
  private readonly closing = new Map<Instance, Promise<void>>();
  private readonly logger = createLogger("runtime.mcp");
  private enabledKeys?: Map<string, symbol>;
  private stopped = false;

  constructor(private readonly sharedConnector: McpConnector, private readonly closeTimeoutMs = 5_000) {}

  connectorFor(fallback: McpConnector): McpConnector {
    return {
      connect: (server, signal) => server.shared ? this.connect(server, signal) : fallback.connect(server, signal),
      sharedConfigId: server => server.shared && server.enabled ? this.enabledKeys?.get(sharedMcpConnectionKey(server)) : undefined,
      invalidate: async server => {
        if (server.shared) await this.invalidate(server);
        else await fallback.invalidate?.(server);
      },
    };
  }

  async reconcile(servers: readonly McpServerConfig[]): Promise<void> {
    // Dropping a key ends its current lifetime even if no session is running.
    // A later re-enable gets a new identity. An SDK disconnect never changes it.
    const enabled = new Map<string, symbol>();
    for (const server of servers) {
      if (!server.enabled || !server.shared) continue;
      const key = sharedMcpConnectionKey(server);
      enabled.set(key, this.enabledKeys?.get(key) ?? Symbol(server.name));
    }
    this.enabledKeys = enabled;
    await this.closeMatching(instance => !enabled.has(instance.key));
  }

  async invalidate(server: McpServerConfig): Promise<void> {
    if (server.shared) await this.closeMatching(instance => instance.name === server.name);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.closeMatching(() => true);
  }

  private async closeMatching(matches: (instance: Instance) => boolean): Promise<void> {
    for (const instance of this.instances.values()) {
      if (matches(instance)) this.close(instance);
    }
    await Promise.all([...this.closing].filter(([instance]) => matches(instance)).map(([, cleanup]) => cleanup));
  }

  private start(key: string, server: McpServerConfig): Instance {
    const lifetime = new AbortController();
    const instance: Instance = {
      key, name: server.name, lifetime, waiters: new Set(),
      startup: Promise.resolve().then(async () => {
        lifetime.signal.throwIfAborted();
        const connection = await this.sharedConnector.connect(server, lifetime.signal);
        instance.connection = connection;
        if (!lifetime.signal.aborted) {
          instance.unsubscribe = connection.onClose?.(() => this.retire(instance, new Error(`MCP server ${server.name} disconnected`)));
        }
        return connection;
      }).catch(error => {
        this.retire(instance, error);
        throw error;
      }),
    };
    this.instances.set(key, instance);
    return instance;
  }

  private async connect(server: McpServerConfig, signal?: AbortSignal): Promise<McpConnection> {
    signal?.throwIfAborted();
    if (this.stopped) throw new Error("Shared MCP connection pool is stopped");
    const key = sharedMcpConnectionKey(server);
    if (this.enabledKeys && !this.enabledKeys.has(key)) throw new Error(`MCP server ${server.name} is no longer configured for sharing`);
    const instance = this.instances.get(key) ?? this.start(key, server);
    let connection = instance.connection;
    if (!connection) {
      const cancelled = Promise.withResolvers<never>();
      instance.waiters.add(cancelled.reject);
      const cancel = () => {
        cancelled.reject(signal!.reason);
        instance.waiters.delete(cancelled.reject);
        if (!instance.waiters.size && !instance.connection) this.close(instance, signal!.reason);
      };
      signal?.addEventListener("abort", cancel, { once: true });
      try { connection = await Promise.race([instance.startup, cancelled.promise]); }
      finally {
        signal?.removeEventListener("abort", cancel);
        instance.waiters.delete(cancelled.reject);
      }
    }
    signal?.throwIfAborted();
    instance.lifetime.signal.throwIfAborted();
    return this.lease(instance, connection, server.toolTimeoutMs);
  }

  private lease(instance: Instance, connection: McpConnection, timeoutMs: number): McpConnection {
    const released = new AbortController();
    const lifetime = instance.lifetime.signal;
    return {
      tools: structuredClone(connection.tools),
      ...(connection.resources !== undefined && { resources: connection.resources }),
      ...(connection.instructions !== undefined && { instructions: connection.instructions }),
      ...(connection.protocolVersion !== undefined && { protocolVersion: connection.protocolVersion }),
      ...(connection.protocolEra !== undefined && { protocolEra: connection.protocolEra }),
      onClose(listener) {
        const notify = () => listener();
        if (lifetime.aborted || released.signal.aborted) notify();
        else lifetime.addEventListener("abort", notify, { once: true, signal: released.signal });
        return () => lifetime.removeEventListener("abort", notify);
      },
      callTool: async (name, args, signal, metadata) => {
        released.signal.throwIfAborted();
        lifetime.throwIfAborted();
        try { return await connection.callTool(name, args, signal, metadata, timeoutMs); }
        catch (error) {
          if (error instanceof McpLoginRequired) await this.close(instance, error);
          throw error;
        }
      },
      close: async () => { released.abort(new Error(`MCP server ${instance.name} lease is closed`)); },
    };
  }

  private retire(instance: Instance, reason: unknown): void {
    if (instance.lifetime.signal.aborted) return;
    this.instances.delete(instance.key);
    instance.unsubscribe?.();
    instance.lifetime.abort(reason);
    for (const reject of instance.waiters) reject(reason);
    instance.waiters.clear();
  }

  private close(instance: Instance, reason = new Error(`MCP server ${instance.name} closed`)): Promise<void> {
    if (instance.lifetime.signal.aborted) return this.closing.get(instance) ?? Promise.resolve();
    const cleanup = withTimeout(async () => {
      // Even a connector that ignores cancellation must dispose its eventual result.
      const connection = await instance.startup.catch(() => undefined);
      await connection?.close();
    }, this.closeTimeoutMs, `MCP server ${instance.name} close`).catch(error => {
      this.logger.warn("mcp_disconnect_failed", { server_name: instance.name, error });
    }).finally(() => this.closing.delete(instance));
    this.closing.set(instance, cleanup);
    this.retire(instance, reason);
    return cleanup;
  }
}
