import { githubApi, type RunCommand } from "./github-api";

const windowsJob = "verify:source (Windows)";
interface WorkflowRun { id: number; head_sha: string; status: string; event: string; head_branch: string | null; html_url: string }
interface Job { name: string; status: string; conclusion: string | null; html_url: string }

export async function verifyWindowsCi(root: string, commit: string, run?: RunCommand): Promise<{ url?: string }> {
  try {
    const api = githubApi(root, run);
    const { workflow_runs } = api<{ workflow_runs: WorkflowRun[] }>("GET",
      `actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=${commit}&status=completed&per_page=20`);
    const runs = workflow_runs.filter(run =>
      run.head_sha === commit && run.status === "completed" && run.event === "push" && run.head_branch === "main");
    if (!runs.length) throw new Error(`No completed main push verify.yml run for ${commit}`);
    const details: string[] = [];
    for (const run of runs) {
      const { jobs } = api<{ jobs: Job[] }>("GET", `actions/runs/${run.id}/jobs?per_page=100`);
      const windows = jobs.filter(job => job.name === windowsJob);
      const success = windows.find(job => job.status === "completed" && job.conclusion === "success");
      if (success) return { url: success.html_url || run.html_url };
      const statuses = windows.map(job => `${job.status}/${job.conclusion}`);
      details.push(`run ${run.id}: ${statuses.length ? statuses.join(", ") : "job missing"}`);
    }
    throw new Error(`${windowsJob} did not succeed for ${commit} (${details.join("; ")})`);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nWait for Windows CI or run bun run release:build without --trust-ci to verify locally.`);
  }
}
