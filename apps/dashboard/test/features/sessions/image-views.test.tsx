import { answer, detail, liveTurn, thinking, tool } from "./conversation-fixture";
import React from "react";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { ImageViewGallery } from "../../../src/features/sessions/image-views";
import { ToolBatchToggle } from "../../../src/features/sessions/rows/ProcessRow";
import { batchId, conversationLayout } from "../../../src/features/sessions/conversation-layout";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { conversationItemRow } from "../../../src/features/sessions/presentation";

const view = (id: string) => ({ view_id: id, name: "same.png", media_type: "image/png" });
const readItem = (id:string,status:"running"|"success"|"error"="success",name="read") =>
  tool(id,name,{detail:"same.png",status,image_view:view(id)},{id,turn_id:"t"});
const read = (id:string,status:"running"|"success"|"error"="success") => conversationItemRow(readItem(id,status));
const groups = (rows: ConversationRow[]) => conversationLayout(rows).rows.flatMap(row =>
  (row.toolBatch?.images ?? (row.standaloneStep ? row.imageSelection?.views : null) ?? []).map(image => image.view_id));

test("preserves separate read identities and limits navigation to a batch in one turn", () => {
  expect(groups([read("a"), read("b"), read("b")])).toEqual(["a", "b"]);
  for (const boundary of [read("x", "running"), read("x", "error"), conversationItemRow(readItem("x","success","exec"))]) {
    expect(groups([read("a"), boundary, read("b")])).toEqual(["a", "b"]);
  }
  const message = conversationItemRow(answer("x", "text", { turn_id: "t" }));
  for (const rows of [[read("a"), message, read("b")], [read("a"), { ...read("b"), turnId: "other" }]]) {
    const selections = conversationLayout(rows).rows.flatMap(row => row.imageSelection ?? []);
    expect(selections.map(({ views }) => views.map(image => image.view_id))).toEqual([["a"], ["b"]]);
  }
});

test("call-only saved success and fully persisted results produce the same groups; old calls are not inferred", () => {
  const reads = ["a","b"].map(id=>readItem(id));
  const history = conversationRows(detail(reads),[],[]);
  const live = conversationRows(detail(),[liveTurn(reads,{turn_id:"t"})],[]);
  expect(groups(live)).toEqual(["a","b"]);
  expect(groups(history)).toEqual(groups(live));
  expect(groups(conversationRows(detail([tool("a","read",{detail:"same.png"})]),[],[]))).toEqual([]);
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
  expect(open.rows.map(row => row.id)).toEqual([id, rows[0]!.id, rows[1]!.id, "a", "b", "note", "c", rows.at(-1)!.id]);
  const selections = open.rows.flatMap(row => row.imageSelection ?? []);
  expect(selections.map(s => s.index)).toEqual([0, 1, 2]);
  expect(selections[0]!.views).toEqual(["a", "b", "c"].map(view));
  expect(selections.every(s => s.views === open.rows[0]!.toolBatch!.images)).toBe(true);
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

test("the last three thumbnails share a folded summary and return to their own rows on expansion", () => {
  const rows = ["a","b","c","d","e","f"].map(id => read(id));
  const noop = async () => {};
  const render = (expanded: boolean) => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
    <ImageViewGallery sessionId="s">
      {conversationLayout(rows, new Map([[batchId("a"), expanded]])).rows.map(row => row.toolBatch
        ? <ToolBatchToggle key={row.id} batch={row.toolBatch} onToggle={noop} />
        : <UnifiedConversationRow key={row.id} row={row} expanded={false} onToggle={noop} onOpenFile={noop}
            onRevealFile={noop} onOpenAttachment={noop} attachmentSessionId="s" />)}
    </ImageViewGallery>
  </QueryClientProvider>);
  const closed = render(false);
  expect(closed).toContain("查看了 6 张图片");
  expect(closed).toContain(">+3<");
  expect(closed.match(/class="image-view-thumbnail"/g)).toHaveLength(3);
  expect(closed).not.toContain("tool-op-summary");
  const open = render(true);
  expect(open).not.toContain("image-view-more");
  expect(open.match(/class="image-view-thumbnail"/g)).toHaveLength(6);
  expect(open.match(/class="process-with-image"/g)).toHaveLength(6);
  expect(open).not.toContain("tool-batch-with-images");
});
