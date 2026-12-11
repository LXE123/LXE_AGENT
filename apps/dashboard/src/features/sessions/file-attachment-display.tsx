import type { ReactNode } from "react";
import { File } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import csvIcon from "../../assets/file-types/csv.png";
import htmlIcon from "../../assets/file-types/html.png";
import xlsIcon from "../../assets/file-types/xls.png";
import xlsxIcon from "../../assets/file-types/xlsx.png";

/* Use an icon only for the exact extension; an unknown type keeps the generic file icon. */
export const FILE_TYPE_ICONS: Record<string, string> = {
  CSV: csvIcon,
  HTML: htmlIcon,
  XLS: xlsIcon,
  XLSX: xlsxIcon,
};

// The compact fallback icon has room for five characters. The file details
// below the filename still show the complete suffix, if there is one.
export function fileExtensionLabel(name: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(name.trim());
  return match?.[1] ? match[1].slice(0, 5).toUpperCase() : "FILE";
}

export function attachmentSuffix(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : "";
}

export function FileAttachmentIcon({ name }: { name: string }) {
  const icon = FILE_TYPE_ICONS[attachmentSuffix(name)];
  return <span className="input-attachment-file-icon" aria-hidden="true">
    {icon ? <img src={icon} alt="" draggable={false} /> : <File size={ICON.lg} />}
  </span>;
}

export function FileAttachmentInfo({ name, status }: { name: string; status?: ReactNode }) {
  const suffix = attachmentSuffix(name);
  return <span className="input-attachment-info">
    <span className="file-card-title"><span title={name}>{name}</span>{status}</span>
    {suffix ? <span className="input-attachment-suffix">{suffix}</span> : null}
  </span>;
}
