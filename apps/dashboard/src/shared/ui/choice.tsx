import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { ICON } from "../icon-size";
import { Tooltip } from "./tooltip";
import "./choice.css";

const withClass = (base: string, className?: string) => className ? `${base} ${className}` : base;

interface ToggleInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size" | "children"> {
  /** Visible text. Without it, give the control an `aria-label`. */
  children?: ReactNode;
  /** Red border and aria-invalid. Native `:user-invalid` (for example `required`) looks the same. */
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** A checkbox with its label. Use it for one on/off choice that is saved with the form. */
export function Checkbox({ children, invalid, className, ...props }: ToggleInputProps) {
  return (
    <label className={withClass("ui-check", className)}>
      <span className="ui-check-box">
        <input {...props} type="checkbox" className="ui-check-input" aria-invalid={invalid || props["aria-invalid"] || undefined} />
        <Check aria-hidden="true" size={ICON.xs} strokeWidth={3} className="ui-check-mark" />
      </span>
      {children != null && <span className="ui-check-label">{children}</span>}
    </label>
  );
}

interface CheckboxChipProps extends ToggleInputProps {
  /** Quiet second text after the label, such as a site's full name. */
  detail?: ReactNode;
}

/**
 * A checkbox drawn as a chip, for picking several items from a short set (weekdays, stores, sites).
 * Checked chips take the solid accent fill; no mark is added, so the row does not shift when toggled.
 */
export function CheckboxChip({ children, detail, invalid, className, ...props }: CheckboxChipProps) {
  return (
    <label className={withClass("ui-chip", className)}>
      <input {...props} type="checkbox" className="ui-chip-input" aria-invalid={invalid || props["aria-invalid"] || undefined} />
      <span className="ui-chip-body">
        <span className="ui-chip-label">{children}</span>
        {detail != null && <small className="ui-chip-detail">{detail}</small>}
      </span>
    </label>
  );
}

/** An on/off switch for a setting that takes effect at once. */
export function Switch({ children, invalid, className, ...props }: ToggleInputProps) {
  return (
    <label className={withClass("ui-switch", className)}>
      <input {...props} type="checkbox" role="switch" className="ui-switch-input" aria-invalid={invalid || props["aria-invalid"] || undefined} />
      {children != null && <span className="ui-switch-label">{children}</span>}
    </label>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  /** Visible text, or the accessible name when the control is icon-only. */
  label: string;
  icon?: LucideIcon;
  /** Tooltip, for a longer description of the option. */
  title?: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string> {
  variant?: "default" | "flat";
  /** Names the group for screen readers. */
  label: string;
  value: T;
  options: readonly SegmentedOption<NoInfer<T>>[];
  onChange(value: NoInfer<T>): void;
  /** md (32px, 13px text) is the default; sm (28px, 12px text) is for compact headers. */
  size?: "sm" | "md";
  /** Show only each option's icon; its label is still read out and shown as a tooltip. */
  iconOnly?: boolean;
  /** Form field name. One is generated when omitted, so arrow keys move within this group only. */
  name?: string;
  disabled?: boolean;
  /** Positioning only (width, margins, grid placement). Options share the width equally. */
  className?: string;
}

/**
 * Pick one of two to five options. Built on native radios: Tab enters the group once, arrow keys
 * move the choice, and screen readers announce a radio group.
 */
export function SegmentedControl<T extends string>({
  label, value, options, onChange, variant, size = "md", iconOnly = false, name, disabled = false, className,
}: SegmentedControlProps<T>) {
  const autoName = useId();
  const group = name ?? `segmented-${autoName}`;
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}
      className={withClass("ui-segmented", className)} data-variant={variant} data-size={size}>
      {options.map(option => {
        const Icon = option.icon;
        return (
          <label key={option.value} className="ui-segment">
            <Tooltip content={option.title ?? (iconOnly ? option.label : undefined)}>
              <input type="radio" className="ui-segment-input" name={group} value={option.value}
                checked={option.value === value} disabled={disabled || option.disabled}
                aria-label={iconOnly ? option.label : undefined} onChange={() => onChange(option.value)} />
            </Tooltip>
            <span className="ui-segment-body">
              {Icon && <Icon aria-hidden="true" size={size === "sm" ? ICON.sm : ICON.md} />}
              {!iconOnly && option.label}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** Choose by appearance. Keep one native radio group even when the samples wrap. */
export function VisualChoice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly { value: NoInfer<T>; label: string; sample: ReactNode }[];
  onChange(value: NoInfer<T>): void;
}) {
  const name = useId();
  return <div className="ui-visual-choice" role="radiogroup" aria-label={label}>
    {options.map(option => (
      <label key={option.value}>
        <Tooltip content={option.label}>
          <input className="ui-visual-input" type="radio" name={name} value={option.value} aria-label={option.label}
            checked={option.value === value} onChange={() => onChange(option.value)} />
        </Tooltip>
        <span aria-hidden="true">{option.sample}</span>
      </label>
    ))}
  </div>;
}
