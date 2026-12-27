import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve, sep } from "node:path";
import { API } from "typescript/unstable/async";
import { isJsxText, isStringLiteralLikeNode, isTemplateLiteralLikeNode, type Node, type SourceFile } from "typescript/unstable/ast";

function allowsHan(file: string) {
  return file.startsWith("shared/text/") // Module translation tables.
    || file === "features/workbench/skill-task-run.ts"; // Builds a prompt for the model.
}

function offendingText(file: string, source: SourceFile) {
  const errors: string[] = [];
  function visit(node: Node) {
    if ((isStringLiteralLikeNode(node) || isTemplateLiteralLikeNode(node) || isJsxText(node)) && /\p{Script=Han}/u.test(node.text)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      errors.push(`${file}:${line}: ${JSON.stringify(node.text)}`);
    }
    node.forEachChild(visit);
  }
  visit(source);
  return errors;
}

async function scan(root: string, config: string) {
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter(file => /\.tsx?$/.test(file)).map(file => file.split(sep).join("/")).sort();
  const api = new API({ cwd: dirname(config) });
  let snapshot;
  try {
    snapshot = await api.updateSnapshot({ openProjects: [config] });
    const program = snapshot.getProject(config)!.program;
    const errors: string[] = [];
    for (const file of files) {
      const source = await program.getSourceFile(resolve(root, file));
      if (!source) throw new Error("Compiler did not load " + file);
      if (!allowsHan(file)) errors.push(...offendingText(file, source));
    }
    return { files, errors };
  } finally {
    await snapshot?.dispose();
    await api.close();
  }
}

test("renderer UI text lives in the translation tables", async () => {
  const { files, errors } = await scan(resolve(import.meta.dirname, "../src"), resolve(import.meta.dirname, "../tsconfig.json"));
  expect(files).toContain("shared/i18n.tsx");
  for (const extension of [".ts", ".tsx"]) {
    expect(files.some(file => file.startsWith("features/") && file.endsWith(extension)), `missing features/*${extension}`).toBe(true);
  }
  expect(errors).toEqual([]);
});

test("the UI text checker finds literal, template and JSX text and ignores comments", async () => {
  const root = mkdtempSync(resolve(tmpdir(), "lxe-ui-text-"));
  try {
    const config = resolve(root, "tsconfig.json");
    writeFileSync(config, JSON.stringify({ compilerOptions: { jsx: "preserve" }, files: ["example.tsx"] }));
    writeFileSync(resolve(root, "example.tsx"), [
      '// "注释"',
      'const name = "文字";',
      'const label = `名称`;',
      'const summary = `前${name}中${name}后`;',
      'const view = <span>标题{/* 注释 */}</span>;',
    ].join("\n"));
    expect((await scan(root, config)).errors).toEqual([
      'example.tsx:2: "文字"', 'example.tsx:3: "名称"',
      'example.tsx:4: "前"', 'example.tsx:4: "中"', 'example.tsx:4: "后"', 'example.tsx:5: "标题"',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
