import React from "react";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { partitionSentAttachments } from "../../../src/features/sessions/sent-attachments";
import { ComposerAttachments } from "../../../src/features/sessions/composer/ComposerAttachments";
import { attachmentSuffix } from "../../../src/features/sessions/file-attachment-display";
import { TurnFileList } from "../../../src/features/sessions/rows/TurnFileList";
import type { ConversationRow } from "../../../src/features/sessions/presentation";

const image = { attachment_id: "image", name: "photo.png", size_bytes: 1, media_type: "image/png" };
const file = { attachment_id: "file", name: "report.zip", size_bytes: 1, media_type: "application/zip" };
const noop = async () => {};
function markup(attachments: typeof file[], text = "Message text", status?: string) {
  const row: ConversationRow = { id: "row", groupId: "group", turnId: "turn", kind: "message", createdAt: 1, status,
    item: { kind: "user", id: "row", created_at: 1, revision: 1, display_group_id: "group", text, attachments } };
  return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
    <UnifiedConversationRow row={row} expanded={false} onToggle={() => {}}
      onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} attachmentSessionId="session" />
  </QueryClientProvider>);
}
test("groups images and files without changing their relative order", () => {
  const second = { ...image, attachment_id: "second" };
  expect(partitionSentAttachments([file, image, second])).toEqual({ images: [image, second], files: [file] });
  const html = markup([file, image]);
  expect(html.indexOf('class="sent-image-list"')).toBeLessThan(html.indexOf('class="sent-file-list"'));
  expect(html.indexOf('class="sent-file-list"')).toBeLessThan(html.indexOf('class="message-card role-user"'));
  expect(html).toContain(">ZIP</span>");
});
test("omits empty sections and the text bubble in attachment-only messages", () => {
  expect(markup([file])).not.toContain('class="sent-image-list"');
  expect(markup([image])).not.toContain('class="sent-file-list"');
  expect(markup([file, image], "")).not.toContain('class="message-card role-user"');
  expect(markup([], "text")).not.toContain('class="sent-attachments"');
});
test("queued attachments show one status with the message, including when there is no text", () => {
  const fileOnly = markup([file], "", "queued");
  expect(fileOnly.match(/role="status">已排队/g)).toHaveLength(1);
  expect(fileOnly).not.toContain('class="message-card role-user"');
  const withText = markup([file], "Message text", "queued");
  expect(withText.match(/role="status">已排队/g)).toHaveLength(1);
  expect(withText).toMatch(/<article class="message-card role-user">.*已排队<\/div><\/article>/);
});
test("attachment suffixes use the full last extension and skip dotfiles", () => {
  expect(attachmentSuffix("report.new.XlSx")).toBe("XLSX");
  expect(attachmentSuffix("notes.markdown")).toBe("MARKDOWN");
  expect(attachmentSuffix(".gitignore")).toBe("");
  expect(attachmentSuffix("README")).toBe("");
});
test("all file cards share outline icons and keep the full second line on attachments", () => {
  const attachments = ["orders.csv", "page.html", "old.xls", "new.XlSx", "archive.zip", "notes.markdown", "movie.mp4", "script.py", "archive.zip.bak", "README"]
    .map((name, index) => ({ ...file, attachment_id: `file-${index}`, name }));
  const draft = renderToStaticMarkup(<ComposerAttachments attachments={attachments} />);
  const sent = markup(attachments);
  const files = attachments.map(({ attachment_id, name }) => ({ artifact_id: attachment_id, name, turn_id: "turn", tool_call_id: "call" }));
  const output = renderToStaticMarkup(<TurnFileList files={files} onOpenFile={noop} onRevealFile={noop} />);
  for (const html of [draft, sent, output]) {
    const icons = html.match(/<svg\b[^>]*\bfile-type-icon\b[^>]*>/g) ?? [];
    expect(icons.map(tag => tag.match(/data-file-type="([^"]+)"/)?.[1])).toEqual([
      "table", "web", "spreadsheet", "spreadsheet", "archive", "markdown", "video", "python", "file", "file",
    ]);
    for (const icon of icons) {
      expect(icon).toContain('fill="none"');
      expect(icon).toContain('aria-hidden="true"');
    }
    expect(html).not.toContain("<img");
  }
  for (const html of [draft, sent]) {
    const suffixes = [...html.matchAll(/class="input-attachment-suffix">([^<]+)<\/span>/g)];
    expect(suffixes.map(match => match[1])).toEqual(["CSV", "HTML", "XLS", "XLSX", "ZIP", "MARKDOWN", "MP4", "PY", "BAK"]);
  }
  expect(output).not.toContain("input-attachment-suffix");
  expect(sent.match(/data-testid="sent-file-open"/g)).toHaveLength(attachments.length);
  expect(sent).not.toContain("input-attachment-remove");
});
