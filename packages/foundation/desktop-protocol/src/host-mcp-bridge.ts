import { encodeHostMcpMessage, parseHostMcpNotification, type HostMcpManifest, type HostMcpNotification } from "./host-mcp";
import type { JsonRpcCall } from "./json-rpc";

type Write = (notification: HostMcpNotification) => void | Promise<void>;

// The two SDK packages provide their own wire parser. Keep both out of the
// protocol and Gateway bundles, and give each channel its own SDK callbacks.
interface Transport<T> {
  start(): Promise<void>;
  send(message: T): Promise<void>;
  close(): Promise<void>;
  onmessage?: (message: T) => void;
  onclose?: () => void;
  onerror?: (error: Error) => void;
}

export interface HostMcpServer {
  manifest: HostMcpManifest;
  connect(channel: HostMcpChannel): void;
}

export class HostMcpChannel {
  private readonly lifetime = new AbortController();
  get signal(): AbortSignal { return this.lifetime.signal; }
  private get closed(): boolean { return this.signal.aborted; }
  private receive?: (message: unknown) => void;
  private onClose?: () => void;

  constructor(
    readonly server: string,
    readonly channel: number,
    private readonly write: Write,
    private readonly release: () => void,
  ) {}

  transport<T>(parse: (value: unknown) => T, initiate = false): Transport<T> {
    const params = { server: this.server, channel: this.channel };
    const transport: Transport<T> = {
      start: async () => {
        if (this.closed || this.receive) throw new Error("Host MCP transport unavailable");
        this.receive = message => transport.onmessage?.(parse(message));
        this.onClose = () => transport.onclose?.();
        if (initiate) await this.write({ jsonrpc: "2.0", method: "host_mcp.open", params });
      },
      send: async message => {
        if (this.closed || !this.receive) throw new Error(`Host MCP channel closed: ${this.server}`);
        await this.write(encodeHostMcpMessage(params, message));
      },
      close: async () => {
        if (this.closed) return;
        this.disconnect();
        await this.write({ jsonrpc: "2.0", method: "host_mcp.close", params });
      },
    };
    return transport;
  }

  deliver(message: unknown): void {
    if (!this.closed) this.receive?.(message);
  }

  disconnect(): void {
    if (this.closed) return;
    this.release();
    this.lifetime.abort();
    this.onClose?.();
  }
}

/** One bridge per child process. Each shared server has at most one live channel. */
export class HostMcpBridge {
  private readonly channels = new Map<string, HostMcpChannel>();
  private readonly lastOpened = new Map<string, number>();
  private sequence = 0;
  private disposed = false;

  constructor(private readonly write: Write, private readonly servers?: readonly HostMcpServer[]) {}

  clientTransport<T>(server: string, parse: (value: unknown) => T): Transport<T> {
    if (this.servers) throw new Error("Only agent-cli can open Host MCP channels");
    return this.create(server, ++this.sequence).transport(parse, true);
  }

  private create(server: string, id: number): HostMcpChannel {
    if (this.disposed || this.channels.has(server)) throw new Error(`Host MCP channel unavailable: ${server}`);
    const channel = new HostMcpChannel(server, id, this.write, () => this.channels.delete(server));
    this.channels.set(server, channel);
    return channel;
  }

  accept(call: JsonRpcCall): void {
    const frame = parseHostMcpNotification(call);
    const { server, channel } = frame.params;
    if (this.disposed) return;
    if (frame.method === "host_mcp.open") {
      const registration = this.servers?.find(item => item.manifest.name === server);
      if (!registration) throw new Error(`Unregistered Host MCP server: ${server}`);
      // SDK startup can interleave across services. Reject replay per service.
      if (channel <= (this.lastOpened.get(server) ?? 0)) return;
      // A newer open supersedes this service's old channel even if its close never arrived.
      this.channels.get(server)?.disconnect();
      const link = this.create(server, channel);
      this.lastOpened.set(server, channel);
      try { registration.connect(link); }
      catch (error) { link.disconnect(); throw error; }
      return;
    }
    const link = this.channels.get(server);
    if (!link || link.channel !== channel) return;
    if (frame.method === "host_mcp.close") link.disconnect();
    else if (frame.method === "host_mcp.message") link.deliver(frame.params.message);
  }

  dispose(): void {
    this.disposed = true;
    for (const channel of this.channels.values()) channel.disconnect();
  }
}
