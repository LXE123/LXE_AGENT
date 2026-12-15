import { createInterface } from "node:readline";
import { createLogger } from "@lxe/core";
import type { AgentServerOutput } from "@lxe/desktop-protocol";
import { isAbsolute, resolve } from "node:path";

const logger = createLogger("agent.cli.main");

const arguments_ = process.argv.slice(2);
const mode = arguments_[0] ?? "serve";
const optionValue = (name: string): string => {
  const index = arguments_.indexOf(name);
  return index >= 0 ? String(arguments_[index + 1] ?? "") : "";
};

// stdout is reserved for protocol or command output. Runtime logging falls back
// to console.log, so route it to stderr before constructing either mode.
console.log = (...values: unknown[]): void => {
  process.stderr.write(`${values.map(String).join(" ")}\n`);
};

if (mode === "relocate-data") {
  const { relocateAgentData } = await import("@lxe/runtime");
  const roots = ["--copy", "--source", "--target"].map(optionValue);
  if (roots.some(value => !isAbsolute(value)) || new Set(roots.map(value => process.platform === "win32" ? resolve(value).toLowerCase() : resolve(value))).size !== 3) {
    process.stderr.write("relocate-data requires distinct absolute --copy, --source and --target paths\n");
    process.exitCode = 2;
  } else void relocateAgentData(roots[0]!, roots[1]!, roots[2]!).catch(error => {
    process.stderr.write(`${error instanceof Error ? error.stack : error}\n`);
    process.exitCode = 1;
  });
} else if (mode === "image-mcp") {
  const { serveImageMcp } = await import("@lxe/imagegen-mcp");
  const { desktopImageResolver } = await import("./image-credentials");
  serveImageMcp(optionValue("--data-root"), desktopImageResolver());
} else if (mode === "video-mcp") {
  const { serveVideoMcp } = await import("@lxe/videogen-mcp");
  const { videoCredentials } = await import("./video-credentials");
  serveVideoMcp(optionValue("--data-root"), videoCredentials);
} else if (mode === "mcp") {
  const { runMcpCommand } = await import("./mcp-command");
  void runMcpCommand(arguments_.slice(1)).then(code => { process.exitCode = code; }).catch(error => {
    process.stderr.write(`agent-cli mcp: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
} else if (mode === "exec") {
  const { runExecCommand } = await import("./exec-command");
  void runExecCommand(arguments_.slice(1)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    logger.error("agent_cli_exec_failed", { error });
    process.exitCode = 1;
  });
} else if (mode !== "serve") {
  process.stderr.write(`agent-cli: unsupported mode: ${mode}\n`);
  process.exitCode = 2;
} else {
  const { AgentProtocolServer } = await import("./server");
  startServer(AgentProtocolServer);
}

function startServer(AgentProtocolServer: typeof import("./server").AgentProtocolServer): void {
  for (const [name, value] of [
    ["--input-format", optionValue("--input-format")],
    ["--output-format", optionValue("--output-format")],
  ] as const) {
    if (value && value !== "stream-json") {
      process.stderr.write(`agent-cli: ${name} only supports stream-json\n`);
      process.exitCode = 2;
      return;
    }
  }

  let writes = Promise.resolve();
  const write = (message: AgentServerOutput): Promise<void> => {
    const line = `${JSON.stringify(message)}\n`;
    writes = writes.then(() => new Promise<void>((resolveWrite, rejectWrite) => {
      process.stdout.write(line, (error) => error ? rejectWrite(error) : resolveWrite());
    }));
    return writes;
  };

  const server = new AgentProtocolServer({
    write,
    exit: (code) => {
      void writes.finally(() => process.exit(code));
    },
  });
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let stopping: Promise<void> | undefined;
  const stop = (code: number): Promise<void> => {
    if (stopping) return stopping;
    input.close();
    stopping = server.shutdown().catch((error) => {
      logger.error("agent_cli_shutdown_failed", { error });
    }).then(() => writes).catch((error) => {
      logger.error("agent_cli_protocol_flush_failed", { error });
    }).finally(() => {
      process.exit(code);
    });
    return stopping;
  };

  void (async () => {
    for await (const line of input) {
      if (line.trim()) void server.accept(line);
    }
    await stop(0);
  })();

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void stop(0);
    });
  }

  process.on("unhandledRejection", (cause) => {
    logger.error("unhandled_rejection", {
      error: cause instanceof Error ? cause : new Error(String(cause)),
    });
    void stop(1);
  });
  process.on("uncaughtException", (error) => {
    logger.error("uncaught_exception", { error });
    void stop(1);
  });
}
