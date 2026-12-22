import {
  createContext, useContext, useId, useRef,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { useUiText } from "../i18n";
import { ICON } from "../icon-size";
import { IconButton } from "./button";
import "./field.css";

export type ControlSize = "sm" | "md";

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

/** A nested control outside the labelled input must not inherit its id, hints or errors. */
export function FieldContextReset({ children }: { children: ReactNode }) {
  return <FieldContext.Provider value={null}>{children}</FieldContext.Provider>;
}

interface ControlOwnProps {
  /** md (36px, 13px text) is the default; sm (28px, 12px text) is for compact rows and toolbars. */
  size?: ControlSize;
  /** Shows the error border and sets aria-invalid. Inside a Field, its `error` does this for you. */
  invalid?: boolean;
}

/** Joins the Field's id, description and error state with what the caller passed. */
function useControlProps(id: string | undefined, describedBy: string | undefined, invalid: boolean | undefined,
  ariaInvalid: InputHTMLAttributes<HTMLElement>["aria-invalid"]) {
  const field = useContext(FieldContext);
  const ids = [field?.describedBy, describedBy].filter(Boolean).join(" ");
  const isInvalid = Boolean(invalid || field?.invalid || ariaInvalid === true || ariaInvalid === "true");
  return {
    id: id ?? field?.id,
    "aria-describedby": ids || undefined,
    "aria-invalid": isInvalid || undefined,
  };
}

const withClass = (base: string, className?: string) => className ? `${base} ${className}` : base;

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size">, ControlOwnProps {
  ref?: Ref<HTMLInputElement>;
}

/** Single-line text entry: text, password, url, number, search, date and time types. */
export function Input({ size = "md", invalid, type = "text", className, id, ...props }: InputProps) {
  const control = useControlProps(id, props["aria-describedby"], invalid, props["aria-invalid"]);
  return <input {...props} {...control} type={type} className={withClass("ui-control ui-input", className)} data-size={size} />;
}

export function SearchInput({ value, onValueChange, clearLabel, ...props }: Omit<InputProps, "type" | "value" | "ref" | "onChange"> & {
  value: string; onValueChange(value: string): void; clearLabel: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="ui-search">
    <Search size={ICON.md} aria-hidden />
    <Input {...props} type="search" ref={input} value={value} onChange={event => onValueChange(event.currentTarget.value)} />
    {value && <IconButton className="ui-search-clear" size="sm" icon={X} label={clearLabel}
      onClick={() => { onValueChange(""); input.current?.focus(); }} />}
  </div>;
}

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, ControlOwnProps {
  ref?: Ref<HTMLTextAreaElement>;
}

/** Multi-line text entry. Set the starting height with `rows`; people can drag it taller. */
export function Textarea({ size = "md", invalid, className, id, ...props }: TextareaProps) {
  const control = useControlProps(id, props["aria-describedby"], invalid, props["aria-invalid"]);
  return <textarea {...props} {...control} className={withClass("ui-control ui-textarea", className)} data-size={size} />;
}

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size">, ControlOwnProps {
  ref?: Ref<HTMLSelectElement>;
  children: ReactNode;
}

/**
 * Native select with the shared arrow. The option list stays native, so keyboard and screen reader
 * behaviour come from the platform. `className` goes on the outer box, so width and margins work.
 */
export function Select({ size = "md", invalid, className, id, children, ...props }: SelectProps) {
  const control = useControlProps(id, props["aria-describedby"], invalid, props["aria-invalid"]);
  return (
    <span className={withClass("ui-select", className)} data-size={size}>
      <select {...props} {...control} className="ui-control ui-select-control" data-size={size}>{children}</select>
      <ChevronDown aria-hidden="true" size={ICON.xs} className="ui-select-arrow" />
    </span>
  );
}

interface SelectButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  size?: ControlSize;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * A button that looks like a Select, for pickers that open their own popup (dates, times, custom lists).
 * The caller owns the popup and aria-expanded. `className` goes on the outer box, like Select.
 */
export function SelectButton({ size = "md", className, children, id, ...props }: SelectButtonProps) {
  const control = useControlProps(id, props["aria-describedby"], undefined, props["aria-invalid"]);
  return (
    <span className={withClass("ui-select", className)} data-size={size}>
      <button {...props} {...control} type="button" className="ui-control ui-select-control ui-select-button" data-size={size}>{children}</button>
      <ChevronDown aria-hidden="true" size={ICON.xs} className="ui-select-arrow" />
    </span>
  );
}

interface FieldProps {
  /** Visible label. It is linked to the control, so the control needs no aria-label. */
  label: ReactNode;
  /** Short help text under the control, read out with it. */
  hint?: ReactNode;
  /** Error text under the control. When present the control turns red and is marked invalid. */
  error?: ReactNode;
  /** Adds a quiet "选填" after the label. */
  optional?: boolean;
  /** stack: label above (forms, dialogs). row: label left, control right, hairline between rows (settings). */
  layout?: "stack" | "row";
  /** Id for the control. Put it here rather than on the control so the label stays linked. */
  id?: string;
  /** Positioning only (margins, grid placement, width). */
  className?: string;
  children: ReactNode;
}

/** Label, control, hint and error, wired together for screen readers. Holds one Input, Select or Textarea. */
export function Field({ label, hint, error, optional, layout = "stack", id, className, children }: FieldProps) {
  const t = useUiText();
  const autoId = useId();
  const controlId = id ?? `field-${autoId}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const invalid = error != null && error !== false && error !== "";
  return (
    <FieldContext.Provider value={{ id: controlId, describedBy, invalid }}>
      <div className={withClass("ui-field", className)} data-layout={layout}>
        <label className="ui-field-label" htmlFor={controlId}>
          {label}{optional && <span className="ui-field-optional">{t.common.optional}</span>}
        </label>
        <div className="ui-field-body">
          {children}
          {hint && <p className="ui-field-hint" id={hintId}>{hint}</p>}
          {invalid && <p className="ui-field-error" id={errorId}>{error}</p>}
        </div>
      </div>
    </FieldContext.Provider>
  );
}
