const defaultTargets = ["python/lxeskill_cli/tests", "skills"];

export function buildPytestArgs(env: NodeJS.ProcessEnv, argv: string[]): string[] {
  const workers = env.LXE_PYTEST_WORKERS?.trim() || "auto";
  const args = ["run", "--frozen", "pytest", "-q"];
  if (workers === "auto") {
    args.push("-n", "auto", "--maxprocesses=4", "--dist=loadgroup");
  } else if (!["0", "1", "none", "off"].includes(workers)) {
    const count = /^\d+$/.test(workers) ? BigInt(workers) : 0n;
    if (count < 2n) {
      throw new Error(`Invalid LXE_PYTEST_WORKERS=${JSON.stringify(workers)}. Use auto, 0, 1, none, off, or an integer >= 2.`);
    }
    args.push("-n", String(count), "--dist=loadgroup");
  }
  if (!argv.length) return [...args, ...defaultTargets];
  // Let pytest distinguish option values (e.g. -k expression) from explicit test paths.
  return [...args, "-o", `testpaths=${defaultTargets.join(" ")}`, ...argv];
}

if (import.meta.main) {
  try {
    const args = buildPytestArgs(process.env, process.argv.slice(2));
    const child = Bun.spawn(["uv", ...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
    process.exitCode = await child.exited;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
