// Opt-in Electron smoke test. No real model requests or user sessions are used.
import { resolveWorkspaceContext } from "../packages/foundation/core/src/workspace";
import { createRequire } from "node:module";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TypeScriptAgentRuntime } from "../packages/agent/runtime/src/engine/runtime";
import { PermissionPolicyService } from "../packages/agent/runtime/src/permissions/policy";
import { SqliteRuntimeStore } from "../packages/agent/runtime/src/state/storage";
import { ToolRegistry } from "../packages/agent/runtime/src/tooling/registry";
import { registerCodingTools } from "../packages/agent/runtime/src/tooling/coding-tools";
import type { AgentJob, ToolStep } from "../packages/foundation/protocol/src";
import type { AssistantMessage } from "../packages/agent/runtime/src/engine/types";

const root = resolve(import.meta.dirname, ".."), out = await mkdtemp(join(tmpdir(), "lxe-image-view-smoke-"));
const workspace = resolveWorkspaceContext(out);
const registry = new ToolRegistry(), processes = registerCodingTools(registry, {});
const store = new SqliteRuntimeStore(join(out, "agent.sqlite3"));
const steps = new Map<string, ToolStep>();
let pendingPreviewCount = 0;
const paths: string[] = [];
for (const [i, width, height, color] of [[0, 600, 300, "#45b6bb"], [1, 300, 600, "#ac8be9"]] as const) {
  const path = join(out, `image-${i}.png`);
  const stride = Math.ceil(width * 3 / 4) * 4;
  const bmp = Buffer.alloc(54 + stride * height);
  bmp.write("BM"); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18); bmp.writeInt32LE(height, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = 54 + y * stride + x * 3;
    bmp[offset] = parseInt(color.slice(5, 7), 16); bmp[offset + 1] = Math.round(80 + y / height * 120); bmp[offset + 2] = x < width / 2 ? 80 : 180;
  }
  await writeFile(path, await new Bun.Image(bmp).png().bytes()); paths.push(path);
}
let round = 0;
const runtime = new TypeScriptAgentRuntime({ store, tools: registry, permissionPolicy: new PermissionPolicyService(), systemPrompt: "test", provider: {
  summarize: async () => ({ text: "unused", usage: { input_tokens: 0, output_tokens: 0 } }),
  turn: async () => {
    const index = round++;
    return { id: `answer-${index}`, role: "assistant", timestamp: Date.now(), api: "anthropic_messages", provider: "test", model: "test",
      content: index < 2 ? [{ type: "tool_call", id: `read-${index}`, name: "read", arguments: { path: paths[index] } }] : [{ type: "text", text: "Done" }],
      stopReason: index < 2 ? "toolUse" : "stop", usage: { input_tokens: 0, output_tokens: 0, status: "complete" },
    } as AssistantMessage;
  },
}, emitter: { emit: async () => {}, typing: async () => {}, desktopStream: async batch => {
  for (const mutation of batch.mutations) if (mutation.kind === "item_upsert" && mutation.item.kind === "tool") {
    const step = mutation.item.tool; if (step.image_view) {
      steps.set(step.id, step);
      const preview = await store.resolveImagePreview("image-fixture", "image_view", step.image_view.view_id);
      if (preview?.source !== "history") throw new Error("Live image view did not resolve the pending historical image");
      pendingPreviewCount++;
    }
  }
} } });
await runtime.start();
const job: AgentJob = { job_id: "image-turn", session_id: "image-fixture", session_key: "image-fixture", response_route_id: "route",
  response_stream: { tool_use_mode: "full" },
  user_id: "test", conversation_id: "test", is_group: false, message_id: "message", user_input: "Read two pictures", job_kind: "turn",
  sender_nick: "Tester", source: { platform: "desktop" }, raw_data: {}, user_content_blocks: [{ type: "local_file", attachment_id: "image-one", turn_id: "image-turn", path: paths[0]!,
    name: "image-0.png", size_bytes: 1, media_type: "image/png", ts: 1 },
    { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from(await Bun.file(paths[0]!).arrayBuffer()).toString("base64") } }], diagnostics: [], workspace };
try {
  await store.ensureSession({ session_id: job.session_id, source: job.source, workspace });
  await runtime.runTurn(job, { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} });
} finally { await runtime.stop(); await processes.stop(); }
const cold = new SqliteRuntimeStore(join(out, "agent.sqlite3")); await cold.start();
const resolved: Record<string, string> = {};
const previews: Record<string, unknown> = {};
let attachmentPreview: unknown;
let historySteps: ToolStep[];
try {
  const detail = await cold.sessionDetail(job.session_id, { limit: 10 });
  historySteps = detail!.items.flatMap(item => item.kind === "tool" ? [item.tool] : []);
  for (const step of steps.values()) {
    const id = step.image_view!.view_id;
    resolved[id] = (await cold.resolveImageView(job.session_id, id))!.path;
    previews[id] = await cold.resolveImagePreview(job.session_id, "image_view", id);
  }
  attachmentPreview = await cold.resolveImagePreview(job.session_id, "attachment", "image-one");
} finally { await cold.stop(); }
if (pendingPreviewCount < 2) throw new Error("Pending preview coverage did not run");
if (steps.size !== 2) throw new Error(`Expected two real read events, received ${steps.size}`);
await writeFile(join(out, "data.json"), JSON.stringify({ historySteps, steps: [...steps.values()], paths: resolved, previews, attachmentPreview }));
// The dashboard imports CSS and workers with Vite's ?inline, ?url and ?worker queries.
const dashboard = join(root, "apps/dashboard");
const { build } = await import(createRequire(join(dashboard, "package.json")).resolve("vite"));
const fixtures = ["image-views", "sent-attachments"];
const ui = join(out, "ui");
await build({
  root: dashboard, base: "./", logLevel: "error",
  build: {
    outDir: ui, target: "es2022", minify: false, cssCodeSplit: false,
    rollupOptions: {
      input: Object.fromEntries(fixtures.map(name => [name, join(dashboard, "test/features/sessions", `${name}-fixture.tsx`)])),
      output: { entryFileNames: "[name].js", assetFileNames: "assets/[name][extname]" },
    },
  },
});
for (const name of ["preload", ...fixtures]) {
  const entry = name === "preload" ? "apps/desktop/src/preload.ts" : `apps/desktop/test/fixtures/${name}.electron.ts`;
  const result = await Bun.build({ entrypoints: [join(root, entry)], outdir: out,
    naming: `${name}.cjs`, target: "node", format: "cjs", external: ["electron"] });
  if (!result.success) throw new AggregateError(result.logs, `Build failed: ${entry}`);
}
const electron = createRequire(join(root, "apps/desktop/package.json"))("electron") as string;
for (const name of fixtures) {
  const page = join(ui, `${name}.html`);
  await writeFile(page, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./assets/style.css"><div id="root"></div><script type="module" src="./${name}.js"></script>`);
  const child = Bun.spawn([electron, join(out, `${name}.cjs`), join(out, "preload.cjs"), page, join(out, "data.json")],
    { cwd: root, stdout: "inherit", stderr: "inherit", env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
  const code = await child.exited;
  if (code !== 0) throw new Error(`${name} smoke failed with exit code ${code}. Artifacts: ${out}`);
}
