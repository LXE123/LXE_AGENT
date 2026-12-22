import { Tooltip } from "./tooltip";
import { Spinner } from "./spinner";
import { IconButton } from "./button";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, CornerDownLeft, ExternalLink, RotateCw } from "lucide-react";
import { ICON } from "../icon-size";
import { useUiText } from "../i18n";
import "./browser-toolbar.css";

type BrowserAction = "back" | "forward" | "reload" | { url: string };

interface BrowserToolbarProps {
  url: string;
  enabled: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  loading?: boolean;
  onAction: (action: BrowserAction) => void | Promise<unknown>;
  homePage?: { url: string; label: string; icon: ReactNode };
  onOpenExternal?: (url: string) => void;
  extraAction?: ReactNode;
}

export function BrowserToolbar({ url, enabled, canGoBack, canGoForward, loading, onAction, homePage, onOpenExternal, extraAction }: BrowserToolbarProps) {
  const t = useUiText();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const editing = draft !== null;
  useLayoutEffect(() => { if (editing) input.current?.select(); }, [editing]);

  async function run(action: BrowserAction) {
    setMessage("");
    try {
      await onAction(action);
      if (typeof action === "object" && input.current?.value === action.url) {
        input.current.blur();
        setDraft(null);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  return <div className="browser-toolbar-container">
    <form className="browser-toolbar" aria-label={t.manualTools.browser}
      onSubmit={event => { event.preventDefault(); if (enabled && draft?.trim()) void run({ url: draft }); }}>
      <div className="browser-toolbar-history">
        <IconButton size="sm" icon={ArrowLeft} label={t.manualTools.back}
          disabled={!enabled || !canGoBack} onClick={() => void run("back")} />
        <IconButton size="sm" icon={ArrowRight} label={t.manualTools.forward}
          disabled={!enabled || !canGoForward} onClick={() => void run("forward")} />
        <Tooltip content={t.filePreview.refresh}>
          <button className="browser-toolbar-reload" type="button" data-preview-refresh aria-label={t.filePreview.refresh}
            disabled={!enabled} onClick={() => void run("reload")}>{loading ? <Spinner size="md" /> : <RotateCw size={ICON.md} />}</button>
        </Tooltip>
      </div>
      <div className="browser-toolbar-address" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDraft(null);
      }} onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          setMessage("");
          (event.target as HTMLElement).blur();
        }
      }}>
        <input ref={input} aria-label={t.manualTools.address} inputMode="url" spellCheck={false}
          autoComplete="off" autoCapitalize="none" disabled={!enabled} placeholder="https://"
          value={draft ?? (URL.canParse(url) ? new URL(url).host : url)}
          onFocus={() => setDraft(previous => previous ?? url)}
          onKeyDown={event => {
            if (event.key.toLowerCase() !== "a" || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return;
            const mac = window.lxe?.desktop?.platform === "darwin" || /Mac/.test(navigator.platform);
            const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
            if (primary) {
              event.preventDefault();
              event.currentTarget.select();
            }
          }}
          onChange={event => { setDraft(event.target.value); setMessage(""); }} />
        {editing && <IconButton size="sm" icon={CornerDownLeft} className="browser-toolbar-go" type="submit" label={t.manualTools.go}
          disabled={!enabled || !draft.trim()} onMouseDown={event => event.preventDefault()} />}
      </div>
      {(extraAction || onOpenExternal || homePage) && <div className="browser-toolbar-actions">
        {extraAction}
        {onOpenExternal && <IconButton icon={ExternalLink} label={t.manualTools.openExternal}
          disabled={!url} onClick={() => onOpenExternal(url)} />}
        {homePage && <Tooltip content={homePage.label}>
          <button type="button" className="browser-toolbar-home" disabled={!enabled}
            aria-label={homePage.label} onClick={() => void run({ url: homePage.url })}>
            {homePage.icon}
          </button>
        </Tooltip>}
      </div>}
    </form>
    {message && <div className="browser-toolbar-error" role="alert">{message}</div>}
  </div>;
}
