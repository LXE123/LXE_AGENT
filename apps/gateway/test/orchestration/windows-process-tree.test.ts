import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { confirmWindowsAgentExit, decodeWindowsOutput, terminateWindowsProcessTree } from "../../src/orchestration/windows-process-tree";
import { AGENT_EXIT_GRACE_MS, AGENT_SHUTDOWN_MS, RUNTIME_STOP_TIMEOUT_MS, WINDOWS_EXIT_PROBE_MS, WINDOWS_TASKKILL_MS, WINDOWS_TREE_TIMEOUT_MS } from "../../src/orchestration/shutdown-timeouts";

const pid = 424242;
const reason = "原因: 没有此任务的实例在运行。";
const missing = { code: 128, stdout: "", stderr: `错误: 没有找到进程 "${pid}"。` };
const racing = { code: 255, stdout: "", stderr: `错误: 无法终止 PID ${pid} (属于 PID ${process.pid} 子进程)的进程。\r\n${reason}` };
const withConsole = { code: 128, stdout: "", stderr: `错误: 无法终止 PID 4321 (属于 PID ${pid} 子进程)的进程。\n原因: 操作不被支持。\n${racing.stderr}` };
const signal = new AbortController().signal;
const confirmed = { code: 0, stdout: "confirmed", stderr: "" };

test("taskkill diagnostics decode native CP936 as well as UTF-8", () => {
  expect(decodeWindowsOutput(Buffer.from("d4add2f23a20c3bbd3d0b4cbc8cecef1b5c4cab5c0fdd4dad4cbd0d0a1a3", "hex"))).toBe(reason);
  expect(decodeWindowsOutput(Buffer.from(reason + "\r\n"))).toBe(reason);
});

test.each([missing, racing, withConsole, { ...racing, stderr: `ERROR: PID ${pid} (child of PID: 4321) - error 4 (0x5)` }])("checks only explicit process IDs after taskkill exit $code", async result => {
  const checked = await terminateWindowsProcessTree(pid, true, signal, async (file, args, timeout, received) => {
    expect(received).toBe(signal);
    if (file.endsWith("taskkill.exe")) {
      expect(timeout).toBe(WINDOWS_TASKKILL_MS);
      return result;
    }
    expect(timeout).toBe(WINDOWS_EXIT_PROBE_MS);
    expect(file).toEndWith("powershell.exe");
    const check = args.at(-1)!;
    expect(check).toContain(`ProcessId=${pid} OR ParentProcessId=${pid}`);
    expect(check).not.toContain(`ProcessId=${process.pid} OR`);
    if (result.stderr.includes("4321")) expect(check).toContain("ProcessId=4321 OR ParentProcessId=4321");
    expect(check).not.toMatch(/ProcessId=(?:0|4|5)\b/);
    return confirmed;
  });
  expect(checked?.taskkillError.message.split(result.stderr)).toHaveLength(2);
});

test("the Windows deadline covers both serial commands and abort prevents a late probe", async () => {
  expect(WINDOWS_TREE_TIMEOUT_MS).toBeGreaterThan(WINDOWS_TASKKILL_MS + WINDOWS_EXIT_PROBE_MS);
  if (process.platform === "win32") {
    expect(RUNTIME_STOP_TIMEOUT_MS).toBeGreaterThan(AGENT_SHUTDOWN_MS + AGENT_EXIT_GRACE_MS + WINDOWS_TREE_TIMEOUT_MS);
  }
  const controller = new AbortController();
  const calls: string[] = [];
  await expect(terminateWindowsProcessTree(pid, true, controller.signal, async file => {
    calls.push(file);
    controller.abort(new Error("deadline reached"));
    return missing;
  })).rejects.toThrow("deadline reached");
  expect(calls).toHaveLength(1);
});

test("a failed or empty process query or a remaining child preserves the failure", async () => {
  for (const result of [
    { ...confirmed, stdout: "" },
    { ...confirmed, code: 1, stderr: "Remaining process IDs: 4321" },
    { ...confirmed, stderr: "CIM permission denied" },
  ]) {
    const cause = await terminateWindowsProcessTree(pid, true, signal,
      async file => file.endsWith("taskkill.exe") ? withConsole : result).catch(error => error as Error);
    expect(cause).toBeInstanceOf(Error);
    expect((cause as Error).message).toContain(reason);
    expect((cause as Error).message).toContain(result.stderr || "no output");
  }
});

test("never clears unacknowledged stops, partial tree failures, access errors or timeouts", async () => {
  for (const result of [
    { ...racing, code: 5, stderr: "Access denied" },
    { ...racing, stdout: "SUCCESS: PID 4321" },
    { ...racing, stderr: "ERROR: PID 4321 access denied" },
    { ...racing, stderr: `ERROR: PID 4321 failed with error code ${pid}` },
    { ...missing, stderr: "" },
  ]) {
    await expect(terminateWindowsProcessTree(pid, true, signal,
      async file => file.endsWith("taskkill.exe") ? result : confirmed)).rejects.toThrow("taskkill.exe");
  }
  await expect(terminateWindowsProcessTree(pid, false, signal,
    async file => file.endsWith("taskkill.exe") ? missing : confirmed)).rejects.toThrow(missing.stderr);
  await expect(terminateWindowsProcessTree(pid, true, signal, async () => { throw new Error("ETIMEDOUT"); })).rejects.toThrow("ETIMEDOUT");
});

test.skipIf(process.platform !== "win32")("Windows checks for a child even after its parent has exited", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-agent-orphan-"));
  try {
    const parent = spawnSync(process.execPath, ["-e", `
      const code = "setInterval(() => { if (!require('node:fs').existsSync(process.env.PROBE_ROOT)) process.exit(0); }, 50); setTimeout(() => process.exit(1), 20000)";
      const child = require("node:child_process").spawn(process.execPath, ["-e", code], { detached: true, stdio: "ignore", windowsHide: true });
      require("node:fs").writeSync(1, String(child.pid));
      child.unref();
    `], { env: { ...process.env, PROBE_ROOT: root }, windowsHide: true, timeout: 5_000 });
    expect(parent.status).toBe(0);
    const child = Number(parent.stdout.toString());
    expect(child).toBeGreaterThan(0);
    await expect(confirmWindowsAgentExit([parent.pid])).rejects.toThrow(`Remaining process IDs: ${child}`);
    rmSync(root, { recursive: true });
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      try { process.kill(child, 0); } catch { break; }
      await Bun.sleep(50);
    }
    await confirmWindowsAgentExit([parent.pid, child]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 15_000);
