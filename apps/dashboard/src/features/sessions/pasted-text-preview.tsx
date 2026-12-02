import { Dialog } from "../../shared/ui/dialog";

export function PastedTextPreview({ name, text, onClose }: { name: string; text: string; onClose(): void }) {
  return <Dialog size="md" dismissOnBackdrop className="quote-preview conversation-chrome-theme" title={name} onClose={onClose}>
    <pre className="quote-preview-content" tabIndex={0}>{text}</pre>
  </Dialog>;
}
