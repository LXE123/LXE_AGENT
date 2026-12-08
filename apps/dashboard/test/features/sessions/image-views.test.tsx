import { answer, detail, liveTurn, thinking, tool } from "./conversation-fixture";
import React from "react";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { groupImageViewRows } from "../../../src/features/sessions/image-view-groups";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { conversationItemRow } from "../../../src/features/sessions/presentation";

const view = (id: string) => ({ view_id: id, name: "same.png", media_type: "image/png" });
const readItem = (id:string,status:"running"|"success"|"error"="success",name="read") =>
  tool(id,name,{detail:"same.png",status,image_view:view(id)},{id,turn_id:"t"});
const read = (id:string,status:"running"|"success"|"error"="success") => conversationItemRow(readItem(id,status));
const groups = (rows: ConversationRow[]) => groupImageViewRows(rows).map(row => row.kind === "image_views" ? row.imageRows!.map(r => r.id) : row.id);

test("groups sequential reads, preserves boundaries and deduplicates only repeated identities", () => {
  expect(groups([read("a"), read("b"), read("b")])).toEqual([["a", "b"]]);
  expect(groupImageViewRows([read("a")])[0]!.id).toBe(groupImageViewRows([read("a"), read("b")])[0]!.id);
  for (const boundary of [read("x", "running"), read("x", "error"),
    conversationItemRow(readItem("x","success","exec")),conversationItemRow(answer("x","text")),conversationItemRow(thinking("x","reason"))]) {
    expect(groups([read("a"), boundary, read("b")])).toEqual([["a"], "x", ["b"]]);
  }
  expect(groups([read("a"), { ...read("b"), turnId: "other" }])).toEqual([["a"], ["b"]]);
});

test("call-only saved success and fully persisted results produce the same groups; old calls are not inferred", () => {
  const reads = ["a","b"].map(id=>readItem(id));
  const grouped = (rows:ConversationRow[]) => groupImageViewRows(rows).find(row=>row.kind==="image_views");
  const history = conversationRows(detail(reads),[],[]);
  const live = conversationRows(detail(),[liveTurn(reads,{turn_id:"t"})],[]);
  expect(grouped(live)?.id).toBe(grouped(history)?.id);
  expect(grouped(history)?.imageRows).toHaveLength(2);
  expect(grouped(conversationRows(detail([tool("a","read",{detail:"same.png"})]),[],[]))).toBeUndefined();

});

test("renders one expanded image group without tool detail controls or duplicate read rows", () => {
  const row = groupImageViewRows([read("a"), read("b")])[0]!;
  const noop = async () => {};
  const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
    <UnifiedConversationRow row={row} expanded={false} onToggle={() => {}} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} attachmentSessionId="s" />
  </QueryClientProvider>);
  expect(html).toContain("查看了 2 张图片");
  expect(html.match(/class="sent-image-tile"/g)).toHaveLength(2);
  expect(html).toContain('aria-expanded="true"');
  expect(html).not.toContain("调用详情");
  expect(html).not.toContain("tool-op-summary");
});
