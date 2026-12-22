import { useCallback, useId, useLayoutEffect, useReducer, useRef, useState } from "react";
import { X } from "lucide-react";
import type { DesktopDraftAttachmentPayload, SkillTask, SkillTaskFileField } from "@lxe/desktop-protocol";
import { DraftImagePreview, useDraftThumbnail } from "../../shared/draft-image-preview";
import { formatBytes } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { Button, IconButton } from "../../shared/ui/button";
import { InlineError } from "../../shared/ui/feedback";
import { Spinner } from "../../shared/ui/spinner";
import { Card, CardLink } from "../../shared/ui/surface";
import { useExitState } from "../../shared/ui/use-exit-presence";
import { MAX_TASK_FILES, selectTaskFiles, type RejectedTaskFile } from "./skill-task-run";

type Attachment = DesktopDraftAttachmentPayload;
type FileDraft = {
  field: SkillTaskFileField;
  items: Attachment[];
  pending: boolean;
  rejected: RejectedTaskFile[];
  error: string;
};

/** Each draft owns its desktop handles, including results that arrive after leaving the task. */
export function useTaskFileDrafts(task: SkillTask | null, reportError: (message: string) => void) {
  const [drafts] = useState(() => new Map<string, FileDraft>());
  const [, refresh] = useReducer(n => n + 1, 0);
  const submission = useRef<Promise<unknown> | null>(null);
  const discard = useCallback((items: Attachment[], keep: Attachment[] = []) => {
    const ids = new Set(items.map(item => item.attachment_id));
    for (const item of keep) ids.delete(item.attachment_id);
    if (!ids.size) return;
    const release = () => window.lxe!.desktop.discardConversationFiles([...ids]);
    // Leaving during Full access setup must keep the handles alive until sessions.send has used them.
    const released = submission.current ? submission.current.then(release, release) : release();
    void released.catch(cause => reportError(cause instanceof Error ? cause.message : String(cause)));
  }, [reportError]);

  useLayoutEffect(() => () => {
    for (const draft of drafts.values()) discard(draft.items);
    drafts.clear();
  }, [drafts, discard]);

  useLayoutEffect(() => {
    let changed = false;
    for (const [id, draft] of drafts) {
      const field = task?.fields.find(field => field.id === id);
      if (field === draft.field) continue;
      changed = true;
      if (field?.type !== "file") {
        discard(draft.items);
        drafts.delete(id);
      } else {
        // A refreshed definition may have a narrower filter or start allowing only one file.
        const { items, rejected } = selectTaskFiles(field, [], draft.items);
        discard(draft.items, items);
        draft.field = field;
        draft.items = items;
        draft.rejected = rejected;
      }
    }
    if (changed) refresh();
  }, [task, drafts, discard]);

  async function stage(field: SkillTaskFileField, load: () => Promise<Attachment[]>): Promise<boolean> {
    const draft: FileDraft = drafts.get(field.id) ?? { field, items: [], pending: false, rejected: [], error: "" };
    if (draft.pending) return false;
    drafts.set(field.id, draft);
    draft.pending = true;
    draft.error = "";
    draft.rejected = [];
    refresh();
    try {
      const selected = await load();
      if (drafts.get(field.id) !== draft) { discard(selected); return false; }
      const { items, rejected } = selectTaskFiles(draft.field, draft.items, selected);
      discard([...draft.items, ...selected], items);
      draft.items = items;
      draft.rejected = rejected;
      return selected.some(item => items.includes(item));
    } catch (cause) {
      draft.error = cause instanceof Error ? cause.message : String(cause);
      return false;
    } finally {
      draft.pending = false;
      if (drafts.get(field.id) === draft) refresh();
    }
  }

  function remove(id: string, item: Attachment) {
    const draft = drafts.get(id);
    if (!draft || draft.pending) return;
    draft.items = draft.items.filter(file => file !== item);
    discard([item]);
    refresh();
  }

  async function send<T>(submit: () => Promise<T>): Promise<T> {
    const pending = submit();
    submission.current = pending;
    try {
      const result = await pending;
      // The main process consumed these handles. Failed submissions keep the draft for retry.
      drafts.clear();
      refresh();
      return result;
    } finally { submission.current = null; }
  }
  return { drafts, stage, remove, send };
}

function TaskThumbnail({ item, onOpen }: { item: Attachment; onOpen(): void }) {
  const t = useUiText();
  const { url, loading, error } = useDraftThumbnail(item);
  const [broken, setBroken] = useState(false);
  const info = typeof item.size_bytes === "number" ? `${item.name} · ${formatBytes(item.size_bytes)}` : item.name;
  return <CardLink aria-label={t.conversation.openFile(item.name)} aria-haspopup="dialog"
    title={error ? `${info} · ${error}` : info} aria-busy={loading} onClick={onOpen}>
    <span className="skill-task-thumbnail">
      {url && !broken ? <img src={url} alt={item.name} draggable={false} onError={() => setBroken(true)} />
        : loading ? <Spinner size="md" /> : t.filePreview.previewFailed}
    </span>
  </CardLink>;
}

