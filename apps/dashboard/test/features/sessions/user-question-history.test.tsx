import { detail, liveTurn, tool } from "./conversation-fixture";
import React from "react";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { conversationLayout } from "../../../src/features/sessions/conversation-layout";
import { conversationItemRow, conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import type { DesktopConversationTurnPayload } from "../../../src/api/payloads";
import type { UserQuestion } from "@lxe/protocol/user-questions";
import type { ToolStep } from "@lxe/protocol";

const questions = [{ id: "q", question: "Which shop?", options: [{ label: "Shop A", description: "First shop" }, { label: "Shop B" }] }];
const answers = JSON.stringify({ answers: [{ id: "q", selected: ["Shop B"] }] });
const cancellation = "User question cancelled before an answer was accepted";
const failure = "Transport disconnected: request 42";
const noop = async () => {};
function markup(row: ConversationRow, expanded = false) {
  return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
    <UnifiedConversationRow row={row} expanded={expanded} onToggle={() => {}}
      onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} />
  </QueryClientProvider>);
}
function history(result?: { content: string; is_error?: boolean }, state = "completed", items: UserQuestion[] = questions,
  turns: DesktopConversationTurnPayload[] = []) {
  const output = result && {language: "text" as const,content:result.content};
  const item = tool("call","ask_user_question",{status:result ? result.is_error ? "error" : "success" : state==="running"?"running":"error",
    input_block:{language:"json",content:JSON.stringify({questions:items})},
    result_block:result?.is_error ? undefined : output, error_block:result?.is_error ? output : undefined});
  return conversationRows(detail([item]), turns, []).find(row => row.kind === "tool")!;
}

test.each([
  { name: "waiting", result: undefined, turn: "running", status: "running" },
  { name: "cancelled", result: { content: cancellation, is_error: true }, turn: "cancelled", status: "error" },
  { name: "failed", result: { content: failure, is_error: true }, turn: "error", status: "error" },
  { name: "missing result", result: undefined, turn: "completed", status: "error" },
])("$name questions use the collapsed generic tool row and read-only details", ({ result, turn, status }) => {
  const row = history(result, turn);
  const collapsed = markup(row);
  expect(collapsed).toContain('class="tool-op-summary process-summary"');
  expect(collapsed).toContain('aria-expanded="false"');
  expect(collapsed).toContain('>调用工具</span>');
  expect(collapsed).toContain('>ask_user_question</span>');
  expect(collapsed).toContain(`data-tool-status="${status}"`);
  expect(collapsed).not.toContain('class="tool-op-body"');
  expect(collapsed).not.toContain("Which shop?");
  if (result) expect(collapsed).not.toContain(result.content);

  const expanded = markup(row, true);
  expect(expanded).toContain('aria-expanded="true"');
  expect(expanded).toContain('class="tool-op-body"');
  expect(expanded).toContain("Which shop?");
  expect(expanded).toContain("First shop");
  expect(expanded).toContain("Shop B");
  expect(expanded).toContain('aria-label="复制代码"');
  expect(expanded).not.toMatch(/<(form|input|textarea)\b/);
  expect(expanded).not.toContain("提交回答");
  if (result) {
    expect(expanded).toContain('aria-label="复制结果"');
    if (result.is_error) expect(expanded).toContain(result.content);
    else expect(expanded).toContain("answers");
  } else expect(expanded).not.toContain('aria-label="复制结果"');
});

test("accepted answers render a read-only question/answer card without expanding tool JSON", () => {
  for (const expanded of [false, true]) {
    const html = markup(history({ content: answers }), expanded);
    expect(html).toContain('class="user-question-summary"');
    expect(html).toContain("<dt>Which shop?</dt>");
    expect(html).toContain("<dd><div>Shop B</div></dd>");
    expect(html).not.toContain("First shop");
    expect(html).not.toContain("tool-op-summary");
    expect(html).not.toMatch(/<(button|form|input|textarea)\b/);
  }
});

