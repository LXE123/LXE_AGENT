import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { runPackagedPython, verifyNoPythonCaches } = require("./verify-packaged-office.cjs");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "lxe-office-python-"));
  roots.push(root);
  mkdirSync(join(root, "python"));
  return root;
}

test("the final check reports a regenerated Python cache without removing it or standalone modules", () => {
  const python = join(fixture(), "python");
  const directory = join(python, "Lib/site-packages/示例/__pycache__");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(python, "Lib/standalone.pyc"), "module");
  verifyNoPythonCaches(python);
  const cache = join(directory, "example.cpython-312.pyc");
  writeFileSync(cache, "cache");
  expect(() => verifyNoPythonCaches(python)).toThrow(cache);
  expect(readFileSync(cache, "utf8")).toBe("cache");
});

// On Windows the afterPack hook runs the actual packaged interpreter.
test.skipIf(process.platform === "win32")("packaged checks disable bytecode for isolated Python and its children", () => {
  const root = fixture();
  writeFileSync(join(root, "python/python.exe"), `#!/bin/sh
printf '%s\\n' "$PYTHONDONTWRITEBYTECODE" "$@"
`, { mode: 0o755 });
  expect(runPackagedPython(root, "Office", ["check.py"])).toBe("1\n-I\n-B\n-X\nutf8\ncheck.py");
});
