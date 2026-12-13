import { expect, test } from "bun:test";
import { formatConversationDuration, liveThinkingPreview, thinkingParagraphs, thinkingPreview } from "../../../src/features/sessions/typography";

test("conversation duration shows elapsed whole seconds without spaces or zero units", () => {
  for (const [ms, expected] of [[486000,"8m6s"],[3723000,"1h2m3s"],[48000,"48s"],[60000,"1m"],[3600000,"1h"],[3601000,"1h1s"],[59999,"59s"],[3599999,"59m59s"],[500,"0s"],[1200,"1s"],[1999,"1s"],[2000,"2s"],[0,"0s"],[-1,"0s"]] as const) {
    expect(formatConversationDuration(ms)).toBe(expected);
  }
});
test("thinking blank lines become paragraph boundaries while line breaks and indentation survive", () => {
  expect(thinkingParagraphs("first\r\n\r\nsecond\r\n  indented\r\n \r\n\r\nthird")).toEqual(["first","second\n  indented","third"]);
  expect(thinkingParagraphs("\n\n  preserved\n\n")).toEqual(["  preserved"]);
  expect(thinkingParagraphs("")).toEqual([]);
});

test("folded thinking flows across line breaks, paragraphs and parts without a character cutoff", () => {
  expect(thinkingPreview([{ text: "  \n" }, { text: "\r\n  查看文件  \r\n继续\n\n  核对" }, { text: "第三段" }]))
    .toBe("查看文件 继续 核对 第三段");
  expect(thinkingPreview([{ text: "" }, { text: "  \n\t" }])).toBe("");
  const prefix = "i".repeat(160) + "📄";
  expect(thinkingPreview([{ text: prefix + "\n第二行" }])).toBe(prefix + " 第二行");
});

test("live previews keep a bounded tail, including earlier parts when the last part is short", () => {
  const start = [{ text: "  First\nline.\n" }, { text: "   Second\tline.  " }];
  expect(liveThinkingPreview(start)).toBe(thinkingPreview(start));
  const long = [{ text: "prefix " + "x".repeat(100_000) + " final" }, { text: "\n".repeat(5000) + "detail" }];
  const tail = liveThinkingPreview(long);
  expect(tail).toEndWith("final detail");
  expect(tail.length).toBeLessThanOrEqual(2048);
  expect(thinkingPreview(long)).toStartWith("prefix ");
  const emoji = liveThinkingPreview([{ text: "a".repeat(1023) + "📄" + "b".repeat(1023) }]);
  expect(emoji).toStartWith("📄");
});
