const { spawnSync } = require("node:child_process");
const { readdirSync } = require("node:fs");
const { join } = require("node:path");
const { verifyOfficeRuntime } = require("./office-runtime.cjs");

function runPackagedPython(root, label, args) {
  // -I ignores PYTHON* for this interpreter. Keep the environment for children.
  const environment = { ...process.env, PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1" };
  for (const key of Object.keys(environment)) {
    if (["path", "pythonpath", "pythonhome", "node_path", "node_options"].includes(key.toLowerCase())) delete environment[key];
  }
  environment.PATH = [join(root, "node"), join(root, "python"), join(root, "tools")].join(";");
  const result = spawnSync(join(root, "python", "python.exe"), [
    "-I", "-B", "-X", "utf8", ...args,
  ], { env: environment, encoding: "utf8", windowsHide: true, timeout: 600_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(`Packaged ${label} validation failed (exit ${result.status}, signal ${result.signal}):\n${[result.error?.message, result.stderr, result.stdout].filter(Boolean).join("\n")}`);
  }
  return result.stdout.trim();
}

function verifyNoPythonCaches(pythonRoot) {
  const cache = readdirSync(pythonRoot, { recursive: true }).find(name =>
    /(^|[\\/])__pycache__[\\/][^\\/]+\.pyc$/iu.test(name));
  if (cache) throw new Error(`Unexpected Python bytecode cache after packaged checks: ${join(pythonRoot, cache)}`);
}

function verifyPackagedOffice(appOutDir) {
  const root = join(appOutDir, "resources", "runtime");
  const verified = verifyOfficeRuntime(join(root, "office"), "win32-x64");
  const output = runPackagedPython(root, "Office", [join(__dirname, "verify-office-runtime.py"), "--runtime-root", root]);
  console.log(`Verified packaged Office Kit ${verified.kitVersion}: ${output}`);
}

module.exports = async context => {
  await require("./verify-packaged-lark.cjs")(context);
  require("./file-preview-resources.cjs").verifyFilePreviewResources(join(context.appOutDir, "resources", "dashboard"));
  if (context.electronPlatformName !== "win32") return;
  if (process.platform !== "win32") throw new Error("Packaged Office validation requires Windows");
  const root = join(context.appOutDir, "resources", "runtime");
  const output = runPackagedPython(root, "Python", [
    join(__dirname, "verify-packaged-python.py"), root,
  ]);
  console.log(`Verified packaged Python: ${output}`);
  require("./verify-packaged-lxeskill.cjs").verifyPackagedLxeSkill(context.appOutDir);
  verifyPackagedOffice(context.appOutDir);
  verifyNoPythonCaches(join(root, "python"));
};
module.exports.verifyPackagedOffice = verifyPackagedOffice;
module.exports.verifyNoPythonCaches = verifyNoPythonCaches;
module.exports.runPackagedPython = runPackagedPython;