test("answers are matched by ID in question order, including multi-choice, custom text and skipped questions", () => {
  const items: UserQuestion[] = [
    { id: "many", question: "需要哪些输出？", multi_select: true, options: [{ label: "表格" }, { label: "摘要" }] },
    { id: "text", question: "备注？" }, { id: "skip", question: "下一步？" },
  ];
  const content = JSON.stringify({ answers: [
    { id: "skip", selected: [] }, { id: "text", selected: [], custom: "<script>\n保留完整答案" },
    { id: "many", selected: ["表格", "摘要"], custom: "附上来源链接" },
  ] });
  const html = markup(history({ content }, "completed", items));
  expect(html).toContain("<dt>需要哪些输出？</dt><dd><div>表格</div><div>摘要</div><div>附上来源链接</div></dd>");
  expect(html).toContain("&lt;script&gt;\n保留完整答案");
  expect(html).not.toContain("<script>");
  expect(html).toContain('class="user-question-summary-skipped">已跳过</span>');
  expect(html.indexOf("需要哪些输出")).toBeLessThan(html.indexOf("备注？"));
  expect(html.indexOf("备注？")).toBeLessThan(html.indexOf("下一步？"));
});

test("legacy batches and eight-choice answers remain readable without current request limits", () => {
  const labels = Array.from({ length: 8 }, (_, index) => `Old choice ${index + 1}`);
  const items = Array.from({ length: 4 }, (_, index) => ({ id: `q${index}`, question: `Old question ${index}`, multi_select: true,
    options: labels.map(label => ({ label })) }));
  const html = markup(history({ content: JSON.stringify({ answers: items.map(item => ({ id: item.id, selected: labels })) }) }, "completed", items));
  expect(html).toContain("Old question 3");
  expect(html.match(/<div>Old choice 8<\/div>/g)).toHaveLength(4);
});

test.each([
  { answers: [] }, { answers: [{ id: "wrong", selected: ["Shop B"] }] },
  { answers: [{ id: "q", selected: [42] }] }, { answers: [{ id: "q", selected: [], custom: null }] },
  { answers: [{ id: "q", selected: ["Shop A"] }, { id: "q", selected: ["Shop B"] }] },
])("incomplete or unfamiliar answers keep their raw result available: %j", output => {
  const html = markup(history({ content: JSON.stringify(output) }), true);
  expect(html).not.toContain('class="user-question-summary"');
  expect(html).toContain('class="tool-op-body"');
  expect(html).toContain("answers");
});

test("persisted accepted answers remain visible while a live preview omits their arguments", () => {
  const item=tool("call","ask_user_question",{status:"success"});
  expect(markup(history({content:answers},"running",questions,[liveTurn([item])]))).toContain("Shop B");
  const newer = {...item,revision:2,tool:{...item.tool,status:"error" as const}};
  expect(markup(history({content:answers},"running",questions,[liveTurn([newer])]))).toContain('data-tool-status="error"');

});

test("old argument records and unparseable observations stay visible without special parsing", () => {
  const row = history({ content: '{"answers": [truncated]' }, "completed");
  const html = markup(row, true);
  expect(html).toContain("Which shop?");
  expect(html).toContain("[truncated]");
});

test("live questions use the same tool row while waiting and after errors", () => {
  const step = tool("call","ask_user_question",{status:"running",input_block:{language:"json",content:JSON.stringify({questions})}});
  const row=conversationItemRow(step);
  expect(markup(row)).toContain('data-tool-status="running"');
  expect(markup(row)).not.toContain("Which shop?");
  expect(markup(row,true)).toContain("Which shop?");
  row.item = {...step,tool:{...step.tool,status:"error",error_block:{language:"text",content:failure}}};
  expect(markup(row)).toContain('data-tool-status="error"');
  expect(markup(row)).not.toContain(failure);
  expect(markup(row, true)).toContain(failure);
});

