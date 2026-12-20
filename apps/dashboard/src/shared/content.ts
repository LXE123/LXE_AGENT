export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A tool result's payload is usually an Anthropic-style content array whose
 * readable part lives in text blocks. Running JSON.stringify over the array
 * escapes those blocks' newlines into literal \n and buries the output in an
 * envelope, so pull the text out and hand back whatever else was in there
 * untouched — nothing is dropped, the caller renders the residue as JSON.
 */
export function splitContentBlocks(value: unknown): { text: string; residual: unknown[] } {
  if (typeof value === "string") return { text: value, residual: [] };
  if (!Array.isArray(value)) return { text: "", residual: value === undefined ? [] : [value] };
  const texts: string[] = [];
  const residual: unknown[] = [];
  for (const block of value) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      texts.push(block.text);
    } else if (typeof block === "string") {
      texts.push(block);
    } else {
      residual.push(block);
    }
  }
  return { text: texts.join("\n"), residual };
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.setAttribute("readonly", "true");
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.appendChild(textArea);
  textArea.select();
  try {
    if (!document.execCommand("copy")) throw new Error('document.execCommand("copy") returned false');
  } finally {
    document.body.removeChild(textArea);
  }
}
