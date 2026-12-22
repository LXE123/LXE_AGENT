import { Spinner } from "./spinner";
import { Tooltip } from "./tooltip";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import type { LucideIcon } from "lucide-react";
import { ICON } from "../icon-size";
import "./button.css";

type ButtonVariant = "primary" | "secondary" | "contrast" | "danger-soft" | "danger" | "ghost";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | "plain";
  shape?: "pill";
  size?: ButtonSize;
  icon?: LucideIcon;
  trailingIcon?: LucideIcon;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label" | "title"> {
  title?: never;
  tooltip?: ReactNode | false;
  label: string;
  icon: LucideIcon;
  variant?: ButtonVariant;
  size?: "xs" | ButtonSize;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "secondary", size = "md", shape, icon: LeadingIcon, trailingIcon: TrailingIcon,
  loading, disabled, type = "button", className, children, ...props
}: ButtonProps) {
  const iconSize = size === "lg" ? "md" : "sm";
  return (
    <button {...props} type={type} className={className ? `ui-button ${className}` : "ui-button"}
      data-variant={variant} data-shape={shape} data-size={size} aria-busy={loading || props["aria-busy"]} disabled={disabled || loading}>
      {loading ? <Spinner size={iconSize} /> : LeadingIcon && <LeadingIcon aria-hidden="true" size={ICON[iconSize]} />}
      {children}
      {TrailingIcon && <TrailingIcon aria-hidden="true" size={ICON[iconSize]} />}
    </button>
  );
}

export function IconButton({
  label, icon: Icon, variant = "ghost", size = "md", loading, disabled, type = "button",
  tooltip = label, title: _title, className, ...props
}: IconButtonProps) {
  const button = (
    <button {...props} type={type} className={className ? `ui-button ui-icon-button ${className}` : "ui-button ui-icon-button"}
      data-variant={variant} data-size={size} aria-label={label}
      aria-busy={loading || props["aria-busy"]} disabled={disabled || loading}>
      {loading ? <Spinner size="md" /> : <Icon aria-hidden="true" size={ICON.md} />}
    </button>
  );
  return <Tooltip content={tooltip}>{button}</Tooltip>;
}
