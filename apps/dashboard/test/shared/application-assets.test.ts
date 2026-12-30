import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("the document favicon resolves to the LR application artwork", async () => {
  const root = resolve(import.meta.dir, "../..");
  const icons: Array<{ href: string | null; type: string | null }> = [];
  await new HTMLRewriter().on('link[rel="icon"]', { element(element) {
    icons.push({ href: element.getAttribute("href"), type: element.getAttribute("type") });
  } }).transform(new Response(await Bun.file(resolve(root, "index.html")).text())).text();
  expect(icons).toEqual([{ href: "/src/assets/brand/lr.svg", type: "image/svg+xml" }]);
  const svg = await Bun.file(resolve(root, "." + icons[0]!.href)).text();
  expect(svg).toContain("<title>LR</title>");
  expect(svg).toContain('fill="#FD5D01"');
  expect(svg).toContain('id="monogram"');
  expect(svg).toContain('id="wave"');
});
