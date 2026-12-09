import { resolve, sep } from "node:path";
import { build } from "vite";

export async function serveRenderer(output: string, port = 0) {
  await build({ root: resolve(import.meta.dirname, "../.."), logLevel: "error",
    build: { outDir: output, emptyOutDir: true, target: "es2022", minify: false,
      rollupOptions: { input: [
        resolve(import.meta.dirname, "renderer.html"),
        resolve(import.meta.dirname, "../features/sessions/window-fixture.html"),
        resolve(import.meta.dirname, "../features/sessions/process-fixture.html"),
      ] } } });
  const server = Bun.serve({ hostname: "127.0.0.1", port, async fetch(request) {
    const path = resolve(output, "." + new URL(request.url).pathname);
    if (!path.startsWith(output + sep)) return new Response("Not found", { status: 404 });
    const file = Bun.file(path);
    return await file.exists() ? new Response(file) : new Response("Not found", { status: 404 });
  } });
  return { server, url: `http://127.0.0.1:${server.port}/test/behavior/renderer.html` };
}

export async function buildCatalogGuest(profile: string) {
  const guest = await Bun.build({ entrypoints: [resolve(import.meta.dirname, "../../../desktop/src/main/app-shell/team-skills-view.ts")],
    outdir: profile, naming: "team-skills-view.cjs", target: "node", format: "cjs", external: ["electron"] });
  if (!guest.success) throw new Error(guest.logs.join("\n"));
}
