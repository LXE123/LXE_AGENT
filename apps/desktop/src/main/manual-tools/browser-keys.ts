import type { KeyboardInputEvent } from "electron";

type Modifier = "shift" | "control" | "alt" | "meta";
const aliases = new Map<string, Modifier>([
  ["ctrl", "control"], ["control", "control"], ["alt", "alt"], ["shift", "shift"],
  ["cmd", "meta"], ["meta", "meta"], ["win", "meta"], ["windows", "meta"],
]);

export function modifiers(text?: string): Modifier[] {
  if (!text) return [];
  return [...new Set(text.toLowerCase().split("+").map(name => {
    const modifier = aliases.get(name);
    if (!modifier) throw new Error(`Unsupported modifier: ${name}`);
    return modifier;
  }))];
}

const keys = new Map(["Enter", "Escape", "Tab", "Backspace", "Delete", "Space", "Up", "Down",
  "Left", "Right", "Home", "End", "PageUp", "PageDown"].map(key => [key.toLowerCase(), key]));
keys.set("return", "Enter");
keys.set("esc", "Escape");
for (const key of ["Up", "Down", "Left", "Right"]) keys.set("arrow" + key.toLowerCase(), key);

export function parseKeys(text: string, repeat: number) {
  const tokens = text.trim().split(/\s+/);
  if (tokens.length * repeat > 100) throw new Error("At most 100 keystrokes per call");
  // Parse the entire sequence before sending any part of it.
  const sequence = tokens.map(token => {
    const parts = token.split("+"), last = parts.pop()!;
    if (parts.some(part => !part)) throw new Error("Invalid key combination");
    const mods = modifiers(parts.join("+"));
    const keyCode = keys.get(last.toLowerCase()) ?? (/^[a-z0-9]$/i.test(last) ? last.toUpperCase() : undefined);
    if (!keyCode) throw new Error(`Unsupported key: ${last}`);
    const command = mods.includes("control") || mods.includes("meta");
    const selectAll = keyCode === "A" && mods.length === 1 && mods[0] === (process.platform === "darwin" ? "meta" : "control");
    // Keep app shortcuts, native navigation and the system clipboard out of page input.
    if ((!selectAll && (command || mods.includes("alt")) && (keyCode.length === 1 ||
      ["Tab", "Space", "Escape", "Left", "Right"].includes(keyCode))) ||
      (keyCode === "Delete" && mods.includes("shift"))) {
      throw new Error("Clipboard and application shortcuts are unavailable");
    }
    const down: KeyboardInputEvent = { type: "keyDown", keyCode, modifiers: mods };
    const char = command || mods.includes("alt") ? undefined : keyCode === "Enter" ? "\r" : keyCode === "Space" ? " "
      : keyCode.length === 1 ? mods.includes("shift") ? keyCode : last : undefined;
    return { down, char, selectAll };
  });
  return Array.from({ length: repeat }, () => sequence).flat();
}
