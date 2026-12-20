import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { schedulerTools } from "../../src/main/gateway/scheduler-tools";

// Pi cannot connect to Electron's private Host MCP transport. Supply only the
// scripted responses needed to compare discovery and codemode output in Pi.
if (import.meta.main) {
  serveStdio(() => {
    const server = new Server({ name: "pi-fixture", version: "1" }, { capabilities: { tools: {} } });
    server.setRequestHandler("tools/list", async () => ({ tools: schedulerTools }));
    server.setRequestHandler("tools/call", async ({ params }) => {
      if (params.name === "automation_list") return { content: [{ type: "text", text: JSON.stringify({ items: [{ id: "fixture" }] }) }] };
      if (params.name === "automation_runs") return { content: [{ type: "text", text: JSON.stringify({
        items: [{ dispatch_state: "failed", error: "fixture dispatch failure" }],
      }) }] };
      return { isError: true, content: [{ type: "text", text: "Missing fixture task" }] };
    });
    return server;
  });
}

export async function runPiReference(cli: string, root: string, provider: string) {
  const dir = join(root, "pi-reference");
  mkdirSync(dir, { mode: 0o700 });
  const writeConfig = (name: string, data: object) =>
    writeFileSync(join(dir, name), JSON.stringify(data), { mode: 0o600 });
  writeConfig("models.json", { providers: { localfixture: {
    api: "openai-completions", baseUrl: provider + "/v1", apiKey: "fixture", models: [{ id: "parity" }],
  } } });
  writeConfig("mcp.json", { mcpServers: { scheduler: {
    command: process.execPath, args: [import.meta.path],
    exposure: "codemode", description: "Manage scheduled tasks in the desktop app.",
  } } });
  const ref = Bun.spawn(["node", cli, "--model", "localfixture/parity", "--no-session", "-p", "List failed scheduled runs"], {
    cwd: dir, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      HOME: dir, USERPROFILE: dir, PI_CODING_AGENT_DIR: dir, PI_OFFLINE: "1", PI_SKIP_VERSION_CHECK: "1" },
    stdout: "pipe", stderr: "pipe",
  });
  const [status, stdout, stderr] = await Promise.all([ref.exited, new Response(ref.stdout).text(), new Response(ref.stderr).text()]);
  if (status !== 0) throw new Error(`Pi CLI exited with ${status}\n${stderr}\n${stdout}`);
}
