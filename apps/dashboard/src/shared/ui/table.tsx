import type { CSSProperties, ReactNode } from "react";
import "./table.css";

interface TableProps {
  label: string;
  variant?: "plain";
  focusable?: boolean;
  stickyHeader?: boolean;
  maxHeight?: CSSProperties["maxHeight"];
  minWidth?: CSSProperties["minWidth"];
  className?: string;
  children: ReactNode;
}

export function Table({ label, variant, focusable, stickyHeader, maxHeight, minWidth, className, children }: TableProps) {
  return <div className={className ? `ui-table-scroll ${className}` : "ui-table-scroll"} style={{ maxHeight }}
    tabIndex={focusable ? 0 : undefined} role={focusable ? "region" : undefined} aria-label={focusable ? label : undefined}>
    <table className="ui-table" aria-label={label} data-variant={variant}
      data-sticky-header={stickyHeader || undefined} style={{ minWidth }}>
      {children}
    </table>
  </div>;
}
