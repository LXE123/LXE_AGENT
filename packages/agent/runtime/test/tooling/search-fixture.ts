import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTemporaryRoot } from "../temp-directory";

const budgets = { setup: 30_000, verify: 10_000, cleanup: 10_000 };
// Bun's watchdog is the last resort for a stuck OS call. Give cancellation time to settle.
export const searchTestTimeout = budgets.setup + budgets.verify + budgets.cleanup + 5_000;
type Step = (root: string, signal: AbortSignal) => Promise<void>;

export async function withSearchFixture(
  prefix: string, prepare: Step, verify: Step, limits = budgets,
): Promise<void> {
  const timings: string[] = [];
  const failures: unknown[] = [];
  let root: string | undefined;

  async function run(phase: keyof typeof budgets, work: (signal: AbortSignal) => Promise<void>) {
    const started = performance.now();
    const controller = new AbortController();
    const limit = limits[phase];
    const expire = () => controller.abort(new Error(`${prefix} ${phase} timed out after ${limit} ms`));
    const timer = setTimeout(expire, limit);
    try {
      // Don't race a timer against the promise. A filesystem call may still own the directory.
      await work(controller.signal);
      // A synchronous filesystem call can also delay delivery of the timer.
      if (performance.now() - started >= limit) expire();
      controller.signal.throwIfAborted();
    } catch (error) {
      if (controller.signal.aborted && error !== controller.signal.reason) failures.push(controller.signal.reason);
      failures.push(error);
    } finally {
      clearTimeout(timer);
      timings.push(`${phase}=${Math.round(performance.now() - started)}ms`);
    }
  }

  await run("setup", async signal => {
    root = await mkdtemp(join(tmpdir(), prefix));
    signal.throwIfAborted();
    await prepare(root, signal);
  });
  const directory = root;
  if (directory) {
    if (!failures.length) await run("verify", signal => verify(directory, signal));
    await run("cleanup", () => removeTemporaryRoot(directory));
  }
  if (failures.length) {
    const summary = `[search fixture] ${prefix} ${timings.join(" ")}`;
    if (failures.length === 1) throw new Error(`${summary} — ${failures[0]}`, { cause: failures[0] });
    throw new AggregateError(failures, summary);
  }
}
