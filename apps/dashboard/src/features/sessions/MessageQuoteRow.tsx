import { IconButton } from "../../shared/ui/button";
import { useState } from "react";
import { CornerUpLeft, X } from "lucide-react";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { Dialog } from "../../shared/ui/dialog";
import type { MessageQuote } from "./message-quotes";
import "./conversation-quotes.css";

function QuotePreview({ quote, close }: { quote: MessageQuote; close(): void }) {
  const t = useUiText();
  const title = quote.comment ? t.conversation.quoteUi.withQuoteComment : t.conversation.quoteUi.excerpt;
  return <Dialog size="md" dismissOnBackdrop className="quote-preview conversation-chrome-theme" title={title} onClose={close}>
    <div className="quote-preview-content"><blockquote>{quote.text}</blockquote>{quote.comment && <p>{quote.comment}</p>}</div>
  </Dialog>;
}

export function MessageQuoteRow({ quote, onRemove }: { quote: MessageQuote; onRemove?: () => void }) {
  const labels = useUiText().conversation.quoteUi;
  const [open, setOpen] = useState(false);
  return <div className="message-quote-row">
    <button className="message-quote-open" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <CornerUpLeft size={ICON.sm} /><span>{quote.text.split("\n", 1)[0]}</span>{quote.comment && <small>{labels.withQuoteComment}</small>}
    </button>
    {onRemove && <IconButton size="sm" icon={X} className="quote-icon" label={labels.removeQuote} onClick={onRemove} />}
    {open && <QuotePreview quote={quote} close={() => setOpen(false)} />}
  </div>;
}

export function SentMessageQuote({ quote }: { quote: MessageQuote }) {
  const [open, setOpen] = useState(false);
  return <div className="sent-message-quote">
    <blockquote className="message-markdown">
      <button className="sent-quote-open" type="button" aria-haspopup="dialog" onClick={event => {
        if (event.detail === 0 || (event.detail === 1 && window.getSelection()?.isCollapsed !== false)) setOpen(true);
      }}>{quote.text}</button>
    </blockquote>
    {quote.comment && <p className="message-markdown">{quote.comment}</p>}
    {open && <QuotePreview quote={quote} close={() => setOpen(false)} />}
  </div>;
}
