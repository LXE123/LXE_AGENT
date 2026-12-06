import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import rehypeKatex from "rehype-katex";
import type { Components, Options } from "react-markdown";

import "katex/dist/katex.min.css";
import { useUiText } from "../i18n";
import { workspaceFileLink, type WorkspaceFileLink } from "../markdown";
import { CodeBlock } from "./code-block";

export { markdownRemarkPlugins } from "../markdown-plugins";

export const markdownRehypePlugins: NonNullable<Options["rehypePlugins"]> = [rehypeKatex];

const MERMAID_LANGUAGE_PATTERN = /\blanguage-mermaid\b/;
const CODE_LANGUAGE_PATTERN = /\blanguage-([^\s]+)\b/;

type MermaidApi = typeof import("mermaid").default;

let mermaidLoader: Promise<MermaidApi> | null = null;
let mermaidRenderQueue: Promise<unknown> = Promise.resolve();

export function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidLoader) {
    mermaidLoader = import("mermaid").then((module) => module.default);
  }
  return mermaidLoader;
}

function renderMermaidChart(id: string, chart: string, container: HTMLDivElement) {
  // initialize changes Mermaid's global configuration. Keep it and the entire
  // async render together so several diagrams cannot overwrite each other's theme.
  const render = mermaidRenderQueue.then(async () => {
    const mermaid = await loadMermaid();
    const root = document.documentElement;
    const styles = getComputedStyle(container.closest(".message-markdown") ?? root);
    const color = (token: string) => styles.getPropertyValue(token).trim();
    const text = styles.color;
    const canvas = color("--surface-chrome");
    const stroke = color("--text-muted");
    const fontPixels = Number.parseFloat(styles.fontSize);
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      sequence: {
        actorFontSize: fontPixels,
        messageFontSize: fontPixels,
        noteFontSize: fontPixels,
      },
      themeVariables: {
        darkMode: root.dataset.theme === "dark",
        background: canvas,
        primaryColor: canvas,
        secondaryColor: color("--bg"),
        tertiaryColor: canvas,
        primaryTextColor: text,
        secondaryTextColor: text,
        tertiaryTextColor: text,
        primaryBorderColor: stroke,
        secondaryBorderColor: stroke,
        tertiaryBorderColor: stroke,
        lineColor: stroke,
        arrowheadColor: stroke,
        edgeLabelBackground: canvas,
        noteBkgColor: color("--bg"),
        noteTextColor: text,
        noteBorderColor: stroke,
        fontFamily: color("--font-sans"),
        fontSize: styles.fontSize,
      },
    });
    return mermaid.render(id, chart);
  });
  // A malformed diagram must not prevent subsequent diagrams from rendering.
  mermaidRenderQueue = render.catch(() => {});
  return render;
}

const EXTERNAL_LINK_PATTERN = /^https?:\/\//i;
export const OpenMarkdownFileContext = React.createContext<{
  sessionId: string;
  directory?: string;
  open(link: WorkspaceFileLink): void;
} | null>(null);

export const markdownComponents = {
  a: function MarkdownLink({ href, children, node: _node, ...props }) {
    const openFile = React.useContext(OpenMarkdownFileContext);
    const target = String(href ?? "");
    if (EXTERNAL_LINK_PATTERN.test(target)) {
      return <a {...props} href={target} rel="noreferrer noopener" target="_blank">{children}</a>;
    }
    const link = openFile && workspaceFileLink(target, openFile.directory);
    if (openFile && link) return <button type="button" role="link" className="markdown-file-link" data-file-href={target} title={props.title ?? link.path + (link.line ? ":" + link.line : "") + (link.endLine ? "-" + link.endLine : "")}
      data-linked-session={link.kind === "linked" ? openFile.sessionId : undefined} data-linked-path={link.kind === "linked" ? link.path : undefined}
      onClick={event => {
        if (event.detail > 0 && window.getSelection()?.isCollapsed === false) return;
        openFile.open(link);
      }}>{children}</button>;
    if ("data-footnote-backref" in props) return null;
    return <span className="markdown-inert-link">{children}</span>;
  },
  pre: function MarkdownPre({ children, ...props }) {
    const t = useUiText();
    const child = React.Children.count(children) === 1 ? React.Children.only(children) : null;
    if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
      const className = String(child.props.className || "");
      const code = String(child.props.children || "").replace(/\n$/, "");
      if (MERMAID_LANGUAGE_PATTERN.test(className)) {
        return <MermaidBlock chart={code} />;
      }
      const language = CODE_LANGUAGE_PATTERN.exec(className)?.[1] || "";
      return <CodeBlock autoDetect={!language} code={code} language={language} copyLabel={t.message.copyCode} />;
    }
    return <pre {...props}>{children}</pre>;
  },
  code({ className, children, ...props }) {
    return (
      <code {...props} className={className}>
        {children}
      </code>
    );
  },
  table({ children, ...props }) {
    return (
      <div className="markdown-table-scroll">
        <table {...props}>{children}</table>
      </div>
    );
  }
} satisfies Components;


export function MermaidBlock({ chart }: { chart: string }) {
  const t = useUiText();
  const container = useRef<HTMLDivElement>(null);
  const reactId = useId();
  const mermaidId = useMemo(
    () => `skill-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
    [reactId]
  );
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const chartText = chart.trim();

  useLayoutEffect(() => {
    const diagram = container.current?.querySelector("svg");
    // Mermaid emits responsive SVGs with width="100%". Keep their drawing
    // scale when the viewport narrows so labels stay legible while scrolling.
    if (diagram?.getAttribute("width") === "100%" && diagram.viewBox.baseVal.width > 0) {
      diagram.setAttribute("width", String(diagram.viewBox.baseVal.width));
    }
  }, [svg]);

  useEffect(() => {
    let cancelled = false;
    let revision = 0;

    async function renderMermaid() {
      const currentRevision = ++revision;
      setSvg("");
      setError("");
      if (!chartText || !container.current) {
        return;
      }
      try {
        const result = await renderMermaidChart(mermaidId, chartText, container.current);
        if (!cancelled && currentRevision === revision) {
          setSvg(result.svg);
        }
      } catch (err) {
        if (!cancelled && currentRevision === revision) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    }

    const observer = new MutationObserver(() => { void renderMermaid(); });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-font-size"],
    });
    void renderMermaid();
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [chartText, mermaidId]);

  if (error) {
    return (
      <div ref={container} className="mermaid-block error">
        <div className="mermaid-block-status error">{t.mermaid.renderError(error)}</div>
        <pre className="mermaid-source-fallback">{chart}</pre>
      </div>
    );
  }

  if (!svg) {
    return <div ref={container} className="mermaid-block-status">{t.mermaid.rendering}</div>;
  }

  return (
    <div
      ref={container}
      className="mermaid-block"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
