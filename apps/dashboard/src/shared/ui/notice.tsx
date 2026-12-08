import type { HTMLAttributes, ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { useUiText } from "../i18n";
import { ICON } from "../icon-size";
import { IconButton } from "./button";
import "./notice.css";

export type NoticeTone = "neutral" | "success" | "warning" | "danger";

const toneIcon: Record<NoticeTone, LucideIcon> = {
  neutral: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
};

interface NoticeProps extends Omit<HTMLAttributes<HTMLDivElement>, "title" | "role"> {
  tone?: NoticeTone;
  /** Replaces the tone's icon; `null` hides the icon. */
  icon?: LucideIcon | null;
  title?: ReactNode;
  /** Buttons for this notice. They sit to the right and wrap below when the row is narrow. */
  action?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  /** Danger announces as an alert, the rest as status. Use "none" for notices that are already on screen in a list. */
  role?: "alert" | "status" | "none";
  children?: ReactNode;
}

/** An in-page message about the section it sits in. Floating feedback is not a notice. */
export function Notice({
  tone = "neutral", icon, title, action, onDismiss, dismissLabel, role, className, children, ...props
}: NoticeProps) {
  const t = useUiText();
  const Icon = icon === undefined ? toneIcon[tone] : icon;
  const resolvedRole = role ?? (tone === "danger" ? "alert" : "status");
  return (
    <div {...props} className={className ? `ui-notice ${className}` : "ui-notice"} data-tone={tone}
      role={resolvedRole === "none" ? undefined : resolvedRole}>
      <div className="ui-notice-main">
        <div className="ui-notice-content">
          {Icon && <span className="ui-notice-icon"><Icon aria-hidden="true" size={ICON.md} /></span>}
          <div className="ui-notice-text">
            {title && <strong className="ui-notice-title">{title}</strong>}
            {children != null && children !== false && <div className="ui-notice-body">{children}</div>}
          </div>
        </div>
        {action && <div className="ui-notice-actions">{action}</div>}
      </div>
      {onDismiss && <IconButton size="sm" icon={X} label={dismissLabel ?? t.common.dismissNotice} className="ui-notice-dismiss" onClick={onDismiss} />}
    </div>
  );
}
