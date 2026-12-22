import type { SessionFileRef } from "@lxe/desktop-protocol";
export interface PreviewTab { key: string; name: string; ref?: SessionFileRef; kind?: "start" | "terminal" | "browser"; url?: string; favicon?: string }
export interface PreviewLayout { tabs: PreviewTab[]; active: string; shown: boolean; expanded: boolean; width: number }
const minimumWidth = 320;
const conversationWidth = 400;
const defaultWidth = 420;

function clampWidth(width: number, maximum: number) {
  return Math.max(minimumWidth, Math.min(maximum, width));
}

// Automatic full width never overwrites the user's preferred width or expansion.
export function previewPanelState(layout: PreviewLayout, sessionId: string, room: number) {
  const visible = layout.shown && !!sessionId;
  const full = layout.expanded || room < minimumWidth + conversationWidth;
  const maxWidth = Math.max(minimumWidth, room - conversationWidth);
  return {
    visible, full, resizable: visible && !full,
    minWidth: minimumWidth, maxWidth, width: clampWidth(layout.width, maxWidth),
    active: layout.tabs.find(tab => tab.key === layout.active),
  };
}

export function resizePreview(layout: PreviewLayout, width: number, maxWidth: number): PreviewLayout {
  return { ...layout, width: clampWidth(width, maxWidth) };
}

export function togglePreview(layout: PreviewLayout, startName: string): PreviewLayout {
  return layout.tabs.length ? { ...layout, shown: !layout.shown } : openStartTab(layout, startName);
}

export function openStartTab(layout: PreviewLayout, name: string) {
  return openTab(layout, { key: "start", name, kind: "start" });
}

export function tabForKey({ tabs, active }: PreviewLayout, key: string): PreviewTab | undefined {
  if (!tabs.length) return;
  if (key === "Home") return tabs[0];
  if (key === "End") return tabs.at(-1);
  if (key !== "ArrowLeft" && key !== "ArrowRight") return;
  const index = tabs.findIndex(tab => tab.key === active);
  const offset = key === "ArrowRight" ? 1 : -1;
  return tabs[(index + offset + tabs.length) % tabs.length];
}

export const emptyLayout = (): PreviewLayout => ({ tabs: [], active: "", shown: false, expanded: false, width: defaultWidth });
export function restoreLayout(storage: Pick<Storage, "getItem"> | undefined, session: string): PreviewLayout {
  try {
    const value = JSON.parse(storage?.getItem(`lxe.file-preview.v1.${session}`) ?? "null");
    if (!value || !Array.isArray(value.tabs)) return emptyLayout();
    const tabs = value.tabs.filter((tab: PreviewTab) => {
      if (typeof tab?.key !== "string" || typeof tab.name !== "string") return false;
      if (tab.key === "tree" || tab.key === "start" || ["terminal", "browser"].includes(tab.kind ?? "")) return true;
      const ref = tab.ref;
      // External file access belongs to a click in the current window.
      if (!ref || ref.session_id !== session || ref.kind === "linked") return false;
      if (ref.kind === "workspace") return typeof ref.path === "string";
      return ["artifact", "attachment", "skill"].includes(ref.kind) && typeof ref.id === "string";
    });
    return { tabs, active: tabs.some((t: PreviewTab) => t.key === value.active) ? value.active : tabs[0]?.key ?? "", shown: value.shown === true && tabs.length > 0, expanded: false, width: Number.isFinite(value.width) ? clampWidth(value.width, 1000) : defaultWidth };
  } catch { return emptyLayout(); }
}
export function openTab(state: PreviewLayout, tab: PreviewTab): PreviewLayout {
  return { ...state, shown: true, active: tab.key, tabs: state.tabs.some(t => t.key === tab.key) ? state.tabs.map(t => t.key === tab.key ? tab : t) : [...state.tabs, tab] };
}
export function closeTab(state: PreviewLayout, key: string): PreviewLayout {
  const index = state.tabs.findIndex(tab => tab.key === key);
  const remaining = state.tabs.filter(tab => tab.key !== key);
  const tabs: PreviewTab[] = remaining.length ? remaining : [{ key: "start", name: "Start", kind: "start" }];
  return { ...state, tabs, active: state.active === key ? tabs[Math.max(0, index - 1)]?.key ?? "" : state.active, shown: !!tabs.length };
}

export function openToolTab(state: PreviewLayout, tab: PreviewTab): PreviewLayout {
  return openTab({ ...state, tabs: state.active === "start" ? state.tabs.filter(item => item.key !== "start") : state.tabs }, tab);
}

export function presentBrowserTab(state: PreviewLayout, tab: PreviewTab, background: boolean, reveal = true): PreviewLayout {
  if (!background) return { ...openToolTab(state, tab), shown: reveal || state.shown };
  if (state.tabs.some(item => item.key === tab.key)) return state;
  return { ...state, tabs: [...state.tabs, tab], active: state.active || tab.key };
}

export function dismissBrowserTab(state: PreviewLayout, id: string): PreviewLayout {
  if (!state.tabs.some(tab => tab.key === id && tab.kind === "browser")) return state;
  return { ...closeTab(state, id), shown: state.shown };
}
