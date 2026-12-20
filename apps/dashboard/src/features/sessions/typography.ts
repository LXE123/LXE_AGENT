// Let CSS fit the first line. Bound the work and keep the preview text stable
// as more parts arrive far beyond the visible line. Expanded rows use the originals.
const previewWindow = 1024;
export function thinkingPreview(items: readonly { text: string }[]): string {
  let prefix = "";
  for (const { text } of items) {
    if (prefix) prefix += " ";
    for (let start = 0; start < text.length; start += previewWindow) {
      prefix = (prefix + text.slice(start, start + previewWindow)).replace(/\s+/gu, " ").trimStart();
      if (prefix.length >= previewWindow) {
        // Don't split a surrogate pair at the end of the window.
        return prefix.slice(0, previewWindow).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
      }
    }
  }
  return prefix.trimEnd();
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