function TaskFileList({ items, blocked, onRemove }: {
  items: Attachment[]; blocked: boolean; onRemove(item: Attachment): void;
}) {
  const t = useUiText();
  const { value, ref, open, setValue } = useExitState<HTMLDialogElement, string>();
  const images = items.filter(item => item.media_type.startsWith("image/"));
  const index = images.findIndex(item => item.attachment_id === value);
  const current = images[index];
  return <>
    <ul className="skill-task-attachments">
      {items.map(item => {
        const remove = <IconButton size="sm" icon={X} disabled={blocked} label={t.conversation.removeAttachment(item.name)}
          onClick={() => onRemove(item)} />;
        return images.includes(item) ? <li className="skill-task-image" key={item.attachment_id}>
          <Card padding="none">
            <TaskThumbnail item={item} onOpen={() => setValue(item.attachment_id)} />
            <div className="skill-task-image-caption">
              <span>{item.name}</span>
              {items.length === 1 && typeof item.size_bytes === "number" && <small>{formatBytes(item.size_bytes)}</small>}
              {remove}
            </div>
          </Card>
        </li> : <li className="skill-task-document" key={item.attachment_id}>
          <span>{item.name}</span>
          {typeof item.size_bytes === "number" && <small>{formatBytes(item.size_bytes)}</small>}
          {remove}
        </li>;
      })}
    </ul>
    {current && <DraftImagePreview attachment={current} dialog={{ ref, open, onClose: () => setValue(undefined) }}
      gallery={{ index, count: images.length, onChange: next => setValue(images[next]?.attachment_id) }} />}
  </>;
}

export function TaskFileField({ field, draft, disabled, problem, onStage, onRemove }: {
  field: SkillTaskFileField;
  draft?: FileDraft;
  disabled: boolean;
  problem?: string;
  onStage(load: () => Promise<Attachment[]>): void;
  onRemove(item: Attachment): void;
}) {
  const t = useUiText();
  const copy = t.skillTask;
  const id = useId();
  const [over, setOver] = useState(false);
  const blocked = disabled || draft?.pending;
  const extensions = field.extensions?.map(ext => `.${ext}`).join(", ");
  const limit = field.multiple ? MAX_TASK_FILES : 1;
  const errors = (draft?.rejected ?? []).map(({ name, reason }) => reason === "extension"
    ? copy.fileExtensionError(name, extensions ?? "") : copy.fileLimitError(name, limit));
  if (draft?.error) errors.push(draft.error);
  if (problem) errors.push(problem);
  return <fieldset className="skill-task-input-files" aria-invalid={Boolean(problem) || undefined}>
    <legend>{field.label}{!field.required && <span className="ui-field-optional">{t.common.optional}</span>}</legend>
    <div className="skill-task-dropzone" data-active={over && !blocked || undefined}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault(); event.stopPropagation();
        event.dataTransfer.dropEffect = blocked ? "none" : "copy";
        setOver(!blocked);
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false);
      }}
      onDrop={event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault(); event.stopPropagation(); setOver(false);
        const files = Array.from(event.dataTransfer.files);
        if (!blocked && files.length) onStage(() => window.lxe!.desktop.stageDroppedConversationFiles(files));
      }}>
      <Button size="sm" disabled={blocked} loading={draft?.pending} aria-label={`${copy.chooseFiles} · ${field.label}`}
        aria-describedby={`${id}-hint${errors.length ? ` ${id}-errors` : ""}`}
        onClick={() => onStage(() => window.lxe!.desktop.selectConversationFiles({
          multiple: field.multiple, ...(field.extensions && { extensions: field.extensions }),
        }))}>
        {draft?.pending ? copy.stagingFiles : copy.chooseFiles}
      </Button>
      <p className="skill-task-hint" id={`${id}-hint`}>{[
        field.multiple ? copy.dropMultipleFiles(limit) : copy.dropOneFile,
        extensions && copy.fileExtensions(extensions), field.help,
      ].filter(Boolean).join(" ")}</p>
    </div>
    {draft?.items.length ? <TaskFileList items={draft.items} blocked={!!blocked} onRemove={onRemove} /> : null}
    {errors.length > 0 && <InlineError id={`${id}-errors`}>{errors.map((message, index) => <div key={index}>{message}</div>)}</InlineError>}
  </fieldset>;
}
