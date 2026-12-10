import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Components } from "react-markdown";
import { createImageUrl, errorText, filesApi } from "../../features/file-preview/api";
import { workspaceFileLink } from "../markdown";
import { markdownComponents, OpenMarkdownFileContext } from "./markdown";

const InsideLink = createContext(false);
const MarkdownLink = markdownComponents.a;

function WorkspaceImage({ session, path, alt, title }: { session: string; path: string; alt: string; title?: string }) {
  const container = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    const load = async () => {
      try {
        const { bytes, extension } = await filesApi().call({ operation: "read-workspace-image", input: { session_id: session, path } });
        if (active) {
          objectUrl = createImageUrl(bytes, extension);
          setUrl(objectUrl);
        }
      } catch (cause) { if (active) setError(errorText(cause)); }
    };
    const observer = new IntersectionObserver(entries => {
      if (active && entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void load();
      }
    }, { rootMargin: "160px" });
    observer.observe(container.current!);
    return () => {
      active = false;
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [session, path]);
  return <span className="chat-markdown-image" ref={container} title={error || title}>
    {url && !error ? <img src={url} alt={alt} onError={() => setError("Image could not be decoded: " + path)} /> : alt}
  </span>;
}

export const chatMarkdownComponents: Components = {
  ...markdownComponents,
  a(props) {
    return <InsideLink.Provider value={true}><MarkdownLink {...props} /></InsideLink.Provider>;
  },
  img({ src, alt, title }) {
    const context = useContext(OpenMarkdownFileContext);
    const insideLink = useContext(InsideLink);
    const href = typeof src === "string" ? src : "";
    if (/^(?:https?:)?\/\//i.test(href)) return <img src={href} alt={alt} title={title} />;
    const link = context && workspaceFileLink(href, context.directory);
    if (!context || !link) return <span>{alt}</span>;
    const label = alt || link.path.split("/").at(-1) || link.path;
    const content = link.kind === "workspace"
      ? <WorkspaceImage key={JSON.stringify([context.sessionId, link.path])} session={context.sessionId} path={link.path} alt={label} title={title} />
      : label;
    return insideLink ? content : <MarkdownLink href={href} title={title}>{content}</MarkdownLink>;
  },
};
