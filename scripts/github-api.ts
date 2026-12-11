import { spawnSync } from "node:child_process";

interface CommandResult {
  status: number | null;
  stdout: string | null;
  stderr: string | null;
  error?: Error;
}
export type RunCommand = (command: string, args: string[], input?: string) => CommandResult;
function commandError(command: string, result: CommandResult): Error {
  const detail = [result.error?.message, result.stderr?.trim(), result.stdout?.trim()].filter(Boolean).join("\n");
  return new Error(`${command} failed (exit ${result.status}): ${detail.slice(0, 8000)}${detail.length > 8000 ? " [truncated]" : ""}`);
}

export function githubApi(root: string, run?: RunCommand) {
  const execute: RunCommand = run ?? ((command, args, input) => spawnSync(command, args, {
    cwd: root, encoding: "utf8", input, windowsHide: true, timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
  }));
  const origin = execute("git", ["remote", "get-url", "origin"]);
  if (origin.error || origin.status !== 0) throw commandError("git remote get-url origin", origin);
  const repository = /^(?:git@github\.com:|https:\/\/github\.com\/|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(origin.stdout?.trim() ?? "")?.[1];
  if (!repository) throw new Error("Expected a github.com repository as origin");

  function api<T>(method: "GET" | "POST", path: string, body?: object): T;
  function api<T>(method: "GET", path: string, body: undefined, allowMissing: true): T | undefined;
  function api<T>(method: "GET" | "POST", path: string, body?: object, allowMissing = false): T | undefined {
    const args = ["api", "--hostname", "github.com", "--include", "--method", method, `repos/${repository}/${path}`];
    if (body) args.push("--input", "-");
    // JSON through stdin preserves Chinese, newlines and shell metacharacters on Windows.
    const result = execute("gh", args, body ? JSON.stringify(body) : undefined);
    if (result.error) throw commandError("gh api", result);
    const stdout = result.stdout ?? "";
    const status = /^HTTP\/[\d.]+\s+(\d{3})\b/.exec(stdout)?.[1];
    if (allowMissing && status === "404") return undefined;
    if (result.status !== 0 || !status?.startsWith("2")) throw commandError("gh api", result);
    const separator = /\r?\n\r?\n/.exec(stdout);
    if (!separator) throw new Error("gh api returned no HTTP response body");
    return JSON.parse(stdout.slice(separator.index + separator[0].length)) as T;
  }

  return api;
}
