import { memo, useRef, type KeyboardEvent, type RefObject } from "react";
import type { FileMetadata, SessionFileRef } from "@lxe/desktop-protocol";
import { useUiText } from "../../shared/i18n";
import { Notice } from "../../shared/ui/notice";
import { DocumentViewer } from "./DocumentViewer";
import { FileTree } from "./FileTree";
import { BrowserPanel, StartPanel, TerminalPanel, toolBridge } from "./ToolPanels";
import { focusSelectedTab, PreviewTabs, tabId } from "./PreviewTabs";
import { closeTab, openStartTab, openToolTab, resizePreview, type PreviewLayout, type PreviewTab, type previewPanelState } from "./layout-state";
import { forgetReadingTab, readingState } from "./reading-state";

type Props = {
  sessionId: string;
  layout: PreviewLayout;
  panel: ReturnType<typeof previewPanelState>;
  id: string;
  slide: boolean;
  surfaceRef: RefObject<HTMLElement | null>;
  frame: RefObject<HTMLDivElement | null>;
  hideRef: RefObject<HTMLButtonElement | null>;
  toolError: string;
  setToolError(error: string): void;
  update(change: (layout: PreviewLayout) => PreviewLayout): void;
  cancelPendingOpen(): void;
  hide(): void;
  open(ref: SessionFileRef, name: string, target: "sidebar"): Promise<void>;
  canonicalize(ref: SessionFileRef, info: FileMetadata): void;
};

function PreviewResizer({ panel, frame, update }: Pick<Props, "panel" | "frame" | "update">) {
  const t = useUiText().filePreview;
  const resize = (width: number) => update(layout => resizePreview(layout, width, panel.maxWidth));
  return <div className="file-preview-resizer" role="separator" tabIndex={0} aria-label={t.resize}
    aria-orientation="vertical" aria-valuenow={Math.round(panel.width)} aria-valuemin={panel.minWidth} aria-valuemax={panel.maxWidth}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      resize(panel.width + (event.key === "ArrowLeft" ? 20 : -20));
    }}
    onPointerDown={event => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        resize((frame.current?.getBoundingClientRect().right ?? 0) - event.clientX);
      }
    }}
    onPointerUp={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }} />;
}

function panelShortcut(event: KeyboardEvent<HTMLElement>, close: () => void) {
  const mac = window.lxe?.desktop?.platform === "darwin" || /Mac/.test(navigator.platform);
  if (!(mac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
  const key = event.key.toLowerCase();
  if (key !== "w" && key !== "r") return;
  const overlays = document.querySelectorAll('dialog:modal, [role="menu"], [role="dialog"]');
  if ([...overlays].some(element => !element.closest("[inert], [popover]:not(:popover-open)") && element.getClientRects().length > 0)) return;
  event.preventDefault();
  event.stopPropagation();
  if (key === "w") close();
  else event.currentTarget.querySelector<HTMLButtonElement>("[data-preview-refresh]")?.click();
}

type ToolKind = "tree" | "terminal" | "browser";

function PreviewContent({ sessionId, tab, createTool, restart, open, canonicalize }: Pick<Props, "sessionId" | "open" | "canonicalize"> & {
  tab: PreviewTab;
  createTool(kind: ToolKind): void;
  restart(): void;
}) {
  const key = `${sessionId}:${tab.key}`;
  if (tab.key === "start") return <StartPanel open={createTool} />;
  if (tab.kind === "terminal") return <TerminalPanel key={key} sessionId={sessionId} tab={tab} restart={restart} />;
  if (tab.kind === "browser") return <BrowserPanel key={key} sessionId={sessionId} tab={tab} />;
  if (tab.key === "tree") return <FileTree key={sessionId} session={sessionId} state={readingState(sessionId, "tree")}
    open={(ref, name) => void open(ref, name, "sidebar")} />;
  const { ref } = tab;
  if (!ref) return null;
  const state = readingState(sessionId, tab.key);
  return <DocumentViewer key={`${key}:${state.lineRequest?.id ?? 0}`} file={ref} name={tab.name} state={state}
    resolved={info => canonicalize(ref, info)} />;
}

// Keep streaming conversation children outside this boundary. The viewer still
// receives its own file updates and a new layout for every explicit open.
export const PreviewPanel = memo(function PreviewPanel({
  sessionId, layout, panel, id, frame, surfaceRef, slide, hideRef, toolError, setToolError, update, cancelPendingOpen, hide, open, canonicalize,
}: Props) {
  const { filePreview: t, manualTools } = useUiText();
  const { active } = panel;
  const tabsRef = useRef<HTMLDivElement>(null);

  function select(key: string) {
    cancelPendingOpen();
    update(current => ({ ...current, active: key }));
  }

  async function close(key: string) {
    cancelPendingOpen();
    setToolError("");
    const tab = layout.tabs.find(item => item.key === key);
    if (tab?.kind === "terminal" || tab?.kind === "browser") {
      try {
        await toolBridge().call({ operation: tab.kind === "terminal" ? "terminal.close" : "browser.close", input: { sessionId, id: key } });
      } catch (error) {
        setToolError(String(error));
        return false;
      }
    }
    forgetReadingTab(sessionId, key);
    update(current => closeTab(current, key));
    focusSelectedTab(tabsRef);
    return true;
  }

  function createTool(kind: ToolKind) {
    setToolError("");
    cancelPendingOpen();
    const tab: PreviewTab = kind === "tree" ? { key: "tree", name: t.files }
      : { key: `${kind}:${crypto.randomUUID()}`, name: kind === "terminal" ? manualTools.terminal : manualTools.browser, kind };
    if (kind === "terminal") {
      try {
        void toolBridge().call({ operation: "terminal.create", input: { sessionId, id: tab.key, cols: 80, rows: 24 } })
          .catch(error => setToolError(String(error)));
      } catch (error) {
        setToolError(String(error));
        return;
      }
    }
    update(current => openToolTab(current, tab));
  }

  return <>
    {panel.resizable && <PreviewResizer panel={panel} frame={frame} update={update} />}
    <aside ref={surfaceRef} inert={!panel.visible} className="file-sidebar tool-sidebar-theme" tabIndex={-1} aria-label={t.toggle}
      onKeyDown={event => panelShortcut(event, () => { if (active) void close(active.key); })}>
      {panel.visible && <PreviewTabs id={id} layout={layout} panel={panel} tabsRef={tabsRef} hideRef={hideRef}
        select={select} close={close} hide={hide}
        start={() => update(current => openStartTab(current, manualTools.start))}
        toggleExpanded={() => update(current => ({ ...current, expanded: !current.expanded }))} />}
      {toolError && <div className="tool-error"><Notice tone="danger">{toolError}</Notice></div>}
      {active && <div className="file-tab-panel" data-slide={slide || undefined} role="tabpanel" id={`${id}-panel`} aria-labelledby={tabId(id, active.key)}>
        <PreviewContent sessionId={sessionId} tab={active} createTool={createTool} open={open} canonicalize={canonicalize}
          restart={async () => { if (await close(active.key)) createTool("terminal"); }} />
      </div>}
    </aside>
  </>;
});
