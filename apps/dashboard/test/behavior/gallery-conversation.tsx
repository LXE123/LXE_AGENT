import { useCallback, useLayoutEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DesktopFilesApi } from "@lxe/desktop-protocol";
import { setFileBridgeForTests } from "../../src/features/file-preview/api";
import { UnifiedConversationRow } from "../../src/features/sessions/ConversationRows";
import { groupImageViewRows } from "../../src/features/sessions/image-view-groups";
import { conversationRows } from "../../src/features/sessions/presentation";
import { useProcessRows } from "../../src/features/sessions/process";
import { ConversationWindow } from "../../src/features/sessions/virtual-window";
import type { DashboardFontSize } from "../../src/shared/appearance";
import { SegmentedControl } from "../../src/shared/ui/choice";
import { Select } from "../../src/shared/ui/field";
import { OpenMarkdownFileContext } from "../../src/shared/ui/markdown";
import { Toast } from "../../src/shared/ui/toast";
import { sceneHistory, scenes, type Scene } from "./gallery-conversation-data";

// Exercise the chat image loader without granting the frame any workspace access.
const chart = `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="134" viewBox="0 0 460 134">
  <rect width="460" height="134" rx="10" fill="#eef4fa"/>
  <g font-size="14" fill="#263b50" font-family="sans-serif">
    <text x="18" y="36">尺码偏小</text><rect x="95" y="21" width="286" height="18" rx="4" fill="#2f679e"/><text x="392" y="36">52 单</text>
    <text x="18" y="72">颜色不符</text><rect x="95" y="57" width="171" height="18" rx="4" fill="#5486b8"/><text x="277" y="72">31 单</text>
    <text x="18" y="108">物流破损</text><rect x="95" y="93" width="94" height="18" rx="4" fill="#7399bf"/><text x="200" y="108">17 单</text>
  </g>
</svg>`;
const unavailable = async (): Promise<never> => { throw new Error("Unexpected gallery file request"); };
const noAction = () => {};
const noPage = async () => {};

function Transcript({ scene }: { scene: Scene }) {
  const [rows] = useState(() => groupImageViewRows(conversationRows(sceneHistory(scene), [], [])));
  const process = useProcessRows(rows, scene);
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  const toggle = useCallback((id: string) => setExpanded(current => new Map(current).set(id, !current.get(id))), []);
  const [notice, setNotice] = useState("");
  const open = useCallback(async () => setNotice("示例文件仅供展示"), []);
  const reveal = useCallback(async () => setNotice("示例文件没有本地路径"), []);
  const fork = useCallback(() => setNotice("已模拟从此处分支"), []);
  return <OpenMarkdownFileContext.Provider value={{ sessionId: scene, directory: "/fixture", open }}>
    <ConversationWindow rows={process.rows} hasOlder={false} hasNewer={false} loadOlder={noPage} loadNewer={noPage}
      jumpToLatest={noAction} onVisibleGroups={noAction} pageError=""
      renderRow={row => <UnifiedConversationRow row={row}
        expanded={row.kind === "process" ? process.states.get(row.id)?.expanded ?? false : expanded.get(row.id) ?? false}
        onToggle={row.kind === "process" ? process.toggle : toggle}
        onOpenFile={open} onRevealFile={reveal} onOpenAttachment={open} onFork={fork} />} />
    {notice && <Toast tone="neutral" duration={2000} onDismiss={() => setNotice("")}>{notice}</Toast>}
  </OpenMarkdownFileContext.Provider>;
}

export function ConversationSample() {
  const [client] = useState(() => new QueryClient());
  const [scene, setScene] = useState<Scene>("full");
  const [width, setWidth] = useState("auto");
  const [size, setSize] = useState<DashboardFontSize>("standard");
  useLayoutEffect(() => {
    setFileBridgeForTests({
      call: (async request => {
        if (request.operation !== "read-workspace-image" || request.input.path !== "reports/reasons.svg") return unavailable();
        return { bytes: new TextEncoder().encode(chart), extension: ".svg" };
      }) as DesktopFilesApi["call"],
      read: unavailable, readText: unavailable,
    });
    return () => setFileBridgeForTests();
  }, []);
  useLayoutEffect(() => { document.documentElement.dataset.fontSize = size; }, [size]);

  return <QueryClientProvider client={client}>
    <div className="gallery-conversation-options">
      <Select size="sm" aria-label="消息场景" value={scene} onChange={event => setScene(event.target.value as Scene)}>
        {Object.entries(scenes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
      <SegmentedControl label="消息栏宽度" size="sm" value={width} onChange={setWidth}
        options={[{ value: "auto", label: "自适应" }, { value: "narrow", label: "窄栏", title: "360 px" }]} />
      <SegmentedControl<DashboardFontSize> label="字号" size="sm" value={size} onChange={setSize}
        options={[{ value: "small", label: "小" }, { value: "standard", label: "标准" }, { value: "large", label: "大" }]} />
    </div>
    <div className="gallery-conversation" data-width={width} data-scene={scene}>
      <Transcript key={scene} scene={scene} />
    </div>
  </QueryClientProvider>;
}
