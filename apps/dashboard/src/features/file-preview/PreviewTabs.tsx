import { useLayoutEffect, type RefObject } from "react";
import { Plus, Compass, Globe, TerminalSquare, FolderOpen, PanelRight, X, Maximize2, Minimize2, FileText, Image, FileSpreadsheet, File } from "lucide-react";
import { Tooltip } from "../../shared/ui/tooltip";
import { IconButton } from "../../shared/ui/button";
import { ICON } from "../../shared/icon-size";
import { AppCaption } from "../../shared/app-frame";
import { useUiText } from "../../shared/i18n";
import { tabForKey, type PreviewLayout, type PreviewTab, type previewPanelState } from "./layout-state";

function TabIcon({ tab }: { tab: PreviewTab }) {
  if (tab.key === "tree") return <FolderOpen size={ICON.sm} />;
  if (tab.kind === "start") return <Compass size={ICON.sm} />;
  if (tab.kind === "terminal") return <TerminalSquare size={ICON.sm} />;
  if (tab.kind === "browser") {
    return tab.favicon?.startsWith("data:image/png;base64,")
      ? <img className="file-tab-favicon" src={tab.favicon} width={14} height={14} alt="" />
      : <Globe size={ICON.sm} />;
  }
  const ext = tab.name.split(".").pop()?.toLowerCase() ?? "";
  const Icon = ["xlsx", "xls", "csv", "tsv"].includes(ext) ? FileSpreadsheet
    : ["png", "jpg", "jpeg", "svg", "gif", "webp", "bmp"].includes(ext) ? Image
    : ["pdf", "md", "txt", "doc", "docx"].includes(ext) ? FileText : File;
  return <Icon size={ICON.sm} />;
}

type TabsRef = RefObject<HTMLDivElement | null>;

export function focusSelectedTab(tabsRef: TabsRef) {
  requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
}

export function tabId(id: string, key: string) {
  return `${id}-tab-${encodeURIComponent(key)}`;
}

type Props = {
  id: string;
  layout: PreviewLayout;
  panel: ReturnType<typeof previewPanelState>;
  tabsRef: TabsRef;
  hideRef: RefObject<HTMLButtonElement | null>;
  select(key: string): void;
  close(key: string): void;
  start(): void;
  toggleExpanded(): void;
  hide(): void;
};

export function PreviewTabs({ id, layout, panel, tabsRef, hideRef, select, close, start, toggleExpanded, hide }: Props) {
  const { filePreview: t, manualTools, sidebar } = useUiText();
  useLayoutEffect(() => {
    tabsRef.current?.querySelector('[aria-selected="true"]')?.closest('.file-tab')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tabsRef, layout, panel]);

  return <AppCaption kind="tools" width={panel.width + 5} expanded={panel.full}>
    <div className="file-tab-strip">
      <div className="file-tabs" role="tablist" aria-label={t.openTabs} ref={tabsRef} onKeyDown={event => {
        const next = tabForKey(layout, event.key);
        if (!next) return;
        event.preventDefault();
        select(next.key);
        focusSelectedTab(tabsRef);
      }}>
        {layout.tabs.map(tab => {
          const selected = layout.active === tab.key;
          const label = tab.key === "tree" ? t.files : tab.key === "start" ? manualTools.start : tab.name;
          const closeLabel = `${t.close} ${tab.name}`;
          return <div className={`file-tab${selected ? " active" : ""}`} role="none" key={tab.key}>
            <Tooltip content={label}>
              <button className="file-tab-control" role="tab" id={tabId(id, tab.key)} aria-label={label}
                tabIndex={selected ? 0 : -1} aria-controls={selected ? `${id}-panel` : undefined}
                aria-selected={selected} onClick={() => select(tab.key)}
                onKeyDown={event => {
                  if (event.key === "Delete") { event.preventDefault(); close(tab.key); }
                }}>
                <TabIcon tab={tab} /><span>{label}</span>
              </button>
            </Tooltip>
            <Tooltip content={closeLabel}>
              <button className="file-tab-control file-tab-close" aria-label={closeLabel} tabIndex={-1} aria-hidden="true"
                onMouseDown={event => event.preventDefault()} onClick={() => close(tab.key)}><X size={ICON.xs} /></button>
            </Tooltip>
          </div>;
        })}
      </div>
      <IconButton size="sm" icon={Plus} className="file-tab-new" label={manualTools.newTab} onClick={start} />
      <IconButton size="sm" icon={layout.expanded ? Minimize2 : Maximize2} className="file-panel-expand"
        label={layout.expanded ? t.collapse : t.expand} onClick={toggleExpanded} />
      <IconButton size="sm" icon={PanelRight} className="file-panel-hide" ref={hideRef}
        label={sidebar.collapse} aria-expanded={true} onClick={hide} />
    </div>
  </AppCaption>;
}
