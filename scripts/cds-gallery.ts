// Local component gallery preview with sample data. No production RPC.
// The automated state checks run in apps/dashboard/test/behavior/cds-gallery.test.ts.
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";

const dashboard = resolve(import.meta.dirname, "../apps/dashboard");
const require = createRequire(resolve(dashboard, "package.json"));
const buildDir = mkdtempSync(resolve(tmpdir(), "lxe-cds-gallery-build-"));
let server: ReturnType<typeof Bun.serve> | undefined;
let stopTimer: ReturnType<typeof setTimeout> | undefined;
const cleanup = () => {
  if (stopTimer) clearTimeout(stopTimer);
  server?.stop(true);
  rmSync(buildDir, { recursive: true, force: true, maxRetries: 5 });
};
process.once("SIGINT", () => { cleanup(); process.exit(0); });
process.once("SIGTERM", () => { cleanup(); process.exit(0); });
try {
  const { build } = await import(require.resolve("vite"));
  const { default: react } = await import(require.resolve("@vitejs/plugin-react"));
  await build({ root: dashboard, configFile: false, base: "./", logLevel: "error",
    plugins: [react()], resolve: { dedupe: ["react", "react-dom"] },
    build: { outDir: buildDir, emptyOutDir: true, target: "es2022",
      rollupOptions: { input: resolve(dashboard, "test/behavior/cds-gallery.html") } } });
  server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.method !== "GET") return new Response("Read-only gallery", { status: 405 });
    const filePath = resolve(buildDir, "." + decodeURIComponent(new URL(request.url).pathname));
    if (!filePath.startsWith(buildDir + sep)) return new Response("Not found", { status: 404 });
    const file = Bun.file(filePath);
    return await file.exists() ? new Response(file) : new Response("Not found", { status: 404 });
  } });
  console.log(`CDS gallery: http://127.0.0.1:${server.port}/test/behavior/cds-gallery.html`);
  console.log("Local sample data only. Preview closes in 10 minutes; Ctrl+C closes it now.");
  await new Promise<void>(done => { stopTimer = setTimeout(done, 600_000); });
} finally { cleanup(); }
