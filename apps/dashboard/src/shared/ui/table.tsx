import type { CSSProperties, ReactNode } from "react";
import "./table.css";

interface TableProps {
  label: string;
  stickyHeader?: boolean;
  maxHeight?: CSSProperties["maxHeight"];
  minWidth?: CSSProperties["minWidth"];
  className?: string;
  children: ReactNode;
}

export function Table({ label, stickyHeader, maxHeight, minWidth, className, children }: TableProps) {
  return <div className={className ? `ui-table-scroll ${className}` : "ui-table-scroll"} style={{ maxHeight }}>
    <table className="ui-table" aria-label={label} data-sticky-header={stickyHeader || undefined} style={{ minWidth }}>
      {children}
    </table>
  </div>;
}