test("ordinary tool rows retain their arguments and actual results", () => {
  const row = conversationItemRow(tool("read","read",{detail:"/tmp/report.txt",input_block:{language:"json",content:'{"path":"/tmp/report.txt"}'},
    result_block:{language:"text",content:"original file content"}}));
  const collapsed = markup(row!), expanded = markup(row!, true);
  for (const html of [collapsed, expanded]) {
    expect(html).toContain('class="tool-op-summary process-summary"');
    expect(html).toContain('title="/tmp/report.txt"');
    expect(html).toContain('>report.txt</span>');
  }
  expect(collapsed).not.toContain("original file content");
  expect(expanded).toContain("original file content");
});

test("a single command shows a compact summary and opens directly to its full command and error", () => {
  const command = "cat missing.txt";
  for (const input_block of [undefined, { language: "json" as const, content: JSON.stringify({ command }) }]) {
    const step = tool("exec", "exec", { status: "error", detail: command, input_block,
      error_block: { language: "text", content: "cat: missing.txt: No such file or directory" } });
    const row = conversationLayout([conversationItemRow(step)]).rows[0]!;
    const folded = markup(row);
    expect(folded).toContain("运行 1 条命令");
    expect(folded).toContain("1 项失败");
    expect(folded).not.toContain("missing.txt");
    const opened = markup(row, true);
    expect(opened).toContain('language-bash');
    expect(opened).toContain(command);
    expect(opened).toContain("No such file or directory");
    expect(opened).toContain('aria-label="复制代码"');
    expect(opened).toContain('aria-label="复制结果"');
  }
});

test.each([
  ["x".repeat(80), false], ["x".repeat(81), true], ["echo a\necho b", true],
] as const)("live and saved commands share the same expanded argument layout (%s)", (command, showPrimary) => {
  const input = { command, cwd: "/tmp", note: "long value ".repeat(10), options: { retry: false } };
  const item = tool("exec","exec",{detail:command,status:"running",input_block:{language:"json",content:JSON.stringify(input)}});
  const saved = conversationRows(detail([item]),[],[])[0]!;
  const live = conversationRows(detail(),[liveTurn([structuredClone(item)])],[]).find(row=>row.kind==="tool")!;
  const body = (row: ConversationRow) => markup(row, true).split('class="tool-op-body">')[1]!;
  const details = body(live);
  expect(details).toBe(body(saved!));
  expect(details.includes(command)).toBe(showPrimary);
  expect(details).toContain('class="tool-call-chip-key">cwd');
  expect(details).toContain(input.note);
  expect(details).toContain("retry");
  if (live.item?.kind !== "tool") throw new Error("Missing exec row");
  live.item.tool.input_block!.content = '{"command":"cut off\n… [input truncated]';
  expect(body(live)).toContain("… [input truncated]");
});

test("expanded display blocks preserve script newlines, file syntax, JSON and truncation", () => {
  const code = "const n = 1;\nreturn n + 1;";
  const js = tool("script", "codemode", { input_block: { language: "text", content: code } });
  const read = tool("file", "read", {
    detail: "src/index.ts", input_block: { language: "json", content: '{"path":"src/index.ts"}' },
    result_block: { language: "text", content: "export const foo = 1;\n… [output truncated]" },
  });
  for (const item of [js, read]) {
    const saved = project(item, false);
    expect(saved).toBe(project(item, true));
    if (item === js) {
      expect(saved).toContain("language-javascript");
      expect(saved).toContain(code);
    } else {
      expect(saved).toContain("language-json");
      expect(saved).toContain("language-typescript");
      expect(saved).toContain("… [output truncated]");
    }
  }
  function project(item: typeof js, live: boolean) {
    const rows = live ? conversationRows(detail(), [liveTurn([item])], []) : conversationRows(detail([item]), [], []);
    return markup(rows.find(row => row.kind === "tool")!, true);
  }
});
