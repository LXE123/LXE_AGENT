import { answer, detail, liveTurn, thinking, tool } from "./conversation-fixture";
import React from "react";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { groupImageViewRows } from "../../../src/features/sessions/image-view-groups";
import { batchId, conversationLayout } from "../../../src/features/sessions/conversation-layout";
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

test("tools, thought and image reads share one summary, counting unique views across the whole run", () => {
  const call = (id: string) => conversationItemRow(tool(id, "exec", {}, { turn_id: "t" }));
  const note = conversationItemRow(thinking("note", "Checking", { turn_id: "t" }));
  const rows = [call("one"), call("two"), read("a"), { ...read("b"), groupId: "other" }, note,
    read("a"), read("c"), conversationItemRow(tool("send", "send_files", {}, { turn_id: "t" }))];
  const id = batchId(rows[0]!.id);
  const folded = conversationLayout(rows);
  expect(folded.rows.map(row => row.id)).toEqual([id]);
  expect(folded.rows[0]!.toolBatch).toMatchObject({
    actions: [{ action: "run", count: 2 }, { action: "images", count: 3 }],
    more: 1, failures: 0, groupIds: ["g", "other"], expanded: false,
  });
  const open = conversationLayout(rows, new Map([[id, true]]));
  expect(open.rows.map(row => row.id)).toEqual([id, rows[0]!.id, rows[1]!.id, "a", "note", "c", rows.at(-1)!.id]);
  expect(open.rows[3]?.imageRows?.map(image => image.id)).toEqual(["a", "b"]);
  expect(open.layoutAt(3)).toMatchObject({ joinsPrevious: true, joinsNext: true, paddingBottom: 0 });
  expect(open.layoutAt(5)).toMatchObject({ joinsPrevious: true, joinsNext: true, paddingBottom: 0 });
  expect(open.batchOwners.get("c")).toBe(id);
});

test("the leading read keeps the batch key across success, errors and a streaming thought", () => {
  const note = conversationItemRow(thinking("note", "Checking", { turn_id: "t" }));
  const live = conversationItemRow(thinking("note", "Checking", { turn_id: "t", status: "streaming" }));
  const id = batchId("a");
  const pending = conversationLayout([read("a", "running"), note]);
  expect(pending.rows[0]).toMatchObject({ id, toolBatch: { expanded: true, running: true } });
  expect(conversationLayout([read("a"), live], new Map([[id, false]])).rows.map(row => row.id)).toEqual([id, "note"]);
  expect(conversationLayout([read("a"), note]).rows[0]).toMatchObject({
    id, toolBatch: { expanded: false, actions: [{ action: "images", count: 1 }] },
  });
  expect(conversationLayout([read("a"), note], new Map([[id, true]])).rows.map(row => row.id)).toEqual([id, "a", "note"]);
  expect(conversationLayout([read("a", "error"), note]).rows[0]).toMatchObject({
    id, toolBatch: { failures: 1, actions: [{ action: "read", count: 1 }] },
  });
  const progress = conversationItemRow(answer("progress", "Checked", { turn_id: "t", presentation: "process" }));
  expect(conversationLayout([read("a"), progress, note, read("b")]).rows.map(row => row.id))
    .toEqual(["a", "progress", batchId("note")]);
  const replay = conversationLayout([read("a"), progress, note, read("a"), { ...note, id: "next" }]);
  expect(replay.rows.map(row => row.id)).toEqual(["a", "progress", "note"]);
  expect(replay.rows[2]?.thinkingParts).toHaveLength(2);
});

test("a run of only images has one closed disclosure and opens directly to its thumbnails", () => {
  const rows = conversationLayout([read("a"), read("b")]).rows;
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  const noop = async () => {};
  const render = (expanded: boolean) => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
    <UnifiedConversationRow row={row} expanded={expanded} onToggle={() => {}} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} attachmentSessionId="s" />
  </QueryClientProvider>);
  const closed = render(false);
  expect(closed).toContain("查看了 2 张图片");
  expect(closed).toContain('aria-expanded="false"');
  expect(closed).not.toContain('sent-image-tile');
  const html = render(true);
  expect(html).toContain("查看了 2 张图片");
  expect(html.match(/class="sent-image-tile"/g)).toHaveLength(2);
  expect(html).toContain('aria-expanded="true"');
  expect(html).not.toContain("调用详情");
  expect(html).not.toContain("tool-op-summary");
});
