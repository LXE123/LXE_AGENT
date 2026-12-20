import { useCallback, useEffect, useState, type RefObject } from "react";
import type { LxeDesktopBridge } from "@lxe/desktop-protocol";
import { useUiText } from "../../../shared/i18n";
import { conversationAttachments, type ComposerAttachment, type ConversationAttachmentDraft } from "../attachment-draft";

// Read the draft before deriving composer state. The resulting canAttach flag
// applies equally to the picker, clipboard and window-level drag events.
export function useAttachmentDraft(conversationKey: string, onError: (message: string) => void) {
  const t = useUiText();
  const [, refresh] = useState(0);
  const draft = conversationAttachments(conversationKey, {
    changed: () => refresh(revision => revision + 1),
    error: onError,
    discard: async ids => { await window.lxe?.desktop.discardConversationFiles(ids); },
    tooMany: () => t.conversation.tooManyScreenshots,
  });
  useEffect(() => () => { draft.callbacks.changed = () => {}; }, [draft]);
  return draft;
}

export function useComposerAttachments(
  draft: ConversationAttachmentDraft, canAttach: boolean, editorRef: RefObject<HTMLDivElement | null>,
) {
  const t = useUiText();
  const [dragActive, setDragActive] = useState(false);
  const stageFiles = useCallback((load: (desktop: LxeDesktopBridge["desktop"]) => Promise<ComposerAttachment[]>) => {
    if (!canAttach) return;
    draft.callbacks.error("");
    void draft.stage(async () => {
      if (!window.lxe) throw new Error(t.conversation.unavailable);
      return load(window.lxe.desktop);
    });
  }, [canAttach, draft, t]);

  useEffect(() => {
    if (!canAttach) setDragActive(false);
    const dragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (!canAttach || !editorRef.current) {
        event.dataTransfer.dropEffect = "none";
        return;
      }
      event.dataTransfer.dropEffect = "copy";
      setDragActive(true);
    };
    const dragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDragActive(false);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      setDragActive(false);
      if (!canAttach || !editorRef.current) return;
      const files = Array.from(event.dataTransfer.files);
      stageFiles(desktop => desktop.stageDroppedConversationFiles(files));
    };
    window.addEventListener("dragover", dragOver);
    window.addEventListener("dragleave", dragLeave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", dragOver);
      window.removeEventListener("dragleave", dragLeave);
      window.removeEventListener("drop", drop);
    };
  }, [canAttach, editorRef, stageFiles]);

  return {
    dragActive,
    remove: canAttach ? (id: string) => draft.remove(id) : undefined,
    selectFiles: () => stageFiles(desktop => desktop.selectConversationFiles()),
    pasteFiles: (files: File[]) => stageFiles(desktop => desktop.stagePastedConversationFiles(files)),
    pasteText: (text: string) => {
      if (!canAttach) return;
      draft.callbacks.error("");
      void draft.stageText(text, t.conversation.pastedTextName, async (value, name) => {
        if (!window.lxe) throw new Error(t.conversation.unavailable);
        return window.lxe.desktop.stagePastedConversationText(value, name);
      });
    },
  };
}
