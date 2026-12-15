import { execFile, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import type { Logger } from "@lxe/core";

const system32 = join(process.env.SystemRoot || "C:\\Windows", "System32");

// taskkill writes CP936 on Simplified Chinese Windows, even when its parent uses UTF-8.
export function decodeWindowsOutput(bytes: Buffer): string {
  for (const encoding of ["utf-8", "gbk"] as const) {
    try { return new TextDecoder(encoding, { fatal: true }).decode(bytes).trim(); }
    catch { /* Try the next encoding without discarding the original bytes. */ }
  }
  return bytes.toString("utf8").trim();
}

function run(file: string, args: string[], timeout: number) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile(file, args, { encoding: "buffer", windowsHide: true, timeout }, (error, stdout, stderr) => {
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
export async function confirmWindowsAgentExit(pids: number[], execute = run): Promise<void> {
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
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], 2_500);
  if (result.code !== 0 || result.stdout !== "confirmed" || result.stderr) {
    throw new Error(`Win32_Process query (exit ${result.code}): ${result.stderr || result.stdout || "no output"}`);
  }
}

export async function terminateWindowsProcessTree(
  pid: number,
  acknowledgedChild: Pick<ChildProcess, "exitCode" | "signalCode"> | undefined,
  logger: Pick<Logger, "warn">,
  execute = run,
): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`Invalid agent-cli PID ${pid}`);
  const { code, stdout, stderr } = await execute(join(system32, "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], 3_500);
  if (code === 0) return;
  const detail = [...new Set([stderr, stdout].filter(Boolean))].join("\n");
  const failure = new Error(`taskkill.exe /PID ${pid} /T /F (exit ${code}): ${detail}`);
  // Both 128 and 255 occur when the agent exits between enumeration and termination.
  // Windows can report its console host too. Numbers in localized diagnostics
  // only widen the check. Our own PID appears as the parent of agent-cli.
  const ids = new Set(stderr.match(/\d+/g)?.map(Number));
  ids.delete(process.pid);
  if (!acknowledgedChild || (code !== 128 && code !== 255) || stdout || !ids.has(pid)) throw failure;
  try {
    await confirmWindowsAgentExit([...ids], execute);
  } catch (cause) {
    throw new Error(`${failure.message}\n${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  // The exit event can arrive after taskkill's callback. The runtime also
  // waits for that event before releasing ownership and allowing a restart.
  if (acknowledgedChild.exitCode !== 0 || acknowledgedChild.signalCode !== null) throw failure;
  logger.warn("agent_cli_exit_confirmed_after_taskkill_failure", { pid, error: failure });
}
