import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const src = resolve(import.meta.dirname, "../../src");

// Check both sides of the design rules, independent of how many calls a page happens to have.
export function files(pattern: string) {
  const paths = [...new Bun.Glob(pattern).scanSync(src)].map(path => path.replaceAll("\\", "/"));
  for (const folder of ["shared/ui/", "features/"]) {
    if (!paths.some(file => file.startsWith(folder))) throw new Error("No " + pattern + " sources in " + folder);
  }
  return paths;
}

export const css = files("**/*.css").map(file => ({
  file,
  text: readFileSync(resolve(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " ")),
}));
export const base = css.find(({ file }) => file === "styles/base.css")!.text;

export function scripts() {
  return files("**/*.{ts,tsx}").map(file => ({ file, text: readFileSync(resolve(src, file), "utf8") }));
}
