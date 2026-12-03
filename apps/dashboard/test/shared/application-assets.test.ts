import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("the document favicon resolves to the bundled small-size application SVG", async () => {
  const root = resolve(import.meta.dir, "../..");
  const icons: Array<{ href: string | null; type: string | null }> = [];
  await new HTMLRewriter().on('link[rel="icon"]', { element(element) {
    icons.push({ href: element.getAttribute("href"), type: element.getAttribute("type") });
  } }).transform(new Response(await Bun.file(resolve(root, "index.html")).text())).text();
  expect(icons).toEqual([{ href: "/src/assets/brand/lxe-agent-favicon.svg", type: "image/svg+xml" }]);
  const svg = await Bun.file(resolve(root, "." + icons[0]!.href)).text();
  expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"');
  expect(svg).toContain('fill="#EE7130"');
  expect(svg.match(/fill="#FFF4E8"/g)).toHaveLength(2);
});
