import { expect, test } from "bun:test";
import {
  closeTab, dismissBrowserTab, emptyLayout, presentBrowserTab, openTab, openToolTab, previewPanelState, resizePreview,
  restoreLayout, tabForKey, togglePreview, type PreviewTab,
} from "../../../src/features/file-preview/layout-state";

const file = (path: string): PreviewTab => ({
  key: path, name: path, ref: { kind: "workspace", path, session_id: "a" },
});
const first = openTab(emptyLayout(), file("one.md"));

test("only a session with a visible preview can resize it, including at the split boundary", () => {
  expect(previewPanelState(first, "", 900)).toMatchObject({ visible: false, resizable: false });
  expect(previewPanelState(first, "a", 719)).toMatchObject({ visible: true, full: true, resizable: false });
  expect(previewPanelState(first, "a", 720)).toMatchObject({ full: false, resizable: true, width: 320 });
  expect(previewPanelState(first, "a", 1000)).toMatchObject({ width: 420, maxWidth: 600 });
});

test("a temporarily narrow window preserves manual width and expansion", () => {
  const { maxWidth } = previewPanelState(first, "a", 1600);
  const wide = resizePreview(first, 2000, maxWidth);
  expect(wide.width).toBe(1200);
  expect(previewPanelState(wide, "a", 800).width).toBe(400);
  expect(previewPanelState(wide, "a", 1600).width).toBe(1200);
  expect(resizePreview(wide, 10, maxWidth).width).toBe(320);
  const hidden = togglePreview({ ...wide, expanded: true }, "Start");
  expect(previewPanelState(hidden, "a", 900)).toMatchObject({ visible: false, resizable: false });
  expect(previewPanelState(togglePreview(hidden, "Start"), "a", 900))
    .toMatchObject({ full: true, resizable: false, active: file("one.md") });
  expect(restoreLayout({ getItem: () => JSON.stringify(hidden) }, "a"))
    .toMatchObject({ width: 1000, expanded: false, shown: false });
});

test("opening from empty starts a tab, tools replace start and closing selects the previous file", () => {
  const start = togglePreview(emptyLayout(), "开始");
  expect(start.tabs).toEqual([{ key: "start", kind: "start", name: "开始" }]);
  const tree = openToolTab(start, { key: "tree", name: "文件" });
  expect(tree.tabs.map(tab => tab.key)).toEqual(["tree"]);
  const files = openTab(openTab(tree, file("one.md")), file("two.md"));
  const middle = openTab(files, file("one.md"));
  expect(middle.tabs).toEqual(files.tabs);
  expect(closeTab(middle, "one.md").active).toBe("tree");
  expect(closeTab(middle, "tree").active).toBe("one.md");
  expect(closeTab(tree, "tree")).toMatchObject({ shown: true, active: "start" });
});

test("tab keys wrap at both ends and ignore unrelated keys", () => {
  const last = openTab(openTab(first, file("two.md")), file("three.md"));
  expect(tabForKey(last, "ArrowRight")?.key).toBe("one.md");
  expect(tabForKey(last, "Home")?.key).toBe("one.md");
  const atStart = { ...last, active: "one.md" };
  expect(tabForKey(atStart, "ArrowLeft")?.key).toBe("three.md");
  expect(tabForKey(atStart, "End")?.key).toBe("three.md");
  expect(tabForKey(atStart, "ArrowRight")?.key).toBe("two.md");
  expect(tabForKey(atStart, "Tab")).toBeUndefined();
  expect(tabForKey(emptyLayout(), "Home")).toBeUndefined();
});

test("background browser operations preserve the current file, collapsed view and selected tab", () => {
  const start = openTab(emptyLayout(), { key: "file", name: "Report" });
  const tab: PreviewTab = { key: "browser:a", name: "Browser", kind: "browser" };
  const parked = presentBrowserTab({ ...start, shown: false }, tab, true);
  expect(parked).toMatchObject({ shown: false, active: "file" });
  expect(parked.tabs).toHaveLength(2);
  expect(presentBrowserTab(parked, tab, true)).toBe(parked);
  expect(dismissBrowserTab(parked, tab.key)).toEqual({ ...start, shown: false });
  expect(dismissBrowserTab(parked, "file")).toBe(parked);
  const collapsed = presentBrowserTab(parked, tab, false, false);
  expect(collapsed).toMatchObject({ active: tab.key, shown: false });
  const selected = presentBrowserTab(collapsed, tab, false, true);
  expect(selected).toMatchObject({ active: tab.key, shown: true });
  expect(selected.tabs).toHaveLength(2);
  expect(dismissBrowserTab(selected, tab.key)).toEqual(start);
  expect(presentBrowserTab(emptyLayout(), tab, true)).toMatchObject({ active: tab.key, shown: false });
});
