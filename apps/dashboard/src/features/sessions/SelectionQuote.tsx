import { InlineError } from "../../shared/ui/feedback";
import { Button, IconButton } from "../../shared/ui/button";
import { useExitState } from "../../shared/ui/use-exit-presence";
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { useUiText } from "../../shared/i18n";
import type { ComposerQuoteAction } from "./composer-quotes";

interface Excerpt { text: string; range: Range; firstRect: DOMRect }
interface QuotePanel { excerpt: Excerpt; editing?: boolean; comment?: string; error?: string }

function selectedExcerpt(root: HTMLElement): Excerpt | undefined {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const parent = (node: Node) => node instanceof Element ? node : node.parentElement;
  const message = parent(range.startContainer)?.closest(".conversation-feed .message-markdown");
  if (!message || !root.contains(message) || !message.contains(range.endContainer)) return;
  const text = selection.toString().trim();
  if (!text) return;
  const firstRect = Array.from(range.getClientRects()).find(r => r.height && r.width);
  if (firstRect) return { text, firstRect, range: range.cloneRange() };
}

export function SelectionQuote({ root, quoteRef }: {
  root: RefObject<HTMLDivElement | null>; quoteRef: RefObject<ComposerQuoteAction>;
}) {
  const t = useUiText();
  const labels = t.conversation.quoteUi;
  const { ref: panel, value, open, setValue } = useExitState<HTMLDivElement, QuotePanel>();
  const { excerpt, editing, comment = "", error } = value ?? {};
  const setExcerpt = useCallback((next?: Excerpt) => {
    setValue(next ? { excerpt: next } : undefined);
  }, [setValue]);
  const composing = useRef(false);
  const compositionEndedAt = useRef(0);
  function dismiss() {
    composing.current = false;
    setExcerpt(undefined);
  }

  const editingOpen = open && !!editing;
  useEffect(() => {
    if (editingOpen) return;
    let dragging = false;
    const inspect = () => setExcerpt(!dragging && root.current && quoteRef.current ? selectedExcerpt(root.current) : undefined);
    const down = (e: PointerEvent) => {
      if (panel.current?.contains(e.target as Node)) return;
      dragging = true;
      setExcerpt(undefined);
    };
    const up = (e: PointerEvent) => { dragging = false; if (e.button === 0 && !panel.current?.contains(e.target as Node)) inspect(); };
    const hide = () => setExcerpt(undefined);
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") hide(); };
    document.addEventListener("selectionchange", inspect);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("contextmenu", hide);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("selectionchange", inspect);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("contextmenu", hide);
      document.removeEventListener("keydown", escape);
    };
  }, [root, quoteRef, editingOpen, setExcerpt]);

  useEffect(() => {
    if (!open || !editing || comment.trim()) return;
    const outside = (event: PointerEvent) => {
      if (event.button === 0 && !panel.current?.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, editing, comment]);

  useLayoutEffect(() => {
    if (!open || !editing || !excerpt) return;
    CSS.highlights.set("lxe-quote-source", new Highlight(excerpt.range));
    return () => { CSS.highlights.delete("lxe-quote-source"); };
  }, [open, editing, excerpt]);

  useLayoutEffect(() => {
    const el = panel.current;
    const viewport = root.current?.querySelector(".conversation-scroll-area");
    if (!open || !excerpt || !el || !viewport) return;
    const place = () => {
      const bounds = viewport.getBoundingClientRect();
      const anchor = Array.from(excerpt.range.getClientRects()).find(r => r.height && r.width) ?? excerpt.firstRect;
      if (!editing && (anchor.bottom < bounds.top || anchor.top > bounds.bottom)) { setExcerpt(undefined); return; }
      el.style.maxWidth = Math.max(0, bounds.width - 16) + "px";
      const x = Math.min(bounds.right - el.offsetWidth - 8, anchor.left + anchor.width / 2 - el.offsetWidth / 2);
      const above = anchor.top - el.offsetHeight - 8;
      const y = above >= bounds.top + 8 ? above : anchor.bottom + 8;
      el.style.left = Math.max(bounds.left + 8, x) + "px";
      el.style.top = Math.max(bounds.top + 8, Math.min(bounds.bottom - el.offsetHeight - 8, y)) + "px";
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(el);
    resize.observe(viewport);
    window.addEventListener("scroll", place, true);
    return () => { resize.disconnect(); window.removeEventListener("scroll", place, true); };
  }, [open, excerpt, editing, root, setExcerpt]);

  if (!excerpt) return null;
  const confirm = () => {
    if (!quoteRef.current) return;
    try { quoteRef.current(excerpt.text, comment); dismiss(); }
    catch (cause) { setValue({ excerpt, editing, comment, error: cause instanceof Error ? cause.message : String(cause) }); }
  };
  return createPortal(<div ref={panel} inert={!open} className="selection-quote conversation-chrome-theme" onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); }
    if (event.target instanceof HTMLTextAreaElement && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      // Some IMEs end composition immediately before their final Enter keydown.
      if (!event.repeat && Date.now() - compositionEndedAt.current >= 10) confirm();
    }
  }}>
    {editing ? <div className="selection-quote-card" role="dialog" aria-label={labels.quote}>
      <blockquote>{excerpt.text}</blockquote>
      <div className="quote-comment-controls">
        <textarea rows={1} autoFocus aria-label={labels.quoteComment} value={comment}
          onChange={event => setValue({ excerpt, editing, comment: event.target.value })}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; compositionEndedAt.current = Date.now(); }} />
        {comment && <IconButton size="sm" icon={X} className="quote-icon" label={t.workspaces.cancel} onClick={dismiss} />}
        <IconButton variant="secondary" size="sm" icon={Check} className="quote-confirm" label={labels.stageQuote} onClick={confirm} />
      </div>
      {error && <InlineError>{error}</InlineError>}
    </div> : <Button variant="ghost" size="sm" className="quote-trigger" onMouseDown={e => e.preventDefault()} onClick={() => {
      setValue({ excerpt, editing: true });
      document.getSelection()?.removeAllRanges();
    }}>{labels.quote}</Button>}
  </div>, document.body);
}
