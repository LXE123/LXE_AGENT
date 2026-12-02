import type { HTMLAttributes, ReactNode } from "react";
import { LoaderCircle, type LucideIcon } from "lucide-react";
import { ICON } from "../icon-size";
import "./badge.css";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";
type BadgeSize = "sm" | "md";

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: BadgeSize;
  icon?: LucideIcon;
  /** Work in progress: shows a spinning mark in place of the icon. */
  loading?: boolean;
  children: ReactNode;
}

/** A short, non-interactive label for a status or attribute. */
export function Badge({ tone = "neutral", size = "sm", icon, loading, className, children, ...props }: BadgeProps) {
  const Icon = loading ? LoaderCircle : icon;
  return (
    <span {...props} className={className ? `ui-badge ${className}` : "ui-badge"} data-tone={tone} data-size={size}>
      {Icon && <Icon aria-hidden="true" size={size === "md" ? ICON.sm : ICON.xs} className={loading ? "ui-badge-spinner" : undefined} />}
      {children}
    </span>
  );
}
