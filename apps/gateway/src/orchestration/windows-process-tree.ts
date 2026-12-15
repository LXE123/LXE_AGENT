import { execFile } from "node:child_process";
import { join } from "node:path";
import { WINDOWS_EXIT_PROBE_MS, WINDOWS_TASKKILL_MS } from "./shutdown-timeouts";

const system32 = join(process.env.SystemRoot || "C:\\Windows", "System32");

// taskkill writes CP936 on Simplified Chinese Windows, even when its parent uses UTF-8.
export function decodeWindowsOutput(bytes: Buffer): string {
  for (const encoding of ["utf-8", "gbk"] as const) {
    try { return new TextDecoder(encoding, { fatal: true }).decode(bytes).trim(); }
    catch { /* Try the next encoding without discarding the original bytes. */ }
  }
  return bytes.toString("utf8").trim();
}

function run(file: string, args: string[], timeout: number, signal?: AbortSignal) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile(file, args, { encoding: "buffer", windowsHide: true, timeout, signal }, (error, stdout, stderr) => {
      if (error && (error.killed || error.signal || typeof error.code !== "number")) {
        reject(error);
        return;
      }
      // execFile also embeds stderr in error.message, decoded as UTF-8. Use the raw streams once.
      resolve({ code: Number(error?.code ?? 0), stdout: decodeWindowsOutput(stdout), stderr: decodeWindowsOutput(stderr) });
    });
  });
}

// Check the agent, every other PID in the failed tree operation and any
// children left behind by those processes. A reused PID also blocks recovery.
export async function confirmWindowsAgentExit(pids: number[], execute = run, signal?: AbortSignal): Promise<void> {
  if (!pids.length || pids.some(pid => !Number.isSafeInteger(pid) || pid <= 0)) throw new Error("Invalid process IDs");
  const filter = pids.map(pid => `ProcessId=${pid} OR ParentProcessId=${pid}`).join(" OR ");
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ids = @(${pids.join(",")})
$rows = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId -Filter "ProcessId=$PID OR ${filter}")
if ($rows.ProcessId -notcontains $PID) { throw 'Process query did not return the probe PID' }
$remaining = @($rows | Where-Object { $_.ProcessId -in $ids -or $_.ParentProcessId -in $ids })
if ($remaining.Count) { throw ('Remaining process IDs: ' + ($remaining.ProcessId -join ',')) }
Write-Output 'confirmed'`;
  const result = await execute(join(system32, "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], WINDOWS_EXIT_PROBE_MS, signal);
  if (result.code !== 0 || result.stdout !== "confirmed" || result.stderr) {
    throw new Error(`Win32_Process query (exit ${result.code}): ${result.stderr || result.stdout || "no output"}`);
  }
}

export async function terminateWindowsProcessTree(
  pid: number,
  acknowledged: boolean,
  signal: AbortSignal,
  execute = run,
): Promise<{ taskkillError: Error } | void> {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`Invalid agent-cli PID ${pid}`);
  signal.throwIfAborted();
  const { code, stdout, stderr } = await execute(join(system32, "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], WINDOWS_TASKKILL_MS, signal);
  signal.throwIfAborted();
  if (code === 0) return;
  const detail = [...new Set([stderr, stdout].filter(Boolean))].join("\n");
  const failure = new Error(`taskkill.exe /PID ${pid} /T /F (exit ${code}): ${detail}`);
  // Both 128 and 255 occur when the agent exits between enumeration and termination.
  // Keep explicit PID fields (including conhost) and quoted missing processes.
  // Error codes and other numbers in the localized reason are not process IDs.
  const ids = new Set<number>();
  for (const match of stderr.matchAll(/\bPID\s*(?:为|[:：=])?\s*(\d+)\b|(?:\bprocess|进程)\s*"(\d+)"/giu)) {
    ids.add(Number(match[1] ?? match[2]));
  }
  ids.delete(process.pid);
  if (!acknowledged || (code !== 128 && code !== 255) || stdout || !ids.has(pid)) throw failure;
  try {
    await confirmWindowsAgentExit([...ids], execute, signal);
    signal.throwIfAborted();
  } catch (cause) {
    throw new Error(`${failure.message}\n${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  // The runtime still needs a clean parent exit, which may arrive after this query.
  return { taskkillError: failure };
}
