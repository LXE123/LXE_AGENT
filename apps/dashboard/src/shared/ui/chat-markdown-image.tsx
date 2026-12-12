import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Components } from "react-markdown";
import { createImageUrl, errorText, filesApi } from "../../features/file-preview/api";
import { workspaceFileLink } from "../markdown";
import { ImageViewer, useImageDialog } from "./image-preview-dialog";
import { markdownComponents, OpenMarkdownFileContext } from "./markdown";

const InsideLink = createContext(false);
const MarkdownLink = markdownComponents.a;

function RemoteImage({ src, alt, title }: { src: string; alt: string; title?: string }) {
  const insideLink = useContext(InsideLink);
  const { show, dialog } = useImageDialog();
  const image = <img src={src} alt={alt} title={title} />;
  return <span className="chat-markdown-image" onClick={event => {
    // React also bubbles clicks from the portal. Never activate an enclosing link.
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.contains(event.target as Node)) show();
  }}>
    {insideLink ? image : <a href={src} rel="noreferrer noopener">{image}</a>}
    {dialog && <ImageViewer name={alt || src.split(/[?#]/)[0]?.split("/").pop() || src} url={src} dialog={dialog} />}
  </span>;
}

function WorkspaceImage({ session, path, alt, title, open }: { session: string; path: string; alt: string; title?: string; open?(): void }) {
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
    {url && !error ? <img src={url} alt={alt} onClick={open && (event => {
      // Only intercept the primary click. Context menus still see the original link.
      event.preventDefault();
      event.stopPropagation();
      open();
    })} onError={() => setError("Image could not be decoded: " + path)} /> : alt}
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
    if (/^(?:https?:)?\/\//i.test(href)) return <RemoteImage src={href} alt={alt ?? ""} title={title} />;
    const link = context && workspaceFileLink(href, context.directory);
    if (!context || !link) return <span>{alt}</span>;
    const label = alt || link.path.split("/").at(-1) || link.path;
    const content = link.kind === "workspace"
      ? <WorkspaceImage key={JSON.stringify([context.sessionId, link.path])} session={context.sessionId} path={link.path} alt={label} title={title}
        open={insideLink ? () => context.open(link) : undefined} />
      : label;
    return insideLink ? content : <MarkdownLink href={href} title={title}>{content}</MarkdownLink>;
  },
};
