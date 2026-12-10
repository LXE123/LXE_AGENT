// Manual, from the repository root (use the same Chromium build and installed fonts):
// bun apps/dashboard/test/behavior/style-snapshot.ts --out /tmp/before.jsonl
// bun apps/dashboard/test/behavior/style-snapshot.ts --compare /tmp/before.jsonl /tmp/after.jsonl
// One JSON record per page/theme/viewport. Each style is a lossless patch against base
// (null removes a property). Elements and their generated pseudos reference this dictionary.
import { createRequire } from "node:module";
import { createReadStream, mkdtempSync, renameSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { buildCatalogGuest, serveRenderer } from "./renderer-server";

type Properties = Record<string, string | null>;
interface ElementStyle {
  key: string;
  box: number[];
  style: number;
  before?: number;
  after?: number;
}
interface Snapshot {
  page: string;
  theme: string;
  width: number;
  height: number;
  base: Properties;
  styles: Properties[];
  elements: ElementStyle[];
}

async function capture(destination: string) {
  const directory = mkdtempSync(join(tmpdir(), "lxe-style-snapshot-"));
  const staging = mkdtempSync(join(dirname(resolve(destination)), ".lxe-snapshot-"));
  let fixture: Awaited<ReturnType<typeof serveRenderer>> | undefined;
  try {
    const output = join(staging, "snapshot.jsonl");
    // Computed CSS can contain absolute asset URLs. Keep the origin stable.
    fixture = await serveRenderer(join(directory, "build"), 41973);
    await buildCatalogGuest(directory);
    const electron = createRequire(import.meta.url)(resolve(import.meta.dirname, "../../../desktop/node_modules/electron"));
    const env: NodeJS.ProcessEnv = { ...process.env, LXE_STYLE_SNAPSHOT: output };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = Bun.spawn([electron, join(import.meta.dirname, "runner.cjs"), "style-snapshot", directory, fixture.url],
      { env, stdout: "inherit", stderr: "inherit" });
    const status = await child.exited;
    if (status !== 0) throw new Error(`Renderer exited with ${status}`);
    renameSync(output, destination);
  } finally {
    fixture?.server.stop(true);
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
    rmSync(staging, { recursive: true, force: true });
  }
}

function lines(path: string) {
  return createInterface({ input: createReadStream(path), crlfDelay: Infinity })[Symbol.asyncIterator]();
}

async function compare(left: string, right: string) {
  const before = lines(left), after = lines(right);
  let differences = 0, states = 0;
  const diff = (key: string, prop: string, a: unknown, b: unknown) => {
    console.log(`${key}  ${prop}  ${JSON.stringify(a) ?? "<missing>"} → ${JSON.stringify(b) ?? "<missing>"}`);
    differences++;
  };
  const label = (s: Snapshot) => `${s.page} ${s.theme} ${s.width}×${s.height}`;
  while (true) {
    const [a, b] = await Promise.all([before.next(), after.next()]);
    if (a.done && b.done) break;
    states++;
    const l: Snapshot | undefined = a.done ? undefined : JSON.parse(a.value);
    if (l && (!l.elements?.length || !l.styles?.length || !l.base)) throw new Error(`Empty record at line ${states}`);
    if (l && !b.done && a.value === b.value) continue;
    const r: Snapshot | undefined = b.done ? undefined : JSON.parse(b.value);
    if (!l || !r || label(l) !== label(r)) {
      diff(`state ${states}`, "page/theme/viewport", l && label(l), r && label(r));
      continue;
    }
    const name = label(l);
    const previous = new Map(l.elements.map((el, i) => [el.key, { el, i }]));
    for (const [index, el] of r.elements.entries()) {
      const key = name + " " + el.key;
      const old = previous.get(el.key);
      if (!old) { diff(key, "element", undefined, "present"); continue; }
      previous.delete(el.key);
      if (old.i !== index) diff(key, "document order", old.i, index);
      for (const [i, side] of ["x", "y", "width", "height"].entries()) {
        if (old.el.box[i] !== el.box[i]) diff(key, "box." + side, old.el.box[i], el.box[i]);
      }
      for (const part of ["style", "before", "after"] as const) {
        const x = old.el[part], y = el[part];
        const target = part === "style" ? key : key + "::" + part;
        if (x === undefined || y === undefined) {
          if (x !== y) diff(target, "pseudo", x !== undefined, y !== undefined);
          continue;
        }
        const p = { ...l.base, ...l.styles[x] }, q = { ...r.base, ...r.styles[y] };
        for (const prop of new Set([...Object.keys(p), ...Object.keys(q)])) {
          if (p[prop] !== q[prop] && (p[prop] != null || q[prop] != null)) diff(target, prop, p[prop], q[prop]);
        }
      }
    }
    for (const key of previous.keys()) diff(name + " " + key, "element", "present", undefined);
  }
  if (!states) throw new Error("Empty snapshots");
  console.log(`${states} states, ${differences} differences`);
  return differences === 0 ? 0 : 1;
}

const [mode, ...args] = Bun.argv.slice(2);
if (mode === "--out" && args.length === 1) await capture(args[0]!);
else if (mode === "--compare" && args.length === 2) process.exitCode = await compare(args[0]!, args[1]!);
else throw new Error("Expected --out <file> or --compare <before> <after>");
