import { useLayoutEffect, useState } from "react";
import type { DesktopFilesApi, FileMetadata, LxeDesktopBridge, SessionFileRef } from "@lxe/desktop-protocol";
import { FilePreviewLayout, PreviewHeaderActions, usePreviewSidebar } from "../../src/features/file-preview/Sidebar";
import { FilePreviewError, setFileBridgeForTests } from "../../src/features/file-preview/api";
import { emptyLayout, type PreviewTab } from "../../src/features/file-preview/layout-state";
import { SegmentedControl } from "../../src/shared/ui/choice";
import { Button } from "../../src/shared/ui/button";

const report = "十二月各仓库存与下周补货建议（按到货日期和仓库汇总）.md";
const script = "inventory.ts";
const missing = "旧版清单.txt";
const files = [report, script, missing];
const contents = new Map([
  [report, [
    "# 本周库存概览", "", "本次核对了 **3 个仓库**，其中西仓需要在周五前补货。", "",
    "| 仓库 | 可用库存 | 建议补货 |", "| --- | ---: | ---: |", "| 东仓 | 1,240 | 0 |", "| 西仓 | 320 | 480 |", "| 南仓 | 850 | 0 |",
    "", "## 到货安排", "", "1. 周三确认西仓的在途数量。", "2. 周五到货后，按实际签收数更新库存。",
  ].join("\n")],
  [script, [
    "type Stock = { available: number; target: number };", "",
    "export function replenishment(stock: Stock) {", "  return Math.max(0, stock.target - stock.available);", "}", "",
    "const west = { available: 320, target: 800 };", "console.log(replenishment(west));",
  ].join("\n")],
]);

function metadata(ref: SessionFileRef, operation: string): FileMetadata {
  const name = ref.kind === "workspace" ? ref.path : "";
  const text = contents.get(name);
  if (!text) throw new FilePreviewError({ kind: "not_found", operation, diagnostic: "ENOENT: /reports/" + name });
  return { key: name, name, displayPath: "/reports/warehouse/december/" + name, size: new TextEncoder().encode(text).length, version: "1",
    kind: name === report ? "markdown" : "text", extension: name === report ? ".md" : ".ts", source: "current_file" };
}

function sampleBridge(showOpen: () => void): DesktopFilesApi {
  return {
    call: (async request => {
      switch (request.operation) {
        case "focus-preview": case "release": return;
        case "stat": return metadata(request.input.ref, request.operation);
        case "prepare": {
          const info = metadata(request.input.ref, request.operation);
          return { handle: info.key, metadata: info, missingFonts: [] };
        }
        case "applications": return [{ id: "editor", name: "示例编辑器", default: true, icon: null }];
        case "open": return showOpen();
        case "watch-directory": case "directory-version": return { version: "1" };
        case "list": return { entries: files.map(name => ({ name, path: name, kind: "file" })), next: null };
        default: throw new Error("Unexpected sample file operation: " + request.operation);
      }
    }) as DesktopFilesApi["call"],
    async read() { throw new Error("The sample only includes text files"); },
    async readText(handle) {
      const text = contents.get(handle)!;
      const lines = text.split("\n").length;
      return { text, lines, page: 1, offset: 1, next: lines + 1, eof: true, version: "1" };
    },
  };
}

function SampleFiles() {
  const preview = usePreviewSidebar()!;
  return <div className="gallery-preview-files">
    <PreviewHeaderActions />
    <p className="sample-caption">示例文件</p>
    {files.map((path, index) => <Button key={path} variant="ghost" size="sm"
      onClick={() => void preview.open({ kind: "workspace", session_id: preview.session, path })}>
      {index === 0 ? "库存报告" : path}
    </Button>)}
  </div>;
}

export function PreviewSample({ theme }: { theme: string }) {
  const sessionId = "cds-preview-" + theme;
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState("auto");
  const [notice, setNotice] = useState("");
  useLayoutEffect(() => {
    if (window.lxe) throw new Error("The preview sample needs an isolated gallery frame");
    // The gallery has no native terminal, browser or external applications.
    window.lxe = {
      tools: { subscribe: () => () => {}, call: async ({ operation }: { operation: string }) => {
        if (!operation.endsWith(".close")) throw new Error("画廊仅支持文件预览");
      } },
    } as unknown as LxeDesktopBridge;
    setFileBridgeForTests(sampleBridge(() => setNotice("示例文件不会在外部应用中打开")));
    const tabs: PreviewTab[] = files.map(name => ({
      key: name, name, ref: { kind: "workspace", session_id: sessionId, path: name },
    }));
    localStorage.setItem("lxe.file-preview.v1." + sessionId, JSON.stringify({ ...emptyLayout(), tabs, active: report, shown: true }));
    setReady(true);
    return () => { setFileBridgeForTests(); delete window.lxe; };
  }, [sessionId]);

  return <>
    <div className="gallery-preview-options">
      <SegmentedControl label="预览区域宽度" size="sm" value={width} onChange={setWidth}
        options={[{ value: "auto", label: "自适应" }, { value: "narrow", label: "窄窗", title: "320 px" }]} />
      <span role="status">{notice}</span>
    </div>
    <div className="gallery-preview" data-width={width}>
      {ready && <FilePreviewLayout sessionId={sessionId}><SampleFiles /></FilePreviewLayout>}
    </div>
  </>;
}
