import { useId, useImperativeHandle, useLayoutEffect, useRef, type Ref, type FormHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useUiText } from "../i18n";
import { Button, IconButton } from "./button";
import "./dialog.css";

export type DialogSize = "sm" | "md" | "lg" | "xl";

type DialogProps = {
  open?: boolean;
  ref?: Ref<HTMLDialogElement>;
  onClose(): void;
  size?: DialogSize;
  eyebrow?: ReactNode;
  description?: ReactNode;
  headerActions?: ReactNode;
  closeButton?: boolean;
  closeLabel?: string;
  dismissOnBackdrop?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
  busy?: boolean;
  footer?: ReactNode;
  footerStart?: ReactNode;
  form?: Omit<FormHTMLAttributes<HTMLFormElement>, "children">;
  className?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  children?: ReactNode;
} & ({ bare?: false; title: ReactNode } | { bare: true; title?: ReactNode });

function availableControls(dialog: HTMLDialogElement, selector: string) {
  return Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(element =>
    !element.matches(":disabled") && !element.closest("[inert], [popover]:not(:popover-open)") && element.checkVisibility({ visibilityProperty: true }));
}

export function Dialog({
  open = true, ref: forwardedRef, onClose, size = "md", title, eyebrow, description, headerActions, closeButton = true, closeLabel,
  dismissOnBackdrop = false, busy, footer, footerStart, form, bare, className, children, onKeyDown,
  "aria-label": label, "aria-describedby": extraDescription,
}: DialogProps) {
  const t = useUiText();
  const ref = useRef<HTMLDialogElement>(null);
  useImperativeHandle(forwardedRef, () => ref.current!, []);
  const startedOutside = useRef(false);
  const titleId = useId(), descriptionId = useId();
  const describedBy = [description && descriptionId, extraDescription].filter(Boolean).join(" ") || undefined;

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    const initial = availableControls(dialog, "[data-autofocus]")[0] ?? availableControls(dialog, "input, select, textarea")[0]
      ?? availableControls(dialog, "footer button")[0] ?? dialog;
    initial.focus();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open]);

  function isBackdropHit(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false;
    if (bare) return true;
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom;
  }

  const contents = bare ? children : <>
    <header className="ui-dialog-header">
      <div className="ui-dialog-heading">
        {eyebrow && <div className="ui-dialog-eyebrow">{eyebrow}</div>}
        <h2 id={titleId}>{title}</h2>
        {description && <div className="ui-dialog-description" id={descriptionId}>{description}</div>}
      </div>
      <div className="ui-dialog-actions">
        {headerActions}
        {closeButton && <IconButton variant="ghost" size="md" icon={X} label={closeLabel ?? t.detailModal.close} disabled={busy} onClick={onClose} />}
      </div>
    </header>
    {children != null && <div className="ui-dialog-body">{children}</div>}
    {(footer || footerStart) && <footer className="ui-dialog-footer">
      {footerStart && <div className="ui-dialog-footer-start">{footerStart}</div>}
      {footer}
    </footer>}
  </>;

  const element = <dialog ref={ref} inert={!open} tabIndex={-1} className={["ui-dialog", className].filter(Boolean).join(" ")}
    data-size={bare ? undefined : size} aria-label={label}
    aria-labelledby={bare ? undefined : titleId} aria-describedby={describedBy} aria-busy={busy}
    onCancel={event => event.preventDefault()}
    onClose={event => {
      const dialog = event.currentTarget;
      // close() queues an event. Ignore cleanup events after a remount (StrictMode).
      if (!open || event.target !== dialog || dialog !== ref.current || dialog.open || !dialog.isConnected) return;
      if (busy) dialog.showModal();
      else onClose();
    }}
    onKeyDown={event => {
      if (event.defaultPrevented || (event.target as Element).closest("dialog") !== event.currentTarget) return;
      onKeyDown?.(event);
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        if (event.currentTarget.querySelector(':popover-open:not([popover="manual"])')) return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
      } else if (event.key === "Tab") {
        const dialog = event.currentTarget;
        const controls = availableControls(dialog, "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable=true]")
          .filter(element => element.tabIndex >= 0 || element.isContentEditable);
        const first = controls[0], last = controls.at(-1);
        const boundary = event.shiftKey ? first : last;
        if (!first || document.activeElement === dialog || document.activeElement === boundary) {
          event.preventDefault();
          const next = event.shiftKey ? last : first;
          (next ?? dialog).focus();
        }
      }
    }}
    onPointerDown={event => { startedOutside.current = dismissOnBackdrop && !busy && isBackdropHit(event); }}
    onPointerCancel={() => { startedOutside.current = false; }}
    onClick={event => {
      const dismiss = startedOutside.current && dismissOnBackdrop && !busy && isBackdropHit(event);
      startedOutside.current = false;
      if (dismiss) onClose();
    }}>
    {form ? <form {...form}>{contents}</form> : contents}
  </dialog>;
  return typeof document === "undefined" ? element : createPortal(element, document.body);
}

interface ConfirmDialogProps {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel: ReactNode;
  tone?: "primary" | "contrast" | "danger-soft" | "danger";
  pending?: boolean;
  confirmDisabled?: boolean;
  error?: ReactNode;
  onConfirm(): void;
  onCancel(): void;
  className?: string;
}

export function ConfirmDialog({ title, description, children, confirmLabel, cancelLabel, tone = "primary",
  pending, confirmDisabled, error, onConfirm, onCancel, className }: ConfirmDialogProps) {
  const noteId = useId();
  return <Dialog size="sm" title={title} description={description} closeButton={false} busy={pending}
    onClose={onCancel} className={className} aria-describedby={children ? noteId : undefined}
    footer={<>
      <Button size="lg" data-autofocus disabled={pending} onClick={onCancel}>{cancelLabel}</Button>
      <Button size="lg" variant={tone} loading={pending} disabled={confirmDisabled} onClick={onConfirm}>{confirmLabel}</Button>
    </>}>
    {children && <div id={noteId}>{children}</div>}
    {error && <div className="ui-dialog-error" role="alert">{error}</div>}
  </Dialog>;
}
