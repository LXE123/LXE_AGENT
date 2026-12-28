import { expect, test } from "bun:test";
import { buildPytestArgs } from "./run-py-tools-tests";

const base = ["run", "--frozen", "pytest", "-q"];
const targets = ["python/lxeskill_cli/tests", "skills"];
const auto = ["-n", "auto", "--maxprocesses=4", "--dist=loadgroup"];

for (const [worker, flags] of [
  [undefined, auto], ["", auto], ["  ", auto], [" auto ", auto],
  ["0", []], [" 1 ", []], ["none", []], ["off", []],
  ["2", ["-n", "2", "--dist=loadgroup"]], [" 08 ", ["-n", "8", "--dist=loadgroup"]],
  ["9007199254740993", ["-n", "9007199254740993", "--dist=loadgroup"]],
] as const) {
  test(`pytest worker setting ${JSON.stringify(worker)} sets the worker flags for default targets`, () => {
    const env = { LXE_PYTEST_WORKERS: worker };
    expect(buildPytestArgs(env, [])).toEqual([...base, ...flags, ...targets]);
  });
}

test("pytest passes option values and explicit test paths through with default discovery", () => {
  for (const argv of [["--durations=10"], ["-k", "workbook"], ["skills"], ["-x", "tests/example.py::test_one"]]) {
    expect(buildPytestArgs({}, argv)).toEqual([...base, ...auto, "-o", `testpaths=${targets.join(" ")}`, ...argv]);
  }
  expect(buildPytestArgs({ LXE_PYTEST_WORKERS: "off" }, ["-x"]))
    .toEqual([...base, "-o", `testpaths=${targets.join(" ")}`, "-x"]);
});

test("invalid pytest worker counts fail before invoking uv", () => {
  for (const workers of ["AUTO", "two", "-1", "+2", "2.5", "2e2", "0x2", "00", "01"]) {
    expect(() => buildPytestArgs({ LXE_PYTEST_WORKERS: workers }, [])).toThrow("LXE_PYTEST_WORKERS");
  }
});
