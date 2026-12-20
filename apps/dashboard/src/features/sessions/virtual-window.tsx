import { Notice } from "../../shared/ui/notice";
import { useExitPresence } from "../../shared/ui/use-exit-presence";
import { LoadingState } from "../../shared/ui/feedback";
import { Button } from "../../shared/ui/button";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { elementScroll, useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import { useScrollFollowInput } from "./use-scroll-follow-input";
import { batchId, conversationLayout } from "./conversation-layout";
import { ToolBatchToggle } from "./rows/ProcessRow";
import { ImageViewGallery } from "./image-views";
import type { ConversationRow } from "./presentation";
import { useUiText } from "../../shared/i18n";
import "./conversation-theme.css";

function JumpToLatest({ visible, onClick }: { visible: boolean; onClick: () => void }) {
  const t = useUiText();
  const { ref, present } = useExitPresence<HTMLButtonElement>(visible);
  return present ? <button ref={ref} className="conversation-jump-latest conversation-chrome-theme"
    type="button" inert={!visible} disabled={!visible} onClick={onClick}>
    <ChevronDown size={ICON.sm} />{t.conversation.jumpToLatest}
  </button> : null;
}

export function ConversationWindow({ rows: sourceRows, sessionId, renderRow, hasOlder, hasNewer, loadOlder, loadNewer, jumpToLatest, onVisibleGroups, pageError, empty, connection = "attached", onFollowingChange, followingIntent = true, historyTarget, jumpVersion = 0, retryLatest = false }: {
  sessionId?: string;
  connection?: "attached" | "detached"; onFollowingChange?: (following: boolean) => void; jumpVersion?: number; retryLatest?: boolean;
  followingIntent?: boolean; historyTarget?: { turnId: string; version: number };
  rows: ConversationRow[]; renderRow: (row: ConversationRow) => React.ReactNode;
  hasOlder: boolean; hasNewer: boolean; loadOlder: () => Promise<unknown>; loadNewer: () => Promise<unknown>;
  jumpToLatest: () => void; onVisibleGroups: (groups: string[]) => void; pageError: string; empty?: React.ReactNode;
}) {
  const t = useUiText();
  // This window is keyed by session. Only manual choices outlive a running step.
  const [batchChoices, setBatchChoices] = useState(() => new Map<string, boolean>());
  const { rows, layoutAt, batchOwners } = React.useMemo(() => conversationLayout(sourceRows, batchChoices), [sourceRows, batchChoices]);
  const root = useRef<HTMLDivElement>(null);
  const initial = useRef(false);
  const feed = useRef<HTMLDivElement>(null);
  const followIntent = useRef(followingIntent);
  const alignmentFrame = useRef<number | undefined>(undefined);
  const readingVersion = useRef(0);
  const manualAnchor = useRef<{id: string; offset: number; bottom: boolean} | undefined>(undefined);
  const busy = useRef(false);
  const retryDirection = useRef<"older" | "newer">("older");
  const [following, setFollowing] = useState(followingIntent);
  const [allowPagination, setAllowPagination] = useState(true);
  const paginationAllowed = useRef(true);
  const [loading, setLoading] = useState(false);
  const [pagingBoundary, setPagingBoundary] = useState<"start" | "end" | null>(null);
  const [hoveredAnswer, setHoveredAnswer] = useState<string>();
  const [focusedAnswer, setFocusedAnswer] = useState<string>();
  const answerAt = (target: EventTarget | null) => target instanceof Element
    ? target.closest<HTMLElement>("[data-answer-id]")?.dataset.answerId : undefined;
  const getItemKey = useCallback((index: number) => rows[index]!.id, [rows]);
  // Direct DOM updates only re-render React when the visible range changes, and they only
  // position rows the virtualizer still lists. Opening a group at the top first renders
  // its rows at the estimated size, which mounts extra overscan rows; once they are measured
  // the visible range can be the same as before, so no re-render drops them and they stay
  // unpositioned on top of the list. Compare against the rows React actually rendered.
  const [, refreshRows] = React.useReducer((version: number) => version + 1, 0);
  const renderedRows = useRef("");
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => root.current,
    onChange: instance => {
      const items = instance.getVirtualItems();
      if (`${items[0]?.index}-${items.at(-1)?.index}` !== renderedRows.current) refreshRows();
    },
    // Measurements can arrive during React's commit, so don't flush React there.
    // Let the virtualizer update positions and feed height in the same callback
    // as scroll compensation; an async React render leaves a one-frame jump.
    useFlushSync: false,
    directDomUpdates: true, directDomUpdatesMode: "position",
    scrollToFn: (offset, options, instance) => {
      // A growing last row can extend past the old feed height. Publish the
      // new extent before scrolling, or the browser clamps bottom following
      // short of the footer/padding and needs another frame to catch up.
      if (feed.current) feed.current.style.height = `${instance.getTotalSize()}px`;
      elementScroll(offset, options, instance);
    },
    getItemKey, estimateSize: () => 100, overscan: 5, anchorTo: "end", followOnAppend: false,
    // Keep prepend anchoring, but don't let proximity resume following on resize.
    scrollEndThreshold: following ? 80 : -1, useAnimationFrameWithResizeObserver: true,
    // The fallback 150 ms debounce reports the offset cached at the last scroll
    // event. Firing after a newer compensation, it made that compensation look
    // like an upward user scroll, which skips the next resize compensation.
    // scrollend reads the offset when it fires.
    useScrollendEvent: true,
    // Include edge spacing in virtual measurements and scroll-to-end targets.
    // The bottom fade covers 26px; keep the last row above it.
    paddingStart: 24, paddingEnd: 40,
  });
  const setFeed = useCallback((element: HTMLDivElement | null) => {
    feed.current = element;
    virtual.containerRef(element);
  }, [virtual]);
  const releasePagination = () => {
    virtual.shouldAdjustScrollPositionOnItemSizeChange = undefined;
    paginationAllowed.current = true; setAllowPagination(true);
  };
  const cancelAlignment = useCallback(() => {
    if (alignmentFrame.current !== undefined) cancelAnimationFrame(alignmentFrame.current);
    alignmentFrame.current = undefined;
  }, []);
  const updateFollowing = useCallback((value: boolean) => {
    followIntent.current = value;
    setFollowing(value);
    // Intent must reach the controller before an in-flight history request resolves.
    onFollowingChange?.(value);
  }, [onFollowingChange]);
  const stopFollowing = () => {
    virtual.shouldAdjustScrollPositionOnItemSizeChange = undefined;
    readingVersion.current++;
    cancelAlignment();
    if (!followIntent.current) return;
    updateFollowing(false);
    // Replace the virtualizer's pending end-index reconciliation with a fixed
    // offset. Subsequent measurements must not keep chasing the old end index.
    virtual.setOptions({ ...virtual.options, scrollEndThreshold: -1 });
    if (root.current) virtual.scrollToOffset(root.current.scrollTop);
  };
  const scheduleAlignment = useCallback(() => {
    if (!followIntent.current || connection !== "attached" || alignmentFrame.current !== undefined) return;
    alignmentFrame.current = requestAnimationFrame(() => {
      alignmentFrame.current = undefined;
      if (followIntent.current && virtual.options.count) virtual.scrollToEnd();
    });
  }, [connection, virtual]);
  const resumeFollowing = () => {
    readingVersion.current++;
    manualAnchor.current = undefined;
    cancelAlignment();
    updateFollowing(true);
    releasePagination();
    virtual.setOptions({ ...virtual.options, scrollEndThreshold: 80 });
    scheduleAlignment();
  };
  const scrollInput = useScrollFollowInput(root, connection === "attached" && !hasNewer, stopFollowing, resumeFollowing, releasePagination);
  useLayoutEffect(() => {
    if (!followingIntent) stopFollowing();
  }, [followingIntent]);
  useLayoutEffect(() => {
    if (jumpVersion) { scrollInput.clear(); resumeFollowing(); }
  }, [jumpVersion, updateFollowing]);
  const totalSize = virtual.getTotalSize();
  useLayoutEffect(() => {
    if (rows.length) initial.current = true;
    scheduleAlignment();
  }, [rows, totalSize, following, jumpVersion, scheduleAlignment]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(scheduleAlignment);
    if (root.current) observer.observe(root.current);
    if (feed.current) observer.observe(feed.current);
    return () => { observer.disconnect(); cancelAlignment(); };
  }, [scheduleAlignment, cancelAlignment]);
  useEffect(() => {
    const ids = new Set(rows.map((row) => row.id));
    for (const key of virtual.itemSizeCache.keys()) if (!ids.has(String(key))) virtual.itemSizeCache.delete(key);
  }, [rows, virtual]);
  const previousRows = useRef(rows);
  const currentIds = new Set(rows.map(row => row.id));
  const structureChanged = rows.length !== previousRows.current.length || rows.some((row, index) => row.id !== previousRows.current[index]?.id);
  const oldFirst = previousRows.current[0]?.id;
  const prepended = oldFirst !== undefined && rows[0]?.id !== oldFirst && currentIds.has(oldFirst);
  let anchor: {id: string; offset: number; bottom: boolean} | undefined;
  if (structureChanged && !following && root.current) {
    const el = root.current;
    const top = el.getBoundingClientRect().top;
    const elements = [...el.querySelectorAll<HTMLElement>("[data-conversation-row]")];
    for (const item of elements) {
      const rect = item.getBoundingClientRect();
      if (rect.bottom <= top) continue;
      const previous = item.dataset.conversationRow!;
      // When the live status disappears, anchor the first surviving row. A folded
      // tool still has its group as a stable reading destination.
      const id = currentIds.has(previous) ? previous : batchOwners.get(previous);
      if (!id) continue;
      const header = id !== previous && elements.find(element => element.dataset.conversationRow === id);
      const offset = id === previous ? rect.top - top : header ? Math.max(0, header.getBoundingClientRect().top - top) : 0;
      anchor = {id, offset, bottom: followIntent.current && connection === "attached"};
      break;
    }
  }
  if (manualAnchor.current && structureChanged) anchor = manualAnchor.current;
  const structureKey = JSON.stringify(rows.map(row => row.id));
  useLayoutEffect(() => { previousRows.current = rows; }, [rows]);
  useLayoutEffect(() => {
    manualAnchor.current = undefined;
    if (!anchor) return;
    const saved = anchor;
    const index = rows.findIndex(row => row.id === saved.id);
    if (prepended && !saved.bottom && index >= 0) {
      // Older rows can reflow after the initial restoration frames (e.g. web fonts).
      // Keep the same reading row at the same offset until the next scroll gesture.
      virtual.shouldAdjustScrollPositionOnItemSizeChange = item => item.index < index;
    }
    const version = readingVersion.current;
    let frame = 0;
    let passes = 0;
    const restore = () => {
      if (readingVersion.current !== version) return;
      if (saved.bottom) scheduleAlignment();
      else {
        scrollInput.clearPending();
        const item = root.current?.querySelector<HTMLElement>(`[data-index="${index}"]`);
        if (item && root.current) virtual.scrollBy(item.getBoundingClientRect().top - root.current.getBoundingClientRect().top - saved.offset);
        else if (index >= 0) virtual.scrollToIndex(index, {align: "start"});
      }
      if (++passes < 3) frame = requestAnimationFrame(restore);
    };
    restore();
    return () => { cancelAnimationFrame(frame); virtual.shouldAdjustScrollPositionOnItemSizeChange = undefined; };
    // Content-only renders must not cancel restoration between measurement frames.
  }, [structureKey, virtual]);
  useLayoutEffect(() => {
    if (!historyTarget) return;
    stopFollowing();
    scrollInput.clear();
    manualAnchor.current = undefined;
    // Opening a run is a reading destination. Do not page through it until the
    // user scrolls, even when its short content fits entirely inside the viewport.
    paginationAllowed.current = false;
    setAllowPagination(false);
    const index = rows.findIndex(row => row.turnId === historyTarget.turnId);
    const version = readingVersion.current;
    let frame = 0, passes = 0;
    const restore = () => {
      if (readingVersion.current !== version) return;
      virtual.scrollToIndex(Math.max(0, index), { align: "start" });
      if (++passes < 3) frame = requestAnimationFrame(restore);
    };
    restore();
    return () => cancelAnimationFrame(frame);
  }, [historyTarget?.version, virtual]);
  const items = virtual.getVirtualItems();
  renderedRows.current = `${items[0]?.index}-${items.at(-1)?.index}`;
  const scrollOffset = virtual.scrollOffset ?? 0;
  const viewportHeight = root.current?.clientHeight ?? 0;
  const visibleIds = items.filter((item) => item.end >= scrollOffset
    && item.start <= scrollOffset + viewportHeight).flatMap((item) => {
      const row = rows[item.index]!;
      if (row.toolBatch && !row.toolBatch.expanded) return row.toolBatch.groupIds;
      return row.thinkingParts?.map(part => part.display_group_id) ?? row.groupId;
    });
  const visibleKey = JSON.stringify([...new Set(visibleIds)]);
  useLayoutEffect(() => { onVisibleGroups(JSON.parse(visibleKey)); }, [visibleKey, onVisibleGroups]);
  const load = useCallback(async (direction: "older" | "newer") => {
    if (busy.current) return;
    busy.current = true; retryDirection.current = direction; setLoading(true);
    try { await (direction === "older" ? loadOlder() : loadNewer()); }
    catch { /* The query owns the actual error, displayed below. */ }
    finally { busy.current = false; setLoading(false); }
  }, [loadOlder, loadNewer]);
  useEffect(() => {
    const el = root.current;
    if (!el || loading || pageError || !paginationAllowed.current) return;
    if (!rows.length) { if (hasOlder) void load("older"); return; }
    if (!initial.current) return;
    if (el.scrollTop <= 120 && hasOlder && !following) void load("older");
    else if (el.scrollHeight - el.scrollTop - el.clientHeight <= 120 && hasNewer) void load("newer");
  }, [pagingBoundary, totalSize, viewportHeight, following, hasOlder, hasNewer, loading, load, pageError, rows.length, allowPagination]);
  return <ImageViewGallery sessionId={sessionId}><div className="conversation-scroll-area">
    <div className="conversation-transcript" ref={root} style={{ overflowAnchor: "none" }} tabIndex={0}
      {...scrollInput.handlers}
      onMouseOver={(event) => setHoveredAnswer(answerAt(event.target))}
      onMouseLeave={() => setHoveredAnswer(undefined)}
      onFocusCapture={(event) => setFocusedAnswer(answerAt(event.target))}
      onBlurCapture={(event) => setFocusedAnswer(answerAt(event.relatedTarget))}
      onClickCapture={(event) => {
      const target = event.target as HTMLElement;
      const button = target.closest(".tool-batch-toggle, .process-summary, .user-message-toggle");
      const row = button?.closest<HTMLElement>("[data-conversation-row]");
      if (button && row && root.current) {
        if (button.matches(".process-summary") && button.getAttribute("aria-expanded") === "false") {
          // Don't collapse a group under someone reading a step when it finishes.
          const id = row.dataset.conversationRow!;
          const owner = batchOwners.get(id) ?? batchId(id);
          setBatchChoices(current => current.has(owner) ? current : new Map(current).set(owner, true));
        }
        // Tool results scroll independently. Let wheel input release bottom following.
        if (button.matches(".tool-op-summary")) return;
        scrollInput.clear();
        stopFollowing();
        const offset = row.getBoundingClientRect().top - root.current.getBoundingClientRect().top;
        if (button.matches(".tool-batch-toggle")) {
          manualAnchor.current = {id: row.dataset.conversationRow!, offset, bottom: false};
        } else if (offset < 0) {
          virtual.scrollToIndex(Number(row.dataset.index), { align: "start" });
        }
      }
    }} onScroll={(event) => {
      if (event.target !== root.current) return;
      scrollInput.onScroll(); scheduleAlignment();
      // Long rows can reach an edge without changing the virtual range. Trigger
      // the paging effect after the visible rows commit, only on edge changes.
      const el = event.currentTarget;
      setPagingBoundary(el.scrollTop <= 120 ? "start"
        : el.scrollHeight - el.scrollTop - el.clientHeight <= 120 ? "end" : null);
    }}>
      <div className="conversation-feed" ref={setFeed} style={{ position: "relative", paddingBlock: rows.length ? 0 : undefined, minHeight: rows.length ? undefined : "100%" }}>
        {!rows.length ? empty : items.map((item) => {
          const row = rows[item.index]!;
          const batch = row.toolBatch;
          const { joinsPrevious, joinsNext, paddingBottom, answerId: answer } = layoutAt(item.index);
          return <div key={item.key} ref={virtual.measureElement} data-index={item.index}
            data-conversation-row={row.id} data-display-group={row.groupId}
            data-tool-joins-previous={joinsPrevious || undefined} data-tool-joins-next={joinsNext || undefined}
            data-answer-id={answer} data-answer-active={Boolean(answer && (answer === hoveredAnswer || answer === focusedAnswer)) || undefined}
            style={{ position: "absolute", left: 0, width: "100%", paddingBottom }}>
            {batch ? <ToolBatchToggle batch={batch}
              onToggle={() => setBatchChoices(current => new Map(current).set(row.id, !batch.expanded))} /> : renderRow(row)}
          </div>;
        })}
      </div>
    </div>
    {loading ? <LoadingState layout="inline">{t.sessionDetail.loading}</LoadingState> : null}
    {pageError ? <Notice tone="danger" className="message-page-error" action={<Button size="sm" onClick={() => retryLatest ? jumpToLatest() : void load(retryDirection.current)}>{t.sessionDetail.retryEarlier}</Button>}>{pageError}</Notice> : null}
    <JumpToLatest visible={!following || connection === "detached"} onClick={() => {
      scrollInput.clear(); resumeFollowing(); jumpToLatest();
    }} />
  </div></ImageViewGallery>;
}
