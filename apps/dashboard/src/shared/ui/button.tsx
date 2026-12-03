import { Spinner } from "./spinner";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import type { LucideIcon } from "lucide-react";
import { ICON } from "../icon-size";
import "./button.css";

type ButtonVariant = "primary" | "secondary" | "contrast" | "danger" | "ghost";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  trailingIcon?: LucideIcon;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> {
  label: string;
  icon: LucideIcon;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "secondary", size = "md", icon: LeadingIcon, trailingIcon: TrailingIcon,
  loading, disabled, type = "button", className, children, ...props
}: ButtonProps) {
  const iconSize = size === "lg" ? "md" : "sm";
  return (
    <button {...props} type={type} className={className ? `ui-button ${className}` : "ui-button"}
      data-variant={variant} data-size={size} aria-busy={loading || props["aria-busy"]} disabled={disabled || loading}>
      {loading ? <Spinner size={iconSize} /> : LeadingIcon && <LeadingIcon aria-hidden="true" size={ICON[iconSize]} />}
      {children}
      {TrailingIcon && <TrailingIcon aria-hidden="true" size={ICON[iconSize]} />}
    </button>
  );
}

export function IconButton({
  label, icon: Icon, variant = "ghost", size = "md", loading, disabled, type = "button", title = label, className, ...props
}: IconButtonProps) {
  return (
    <button {...props} type={type} className={className ? `ui-button ui-icon-button ${className}` : "ui-button ui-icon-button"}
      data-variant={variant} data-size={size} aria-label={label} title={title}
      aria-busy={loading || props["aria-busy"]} disabled={disabled || loading}>
      {loading ? <Spinner size="md" /> : <Icon aria-hidden="true" size={ICON.md} />}
    </button>
  );
}
