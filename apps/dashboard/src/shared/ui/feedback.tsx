import type { HTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { useUiText } from "../i18n";
import { ICON } from "../icon-size";
import { Button } from "./button";
import { Spinner } from "./spinner";
import "./feedback.css";

interface StateProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  layout?: "block" | "inline";
}

interface EmptyStateProps extends StateProps {
  icon?: LucideIcon;
  title?: string;
  action?: ReactNode;
}

export function EmptyState({ layout = "block", icon: Icon, title, children, action, className, ...props }: EmptyStateProps) {
  return <div {...props} className={className ? `ui-empty-state ${className}` : "ui-empty-state"} data-layout={layout}>
    {Icon && <Icon aria-hidden="true" size={layout === "block" ? ICON.xl : ICON.md} />}
    {title && <p className="ui-empty-title">{title}</p>}
    {children != null && <div>{children}</div>}
    {action}
  </div>;
}

export function LoadingState({ layout = "block", children, className, ...props }: Omit<StateProps, "role">) {
  const t = useUiText();
  return <div {...props} className={className ? `ui-loading-state ${className}` : "ui-loading-state"} data-layout={layout} role="status">
    <Spinner size={layout === "block" ? "md" : "sm"} />
    <span>{children ?? t.common.loading}</span>
  </div>;
}

interface InlineErrorProps extends Omit<HTMLAttributes<HTMLDivElement>, "role"> {
  children: ReactNode;
  role?: "alert" | "none";
  onRetry?: () => void;
  retryLabel?: string;
}

export function InlineError({ role = "alert", onRetry, retryLabel, children, className, ...props }: InlineErrorProps) {
  const t = useUiText();
  return <div {...props} className={className ? `ui-inline-error ${className}` : "ui-inline-error"}
    role={role === "none" ? undefined : role}>
    <div className="ui-inline-error-text">{children}</div>
    {onRetry && <Button variant="ghost" size="sm" onClick={onRetry}>{retryLabel ?? t.common.retry}</Button>}
  </div>;
}
