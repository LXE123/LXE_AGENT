import { Spinner } from "./spinner";
import type { HTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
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
export function Badge({ tone = "neutral", size = "sm", icon: Icon, loading, className, children, ...props }: BadgeProps) {
  const markSize = size === "md" ? "sm" : "xs";
  return (
    <span {...props} className={className ? `ui-badge ${className}` : "ui-badge"} data-tone={tone} data-size={size}>
      {loading ? <Spinner size={markSize} /> : Icon && <Icon aria-hidden="true" size={ICON[markSize]} />}
      {children}
    </span>
  );
}
