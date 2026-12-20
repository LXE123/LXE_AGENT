import type { ReactNode } from "react";

export function attachmentSuffix(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : "";
}

export function FileAttachmentInfo({ name, status }: { name: string; status?: ReactNode }) {
  const suffix = attachmentSuffix(name);
  return <span className="input-attachment-info">
    <span className="file-card-title"><span title={name}>{name}</span>{status}</span>
    {suffix ? <span className="input-attachment-suffix">{suffix}</span> : null}
  </span>;
}
