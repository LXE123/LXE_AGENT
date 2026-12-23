// Sent-message projection adapted from DeepSeek Harness ui-primitives/user-text (MIT).
import type { ReactNode } from "react";
import { skillReference, skillToken } from "@lxe/protocol/skill-references";
import { ICON } from "../../shared/icon-size";
import { parseQuotedMessage } from "./message-quotes";
import { SentMessageQuote } from "./MessageQuoteRow";
import { Folder } from "lucide-react";
import { FileTypeIcon } from "../../shared/ui/file-type-icon";
import { usePreviewSidebar } from "../file-preview/Sidebar";
import { useSessionSkillsQuery } from "../../api/queries";

export function UserReferenceText({ text, sessionId }: { text: string; sessionId?: string }) {
  if (sessionId && skillReference.test(text)) {
    return <SentSkillReferences text={text} sessionId={sessionId} />;
  }
  return <ReferenceText text={text} />;
}

function SentSkillReferences({ text, sessionId }: { text: string; sessionId: string }) {
  const { data } = useSessionSkillsQuery(sessionId);
  return <ReferenceText text={text} skills={data?.items.map(skill => skill.name)} />;
}

function ReferenceText({ text: source, skills = [] }: { text: string; skills?: string[] }) {
  const { quotes, text } = parseQuotedMessage(source);
  const panel = usePreviewSidebar(); const parts: ReactNode[] = []; let cursor = 0;
  const fileToken = /@"[^"\n]+"|@[^\s]+/u;
  const references = new RegExp("(^|\\s)(" + skillToken.source + "|" + fileToken.source + ")", "gu");
  for (const match of text.matchAll(references)) {
    const start = match.index! + match[1]!.length, raw = match[2]!;
    const token = raw.startsWith('@"') ? raw : raw.replace(/[.,;:!?，。；：！？]+$/u, "");
    const skill = token.startsWith("/"); if (token.length < 2 || skill && !skills.includes(token.slice(1))) continue;
    const path = token.slice(1).replace(/^"|"$/g, ""), folder = !skill && path.endsWith("/");
    parts.push(text.slice(cursor, start));
    const content = <>
      {folder && <Folder size={ICON.sm} />}
      {!skill && !folder && <FileTypeIcon name={path} size={ICON.sm} />}
      <span>{skill ? token : path.split(/[\\/]/).filter(Boolean).at(-1)}{folder ? "/" : ""}</span>
    </>;
    parts.push(folder ? <span key={start} className="message-reference" title={path}>{content}</span> : <button key={start} type="button" className="message-reference message-reference-link" title={path} onClick={event => {
      if (event.detail > 1 || event.detail !== 0 && window.getSelection()?.isCollapsed === false || !panel) return;
      void panel.open(skill ? { session_id: panel.session, kind: "skill", id: path } : { session_id: panel.session, kind: "workspace", path }, skill ? path + "/SKILL.md" : undefined);
    }}>{content}</button>);
    cursor = start + token.length;
  }
  parts.push(text.slice(cursor));
  return <>
    {quotes.length > 0 && <div className="sent-message-quotes">
      {quotes.map((quote, index) => <SentMessageQuote key={index} quote={quote} />)}
    </div>}
    {(text || !quotes.length) && <div className="message-markdown user-reference-text">{parts}</div>}
  </>;
}
