/** Flatten only the preview. The row's available width determines where it ends. */
export function thinkingPreview(items: readonly { text: string }[]): string {
  return items.map(item => item.text).join(" ").replace(/\s+/gu, " ").trim();
}

// Retain several lines' worth of text behind the visible tail. Drop old text in
// chunks so small appends still increase the measured width and slide smoothly.
const liveChunk = 1024;
export function liveThinkingPreview(items: readonly { text: string }[]): string {
  let tail = "";
  for (let i = items.length - 1; i >= 0; i--) {
    const text = items[i]!.text;
    if (tail) tail = " " + tail;
    for (let end = text.length; end > 0;) {
      let start = Math.floor((end - 1) / liveChunk) * liveChunk;
      if (start && /[\uDC00-\uDFFF]/u.test(text[start]!)) start--;
      tail = (text.slice(start, end) + tail).replace(/\s+/gu, " ");
      if (tail.length >= liveChunk) return tail.trim();
      end = start;
    }
  }
  return tail.trim();
}

/** Display-only paragraph boundaries; preserve indentation and single line breaks. */
export function thinkingParagraphs(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n(?:[ \t]*\n)*/).filter(paragraph => paragraph.trim().length > 0);
}

/** Compact elapsed time for conversation status, independent of statistics formatting. */
export function formatConversationDuration(value: number): string {
  const ms = Number.isFinite(value) ? Math.max(0, value) : 0;
  const total = Math.floor(ms / 1000);
  if (total === 0) return "0s";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const seconds = total % 60;
  return `${hours ? `${hours}h` : ""}${minutes ? `${minutes}m` : ""}${seconds ? `${seconds}s` : ""}`;
}
