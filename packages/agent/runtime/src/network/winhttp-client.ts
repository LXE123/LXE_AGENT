import { extname } from "node:path";

export interface WinHttpSettings {
  autoDetect?: boolean;
  pacUrl?: string | null;
  proxy?: string | null;
  bypass?: string | null;
}

export type WinHttpRequest = { kind: "settings" } | { kind: "automatic"; url: string; pacUrl?: string };
type Job = {
  request: WinHttpRequest;
  resolve: (value: WinHttpSettings) => void;
  reject: (error: Error) => void;
};

/** Keep synchronous WinHTTP off the event loop. A timed-out native call keeps its slot until it
 * returns; queued callers have their own deadline and expired work is never dispatched. */
function workerLane() {
  let worker: Worker | undefined;
  let running: Job | undefined;
  const queued = new Set<Job>();

  function dispatch() {
    if (running) return;
    const next = queued.values().next().value;
    if (!next) return;
    queued.delete(next);
    running = next;
    try {
      if (!worker) {
        const entry = Bun.embeddedFiles.length ? "./winhttp-worker.js"
          : new URL(`./winhttp-worker${extname(import.meta.path)}`, import.meta.url);
        // Each waiting caller owns a referenced deadline timer. A stalled OS call
        // must not keep a finished CLI command alive past that deadline.
        const current = new Worker(entry, { ref: false });
        worker = current;
        current.onmessage = ({ data: reply }: MessageEvent<{ settings?: WinHttpSettings; error?: string }>) => {
          if (worker !== current || !running) return;
          if (reply.settings) running.resolve(reply.settings);
          else running.reject(new Error(reply.error));
          running = undefined;
          dispatch();
        };
        const failed = (error: Error) => {
          if (worker !== current) return;
          running?.reject(error);
          running = undefined;
          worker = undefined;
          for (const job of queued) job.reject(error);
          queued.clear();
        };
        current.addEventListener("error", event => {
          failed(event.error instanceof Error ? event.error : new Error(event.message));
        });
        current.addEventListener("close", event => failed(new Error(`WinHTTP worker exited with code ${event.code}`)));
      }
      worker.postMessage(next.request);
    } catch (error) {
      next.reject(error instanceof Error ? error : new Error(String(error)));
      running = undefined;
      dispatch();
    }
  }

  return (request: WinHttpRequest, timeoutMs: number): Promise<WinHttpSettings> => {
    const result = Promise.withResolvers<WinHttpSettings>();
    const job = { request, resolve: result.resolve, reject: result.reject };
    const timer = setTimeout(() => {
      queued.delete(job);
      const api = request.kind === "settings" ? "WinHttpGetIEProxyConfigForCurrentUser" : "WinHttpGetProxyForUrl";
      result.reject(new Error(`${api}: ${timeoutMs} ms lookup deadline exceeded`));
    }, timeoutMs);
    queued.add(job);
    dispatch();
    return result.promise.finally(() => clearTimeout(timer));
  };
}

// A slow PAC download must not occupy the worker used for WPAD or manual settings.
const settings = workerLane();
const pac = workerLane();
const wpad = workerLane();
export const queryWinHttp = (request: WinHttpRequest, timeoutMs: number) => {
  if (request.kind === "settings") return settings(request, timeoutMs);
  return (request.pacUrl ? pac : wpad)(request, timeoutMs);
};
