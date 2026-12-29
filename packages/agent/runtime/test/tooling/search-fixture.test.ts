import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withSearchFixture } from "./search-fixture";

test("a failed setup skips search, removes the partial fixture and preserves the original error", async () => {
  let directory = "", verified = false;
  const failure = new Error("fixture write failed");
  const work = withSearchFixture("lxe-partial-", async root => {
    directory = root;
    await writeFile(join(root, "first"), "sample");
    throw failure;
  }, async () => { verified = true; });
  await expect(work).rejects.toMatchObject({ cause: failure, message: expect.stringMatching(/setup=\d+ms cleanup=\d+ms/) });
  expect(verified).toBe(false);
  expect(existsSync(directory)).toBe(false);
});

test("a timed-out search can finish its pending I/O before the fixture is removed", async () => {
  let directory = "", settled = false;
  const work = withSearchFixture("lxe-cancel-", async root => { directory = root; }, async (root, signal) => {
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    // Simulate a filesystem request that can't stop synchronously on cancellation.
    await Bun.sleep(1);
    await writeFile(join(root, "late"), "sample");
    settled = true;
  }, { setup: 10_000, verify: 10, cleanup: 10_000 });
  await expect(work).rejects.toThrow(/setup=\d+ms verify=\d+ms cleanup=\d+ms.*verify timed out/);
  expect(settled).toBe(true);
  expect(existsSync(directory)).toBe(false);
});
