import React, { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "../content";
import { useUiText } from "../i18n";
import { IconButton } from "./button";

type HighlightApi = typeof import("highlight.js/lib/core").default;

/**
 * Only the languages that actually reach the transcript: tool payloads (shell,
 * json, yaml, diff) plus the file types this repo is written in. Registering
 * the full highlight.js bundle would multiply the download for grammars no
 * conversation here will ever contain.
 */
const LANGUAGE_MODULES: Record<string, () => Promise<{ default: unknown }>> = {
  bash: () => import("highlight.js/lib/languages/bash"),
  css: () => import("highlight.js/lib/languages/css"),
  diff: () => import("highlight.js/lib/languages/diff"),
  ini: () => import("highlight.js/lib/languages/ini"),
  javascript: () => import("highlight.js/lib/languages/javascript"),
  json: () => import("highlight.js/lib/languages/json"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  python: () => import("highlight.js/lib/languages/python"),
  sql: () => import("highlight.js/lib/languages/sql"),
  typescript: () => import("highlight.js/lib/languages/typescript"),
  xml: () => import("highlight.js/lib/languages/xml"),
  yaml: () => import("highlight.js/lib/languages/yaml"),
};

const EXTENSION_LANGUAGES: Record<string, string> = {
  bash: "bash", sh: "bash", shell: "bash", zsh: "bash", fish: "bash",
  css: "css",
  diff: "diff", patch: "diff",
  cfg: "ini", conf: "ini", ini: "ini", toml: "ini",
  cjs: "javascript", js: "javascript", jsx: "javascript", mjs: "javascript",
  json: "json", jsonl: "json",
  markdown: "markdown", md: "markdown",
  py: "python", pyi: "python",
  sql: "sql",
  cts: "typescript", mts: "typescript", ts: "typescript", tsx: "typescript",
  htm: "xml", html: "xml", svg: "xml", xml: "xml",
  yaml: "yaml", yml: "yaml",
};

/** Normalizes a Markdown fence label or extension onto a registered grammar. */
export function normalizeCodeLanguage(language: string): string {
  const normalized = language.trim().toLowerCase();
  if (LANGUAGE_MODULES[normalized]) return normalized;
  return EXTENSION_LANGUAGES[normalized] || "";
}

/** Maps a filename or path onto a registered language, or "" when unknown. */
export function languageForPath(path: string): string {
  const name = path.trim().replace(/\\/g, "/").split("/").at(-1) || "";
  const extension = name.includes(".") ? name.split(".").at(-1)?.toLowerCase() || "" : "";
  return EXTENSION_LANGUAGES[extension] || "";
}

let highlighterLoader: Promise<HighlightApi> | null = null;

function loadHighlighter(): Promise<HighlightApi> {
  if (!highlighterLoader) {
    highlighterLoader = (async () => {
      const core = (await import("highlight.js/lib/core")).default;
      const entries = Object.entries(LANGUAGE_MODULES);
      const modules = await Promise.all(entries.map(([, load]) => load()));
      entries.forEach(([name], index) => {
        core.registerLanguage(name, modules[index].default as never);
      });
      return core;
    })();
  }
  return highlighterLoader;
}

function CodeBlockCopyButton({ label, text }: { label: string; text: string }) {
  const t = useUiText();
  const [copiedAt, setCopiedAt] = useState<number | null>(null);
  useEffect(() => {
    if (copiedAt === null) return;
    const timer = window.setTimeout(() => setCopiedAt(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copiedAt]);

  return <IconButton size="sm" className="code-block-copy"
    icon={copiedAt === null ? Copy : Check} label={copiedAt === null ? label : t.common.copied}
    onPointerDown={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()}
    onClick={async event => {
      event.stopPropagation();
      try {
        await copyTextToClipboard(text);
        setCopiedAt(performance.now());
      } catch {
        setCopiedAt(null);
      }
    }} />;
}

/**
 * Renders code as code. Until the highlighter has loaded — and whenever the
 * language is one we do not register — the plain text still shows, so a
 * highlighting failure can never hide a tool's actual output. Markdown may
 * opt into detection for an unlabeled fence; tool output never guesses.
 */
export const CodeBlock = React.memo(function CodeBlock({
  code,
  language = "",
  className = "",
  autoDetect = false,
  lineNumbers = false,
  firstLine = 1,
  highlightLine,
  highlightEnd,
  copyLabel,
  copyText = code,
}: {
  code: string;
  language?: string;
  className?: string;
  autoDetect?: boolean;
  lineNumbers?: boolean;
  firstLine?: number;
  highlightLine?: number;
  highlightEnd?: number;
  copyLabel?: string;
  copyText?: string;
}) {
  const normalizedLanguage = normalizeCodeLanguage(language);
  const supported = Boolean(normalizedLanguage || autoDetect);
  const [html, setHtml] = useState("");

  useEffect(() => {
    if (!supported || !code) {
      setHtml("");
      return;
    }
    let cancelled = false;
    loadHighlighter()
      .then((highlighter) => {
        if (cancelled) return;
        const result = normalizedLanguage
          ? highlighter.highlight(code, { language: normalizedLanguage, ignoreIllegals: true })
          : highlighter.highlightAuto(code);
        setHtml(result.value);
      })
      .catch(() => {
        if (!cancelled) setHtml("");
      });
    return () => {
      cancelled = true;
    };
  }, [autoDetect, code, normalizedLanguage, supported]);

  const classes = ["code-block", normalizedLanguage ? `language-${normalizedLanguage}` : "", className]
    .filter(Boolean)
    .join(" ");

  const numbered = lineNumbers ? numberCodeLines(html || code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"), firstLine, highlightLine, highlightEnd) : "";
  const pre = (
    <pre className={classes}>
      {numbered ? <code className="hljs numbered-code" dangerouslySetInnerHTML={{ __html: numbered }} /> : html
        ? <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
        : <code>{code}</code>}
    </pre>
  );
  return copyLabel ? (
    <div className="code-block-frame">
      {pre}
      <CodeBlockCopyButton label={copyLabel} text={copyText} />
    </div>
  ) : pre;
});

/** Highlight.js emits spans only; reopen spans across lines so multiline tokens keep their colour. */
export function numberCodeLines(html: string, firstLine = 1, highlightLine?: number, highlightEnd = highlightLine): string {
  const stack: string[] = [], lines: string[] = []; let current = "";
  for (const token of html.split(/(<span[^>]*>|<\/span>|\r?\n)/g)) {
    if (token === "\n" || token === "\r\n") { lines.push(current + "</span>".repeat(stack.length)); current = stack.join(""); }
    else { if (token.startsWith("<span")) stack.push(token); else if (token === "</span>") stack.pop(); current += token; }
  }
  lines.push(current);
  return lines.map((line, i) => {
    const number = firstLine + i;
    const className = highlightLine !== undefined && number >= highlightLine && number <= (highlightEnd ?? highlightLine) ? "code-line file-target-line" : "code-line";
    return '<span class="' + className + '" data-line="' + number + '">' + (line || "&#8203;") + '</span>';
  }).join("");
}
