import { observeActivity } from "../motion";
import { LoaderCircle } from "lucide-react";
import { ICON } from "../icon-size";
import "./spinner.css";

interface SpinnerProps {
  size?: "xs" | "sm" | "md" | "lg";
  label?: string;
  className?: string;
}

export function Spinner({ size = "md", label, className }: SpinnerProps) {
  return <LoaderCircle ref={observeActivity} className={className ? `ui-spinner ${className}` : "ui-spinner"} size={ICON[size]}
    role={label ? "status" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true} />;
}
