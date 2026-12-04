import { Card, CardLink } from "../../shared/ui/surface";
import { EmptyState } from "../../shared/ui/feedback";
import { Checkbox } from "../../shared/ui/choice";
import { Table } from "../../shared/ui/table";
import { Notice } from "../../shared/ui/notice";
import { Button } from "../../shared/ui/button";
import { Badge, type BadgeTone } from "../../shared/ui/badge";
import { useEffect, useMemo, useState } from "react";
import { FileImage, Files, FolderOpen, SearchCheck, ShieldAlert, Square, Tag, Video } from "lucide-react";
import type {
  DesktopSyntheticPerformerItem,
  DesktopSyntheticPerformerOutputSelection,
  DesktopSyntheticPerformerSourceSelection,
  DesktopSyntheticPerformerTask,
} from "@lxe/desktop-protocol";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { WorkbenchPageHeader } from "./page-header";

const itemTone: Record<DesktopSyntheticPerformerItem["status"], BadgeTone> = {
  needs_tag: "warning", already_tagged: "success", tagged: "success", copied: "success", unsupported: "neutral", failed: "danger",
};

const runningTask = (task: DesktopSyntheticPerformerTask | null): boolean =>
  task?.state === "queued" || task?.state === "running";

const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

export function SyntheticPerformerWorkbench({ onBack }: { onBack: () => void }) {
  const text = useUiText();
  const t = text.workbench;
  const desktop = window.lxe?.desktop;
  const supported = desktop?.platform === "win32" || desktop?.platform === "darwin";
  const [selection, setSelection] = useState<DesktopSyntheticPerformerSourceSelection | null>(null);
  const [output, setOutput] = useState<DesktopSyntheticPerformerOutputSelection | null>(null);
  const [task, setTask] = useState<DesktopSyntheticPerformerTask | null>(null);
  const [recursive, setRecursive] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void desktop.getSyntheticPerformerTask()
      .then((current) => {
        if (!active || !current) return;
        setTask(current);
        setRecursive(current.recursive);
      })
      .catch((cause) => { if (active) setError(errorText(cause)); });
    const unsubscribe = desktop.onSyntheticPerformerTaskChanged((current) => {
      if (!active) return;
      setTask(current);
      setRecursive(current.recursive);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktop]);

  const busy = runningTask(task);
  const scanComplete = task?.action === "scan" && task.state === "completed";
  const hasScanResults = scanComplete || task?.action === "apply";
  const scanning = busy && task?.action === "scan";
  const applyComplete = task?.action === "apply" && task.state === "completed";
  const applyHasFailures = applyComplete && (task.counts.failed ?? 0) > 0;
  const activeSelectionId = selection?.selection_id || task?.selection_id || "";
  const progress = task && task.total > 0
    ? Math.min(100, Math.round((task.processed / task.total) * 100))
    : 0;
  const countEntries = useMemo(() => {
    if (!task) return [];
    const order = task.action === "scan"
      ? ["needs_tag", "already_tagged", "unsupported", "failed"]
      : ["tagged", "copied", "failed"];
    return order.map((status) => ({ status, count: task.counts[status] ?? 0 }));
  }, [task]);

  async function selectSources(kind: "files" | "folder") {
    if (!desktop || busy) return;
    setError("");
    try {
      const selected = await desktop.selectSyntheticPerformerSources(kind);
      if (!selected) return;
      setSelection(selected);
      setOutput(null);
      setTask(null);
      setRecursive(false);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function scan() {
    if (!desktop || !selection || busy) return;
    setError("");
    try {
      setTask(await desktop.startSyntheticPerformerTask({
        action: "scan",
        selection_id: selection.selection_id,
        recursive,
      }));
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function selectOutput() {
    if (!desktop || busy) return;
    setError("");
    try {
      const selected = await desktop.selectSyntheticPerformerOutput();
      if (selected) setOutput(selected);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function apply() {
    if (!desktop || !activeSelectionId || !output || busy) return;
    setError("");
    try {
      setTask(await desktop.startSyntheticPerformerTask({
        action: "apply",
        selection_id: activeSelectionId,
        output_id: output.output_id,
        recursive,
      }));
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function cancel() {
    if (!desktop || !task || !busy) return;
    setError("");
    try {
      setTask(await desktop.cancelSyntheticPerformerTask(task.task_id));
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function openOutput() {
    if (!desktop || !task) return;
    setError("");
    try {
      await desktop.openSyntheticPerformerOutput(task.task_id);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <section className="workbench-page workbench-detail" aria-labelledby="synthetic-performer-title">
      <WorkbenchPageHeader title={t.title} titleId="synthetic-performer-title" description={t.subtitle} onBack={onBack}
        metadata={<div className="workbench-keyword"><Tag size={ICON.sm} aria-hidden /><code>contains-synthetic-performer</code></div>} />

      {!supported ? (
        <Notice tone="warning" icon={ShieldAlert} title={t.windowsOnly} className="workbench-platform-notice">
          {t.windowsOnlyHint}
        </Notice>
      ) : null}
      {error || task?.error ? (
        <Notice tone="danger" className="workbench-detail-notice">{error || task?.error}</Notice>
      ) : null}

      <section className="workbench-card">
        <div className="workbench-step-heading">
          <span>1</span><div><h3>{t.sourceTitle}</h3><p>{t.sourceHint}</p></div>
        </div>
        <div className="workbench-source-actions">
          <Card interactive>
            <CardLink disabled={!supported || busy} onClick={() => selectSources("files")}><span className="workbench-source-content">
              <Files size={ICON.lg} /><span><strong>{t.selectFiles}</strong><small>{t.selectFilesHint}</small></span>
            </span></CardLink>
          </Card>
          <Card interactive>
            <CardLink disabled={!supported || busy} onClick={() => selectSources("folder")}><span className="workbench-source-content">
              <FolderOpen size={ICON.lg} /><span><strong>{t.selectFolder}</strong><small>{t.selectFolderHint}</small></span>
            </span></CardLink>
          </Card>
        </div>
        {selection ? (
          <Notice tone="success" title={selection.display_path}>{t.selectionReady}</Notice>
        ) : null}
        {selection?.kind === "folder" ? (
          <Checkbox className="workbench-checkbox" checked={recursive} disabled={busy}
            onChange={event => setRecursive(event.target.checked)}>
            {t.includeSubfolders}
          </Checkbox>
        ) : null}
        <Button
          variant={hasScanResults ? "secondary" : "primary"}
          size="lg"
          icon={SearchCheck}
          loading={scanning}
          className={hasScanResults ? "workbench-rescan-button workbench-action" : "workbench-primary-button workbench-action"}
          disabled={!supported || !selection || busy}
          onClick={scan}
        >
          {scanning ? t.scanning : t.scan}
        </Button>
      </section>

      {task ? (
        <section className="workbench-card">
          <div className="workbench-step-heading">
            <span>2</span><div><h3>{t.reviewTitle}</h3><p>{t.reviewHint}</p></div>
          </div>
          {busy ? (
            <Card aria-live="polite">
              <div className="workbench-progress">
                <div><strong>{task.current_file || t.preparing}</strong><span>{t.progress(task.processed, task.total)}</span></div>
                {task.total > 0 ? (
                  <div className="workbench-progress-track" role="progressbar" aria-label={t.progress(task.processed, task.total)} aria-valuemin={0} aria-valuemax={task.total} aria-valuenow={task.processed}><i style={{ width: `${progress}%` }} /></div>
                ) : <div />}
                <Button size="lg" icon={Square} className="workbench-cancel workbench-action" onClick={cancel}>{t.cancel}</Button>
              </div>
            </Card>
          ) : null}
          {countEntries.length ? (
            <div className="workbench-counts">
              {countEntries.map(({ status, count }) => (
                <div className={`status-${status}`} key={status}><strong>{count}</strong><span>{t.statuses[status as keyof typeof t.statuses]}</span></div>
              ))}
            </div>
          ) : null}
          {task.items.length ? (
            <Table label={t.reviewTitle} minWidth={660}>
              <colgroup><col style={{ width: "52%" }} /><col /><col /><col /></colgroup>
              <thead><tr><th scope="col">{t.file}</th><th scope="col">{t.kind}</th><th scope="col" data-numeric>{t.size}</th><th scope="col">{t.status}</th></tr></thead>
              <tbody>
                {task.items.map((item) => (
                  <tr key={item.relative_path}>
                    <td>
                      <span className="workbench-file-name">
                        {item.media_type === "video" ? <Video size={ICON.sm} /> : <FileImage size={ICON.sm} />}
                        {item.relative_path}
                      </span>
                      {item.error ? <small className="workbench-file-error">{item.error}</small> : null}
                    </td>
                    <td>{t.mediaTypes[item.media_type]}</td>
                    <td data-numeric>{formatBytes(item.size_bytes)}</td>
                    <td><Badge tone={itemTone[item.status]}>{t.statuses[item.status]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : !busy ? <EmptyState layout="inline">{t.noItems}</EmptyState> : null}
        </section>
      ) : null}

      {hasScanResults ? (
        <section className="workbench-card">
          <div className="workbench-step-heading">
            <span>3</span><div><h3>{t.outputTitle}</h3><p>{t.outputHint}</p></div>
          </div>
          {!applyComplete ? (
            <div className="workbench-output-actions">
              <Button size="lg" icon={FolderOpen} className="workbench-output-picker workbench-action" disabled={busy} onClick={selectOutput}>
                <span>{output?.display_path || t.selectOutput}</span>
              </Button>
              <Button variant="primary" size="lg" icon={Tag} loading={busy} className="workbench-primary-button workbench-action" disabled={!output || busy} onClick={apply}>
                {busy ? t.generating : t.generate}
              </Button>
            </div>
          ) : (
            <Notice
              tone={applyHasFailures ? "warning" : "success"}
              title={applyHasFailures ? t.completeWithFailures : t.complete}
              action={<Button size="lg" icon={FolderOpen} className="workbench-action" onClick={openOutput}>{t.openOutput}</Button>}
            >
              {applyHasFailures ? t.completeWithFailuresHint : t.completeHint}
            </Notice>
          )}
        </section>
      ) : null}

      <p className="workbench-disclaimer">{t.disclaimer}</p>
    </section>
  );
}
