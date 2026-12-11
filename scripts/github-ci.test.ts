import { expect, test } from "bun:test";
import type { RunCommand } from "./github-api";
import { verifyWindowsCi } from "./github-ci";

const commit = "a".repeat(40);
const run = { id: 42, status: "completed", event: "push", head_branch: "main", head_sha: commit, html_url: "https://github.com/org/repo/actions/runs/42" };
const job = { name: "verify:source (Windows)", status: "completed", conclusion: "success", html_url: `${run.html_url}/job/1` };
const runsPath = `repos/org/repo/actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=${commit}&status=completed&per_page=20`;
const jobsPath = (id: number) => `repos/org/repo/actions/runs/${id}/jobs?per_page=100`;
const fallback = "Wait for Windows CI or run bun run release:build without --trust-ci to verify locally.";

function response(body: unknown, status = 200) {
  return { status: status >= 400 ? 1 : 0, stdout: `HTTP/2.0 ${status}\r\n\r\n${JSON.stringify(body)}`, stderr: "" };
}
function fixture(responses: Record<string, ReturnType<RunCommand>>) {
  const requests: string[] = [];
  const execute: RunCommand = (command, args) => {
    if (command === "git") {
      expect(args).toEqual(["remote", "get-url", "origin"]);
      return { status: 0, stdout: "git@github.com:org/repo.git", stderr: "" };
    }
    expect(command).toBe("gh");
    expect(args.slice(0, -1)).toEqual(["api", "--hostname", "github.com", "--include", "--method", "GET"]);
    const path = args.at(-1)!;
    requests.push(path);
    if (!(path in responses)) throw new Error(`Unexpected request: ${path}`);
    return responses[path]!;
  };
  return { requests, check: () => verifyWindowsCi(".", commit, execute) };
}

test("uses a successful Windows job from a matching completed run after other attempts failed", async () => {
  const f = fixture({
    [runsPath]: response({ workflow_runs: [{ ...run, id: 12, head_sha: "b".repeat(40) }, { ...run, id: 31 }, run] }),
    [jobsPath(31)]: response({ jobs: [{ ...job, conclusion: "failure" }] }),
    [jobsPath(42)]: response({ jobs: [{ ...job, conclusion: "cancelled" }, job] }),
  });
  expect(await f.check()).toEqual({ url: job.html_url });
  expect(f.requests).toEqual([runsPath, jobsPath(31), jobsPath(42)]);
});
test("uses the workflow URL when the successful job has no URL", async () => {
  const f = fixture({ [runsPath]: response({ workflow_runs: [run] }), [jobsPath(42)]: response({ jobs: [{ ...job, html_url: "" }] }) });
  expect(await f.check()).toEqual({ url: run.html_url });
});
for (const [name, runs] of [
  ["no runs", []], ["SHA mismatch", [{ ...run, head_sha: "b".repeat(40) }]], ["running workflow", [{ ...run, status: "in_progress" }]],
  ["feature pull request", [{ ...run, event: "pull_request", head_branch: "codex/feature" }]],
  ["main pull request", [{ ...run, event: "pull_request", head_branch: "main" }]],
  ["feature push", [{ ...run, event: "push", head_branch: "codex/feature" }]],
  ["manual main run", [{ ...run, event: "workflow_dispatch", head_branch: "main" }]],
] as const) {
  test(`rejects ${name} without checking jobs`, async () => {
    const f = fixture({ [runsPath]: response({ workflow_runs: runs }) });
    await expect(f.check()).rejects.toThrow(`No completed main push verify.yml run for ${commit}\n${fallback}`);
    expect(f.requests).toEqual([runsPath]);
  });
}
for (const [name, jobs, reason] of [
  ["macOS-only success", [{ ...job, name: "verify:source (macOS)" }], "job missing"],
  ["skipped Windows", [{ ...job, conclusion: "skipped" }], "completed/skipped"],
  ["failed Windows", [{ ...job, conclusion: "failure" }], "completed/failure"],
  ["unfinished Windows", [{ ...job, status: "in_progress", conclusion: null }], "in_progress/null"],
] as const) {
  test(`rejects ${name} with the Windows job status`, async () => {
    const f = fixture({ [runsPath]: response({ workflow_runs: [run] }), [jobsPath(42)]: response({ jobs }) });
    await expect(f.check()).rejects.toThrow(`verify:source (Windows) did not succeed for ${commit} (run 42: ${reason})\n${fallback}`);
  });
}
for (const [failure, reason] of [
  [{ status: null, stdout: null, stderr: null, error: new Error("spawnSync gh ENOENT") }, "spawnSync gh ENOENT"],
  [{ status: 1, stdout: "", stderr: "dial tcp: connection refused" }, "dial tcp: connection refused"],
  [response({ message: "Bad credentials" }, 401), "HTTP/2.0 401"],
  [response({ message: "Not Found" }, 404), "HTTP/2.0 404"],
] as const) {
  test(`preserves the gh error and local verification instructions for ${reason}`, async () => {
    for (const path of [runsPath, jobsPath(42)]) {
      const f = fixture({ [runsPath]: response({ workflow_runs: [run] }), [path]: failure });
      const check = f.check();
      await expect(check).rejects.toThrow(reason);
      await expect(check).rejects.toThrow(fallback);
    }
  });
}
