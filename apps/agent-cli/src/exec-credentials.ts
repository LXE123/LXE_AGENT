import { createLogger, type Logger } from "@lxe/core";
import { EXEC_ENV_METHOD, EXEC_ENV_PIPE, EXEC_ENV_TOKEN, managedExecEnvironment } from "@lxe/desktop-protocol";
import { requestDesktopPipe } from "@lxe/desktop-protocol/local-pipe";
import { takeManagedPipeEnv } from "./managed-mcps";

/** Resolve only at process launch. The CLI never caches a desktop user's secrets. */
export function desktopExecCredentials(environment: Record<string, string | undefined>, logger: Pick<Logger, "warn"> = createLogger("agent.exec")) {
  if (!environment[EXEC_ENV_PIPE] && !environment[EXEC_ENV_TOKEN]) return undefined;
  const pipe = takeManagedPipeEnv(environment, [EXEC_ENV_PIPE, EXEC_ENV_TOKEN]);
  const path = pipe[EXEC_ENV_PIPE], token = pipe[EXEC_ENV_TOKEN];
  if (!path || !token) throw new Error("Incomplete exec environment pipe configuration.");
  return async (signal: AbortSignal): Promise<Record<string, string>> => {
    try {
      return managedExecEnvironment(await requestDesktopPipe(path, token, EXEC_ENV_METHOD, {}, signal, 8_000));
    } catch (error) {
      signal.throwIfAborted();
      // Never log the pipe path, token, response or exception text.
      logger.warn("exec_environment_pipe_failed", {
        reason: error instanceof Error && error.message === "Desktop pipe request timed out" ? "timeout" : "unavailable",
      });
      // Losing an optional desktop connection must not prevent local commands.
      return {};
    }
  };
}
