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

const keys = new Map(["Enter", "Escape", "Tab", "Backspace", "Delete", "Insert", "Space", "Up", "Down",
  "Left", "Right", "Home", "End", "PageUp", "PageDown", ...Array.from({ length: 12 }, (_, i) => "F" + (i + 1))]
  .map(key => [key.toLowerCase(), key]));
keys.set("return", "Enter");
keys.set("esc", "Escape");
keys.set("plus", "+");
for (const key of ["Up", "Down", "Left", "Right"]) keys.set("arrow" + key.toLowerCase(), key);

// Electron maps accelerator characters to a US keyboard. Match the char
// event to the shifted keydown, including punctuation such as Shift+1.
const plain = "1234567890-=[]\\;',./`";
const shifted = "!@#$%^&*()_+{}|:\"<>?~";

function parseKey(token: string) {
  const parts = (token === "+" || token.endsWith("++") ? token.slice(0, -1) + "Plus" : token).split("+");
  const last = parts.pop()!;
  if (!last || parts.some(part => !part)) throw new Error("Invalid key combination");
  const mods = modifiers(parts.join("+"));
  const keypad = /^(kp_enter|numpadenter)$/i.test(last);
  const keyCode = keypad ? "Enter" : keys.get(last.toLowerCase()) ?? (/^[!-~]$/.test(last) ? last.toUpperCase() : undefined);
  if (!keyCode) throw new Error(`Unsupported key: ${last}`);
  const shift = mods.includes("shift");
  const commands = mods.filter(mod => mod !== "shift");
  const platformKey = process.platform === "darwin" ? "meta" : "control";
  const primary = commands.length === 1 && commands[0] === platformKey;
  const selectAll = primary && !shift && keyCode === "A";
  // Limit command chords to in-page editing. Never route clipboard, app or
  // window shortcuts (including Shift+Insert and Alt+F4) to the desktop.
  if (commands.length) {
    const editing = primary && (["B", "I", "U", "Z", "Y"].includes(keyCode) || selectAll);
    const arrow = ["Left", "Right"].includes(keyCode) && (commands[0] === "control" || process.platform === "darwin");
    const navigation = ["Enter", "Backspace", "Delete", "Up", "Down", "Home", "End", "PageUp", "PageDown"].includes(keyCode);
    if (commands.length > 1 || !(editing || arrow || navigation)) throw new Error("Clipboard and application shortcuts are unavailable");
  }
  if (shift && (keyCode === "Insert" || keyCode === "Delete")) throw new Error("Clipboard and application shortcuts are unavailable");
  const down: KeyboardInputEvent = { type: "keyDown", keyCode, modifiers: keypad ? [...mods, "iskeypad"] : mods };
  let char: string | undefined;
  if (!commands.length) {
    if (keyCode === "Enter") char = "\r";
    else if (keyCode === "Space") char = " ";
    else if (keyCode.length === 1) {
      char = last.length === 1 ? last : keyCode;
      if (shift) char = shifted[plain.indexOf(keyCode)] ?? keyCode;
    }
  }
  return { down, char, selectAll };
}

export function parseKeys(text: string, repeat: number) {
  const tokens = text.trim().split(/\s+/);
  if (tokens.length * repeat > 100) throw new Error("At most 100 keystrokes per call");
  // Parse the entire sequence before sending any part of it.
  const sequence = tokens.map(parseKey);
  return Array.from({ length: repeat }, () => sequence).flat();
}
