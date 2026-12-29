import { SkillTypeCatalogContext } from "../skill-type-catalog";
import { Card } from "./surface";
import { LoadingState } from "./feedback";
import { Select } from "./field";
import { Button, IconButton } from "./button";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import ReactMarkdown from "react-markdown";
import type { SkillPayload } from "../../api/payloads";
import { isInvocableSkillName } from "@lxe/protocol/skill-references";
import { copyTextToClipboard } from "../content";
import { skillTypeDisplay } from "../format";
import { useUiText } from "../i18n";
import { markdownWithoutFrontMatter, remarkOmitLeadingSkillTitle } from "../markdown";
import { markdownComponents, markdownRehypePlugins, markdownRemarkPlugins } from "./markdown";
import { Menu, MenuItem, useMenu } from "./menu";
import { Dialog } from "./dialog";

const skillPreviewRemarkPlugins = [...markdownRemarkPlugins, remarkOmitLeadingSkillTitle];

type SkillAction = { label: string; disabled?: boolean; action: () => void };

function SkillMoreMenu({ items }: { items: SkillAction[] }) {
  const t = useUiText();
  const { triggerProps, menuProps } = useMenu({ placement: "bottom-end" });
  return <div className="skill-detail-header-actions">
    <IconButton {...triggerProps} variant="secondary" icon={MoreHorizontal} className="icon-button" label={t.skillModal.more} />
    {menuProps.open && <Menu {...menuProps} label={t.skillModal.more}>
      {items.map(item => <MenuItem key={item.label} disabled={item.disabled} onSelect={item.action}>{item.label}</MenuItem>)}
    </Menu>}
  </div>;
}

/** Shared presentation only; each source retains its existing query and mutation boundaries. */
export function SkillDetailDialog({ skill, title, close, files, selectedFile, onSelectFile, onUse, useDisabled, managementAction,
  content, binary = false, truncated = false, loading = false, error, notice, themeClassName = "" }: {
  skill: SkillPayload;
  title: string;
  close: () => void;
  files: string[];
  selectedFile: string;
  onSelectFile: (path: string) => void;
  content?: string;
  binary?: boolean;
  truncated?: boolean;
  loading?: boolean;
  error?: string;
  notice?: ReactNode;
  onUse: (skill: SkillPayload) => void;
  useDisabled?: boolean;
  managementAction?: ReactNode;
  themeClassName?: string;
}) {
  const t = useUiText();
  const typeDisplay = skillTypeDisplay(t, useContext(SkillTypeCatalogContext));
  const [source, setSource] = useState(false);
  const [info, setInfo] = useState(false);
  const [copyResult, setCopyResult] = useState<{ error?: string; copied?: boolean }>({});
  const copyAttempt = useRef(0);
  useEffect(() => {
    setCopyResult({});
    return () => { copyAttempt.current++; };
  }, [selectedFile, content]);
  async function copy() {
    if (content === undefined) return;
    const attempt = ++copyAttempt.current;
    try {
      await copyTextToClipboard(content);
      if (attempt === copyAttempt.current) setCopyResult({ copied: true });
    } catch (cause) {
      if (attempt === copyAttempt.current) setCopyResult({ error: cause instanceof Error ? cause.message : String(cause) });
    }
  }
  const readable = content !== undefined && !binary && !loading && !error;
  const invocable = isInvocableSkillName(skill.name);
  const sourceLabel = skill.source === "user" ? t.userSkills.userDirectory
    : skill.source === "shared" ? t.userSkills.shared : t.userSkills.official;
  return <Dialog size="lg" dismissOnBackdrop className={`modal skill-detail-modal ${themeClassName}`} title={title}
    description={skill.description && <div className="skill-detail-description">{skill.description}</div>} onClose={close}
    headerActions={<SkillMoreMenu items={[
      { label: source ? t.skillModal.preview : t.skillModal.source, disabled: !readable, action: () => setSource(!source) },
      { label: t.skillModal.copySource, disabled: !readable, action: () => { void copy(); } },
      { label: info ? t.skillModal.hideInfo : t.skillModal.info, action: () => setInfo(!info) },
    ]} />}
    footer={<>
      {managementAction}
      <Button variant="primary" size="lg" className="skill-use" disabled={!invocable || useDisabled}
        onClick={() => { close(); onUse(skill); }}>{t.userSkills.use}</Button>
    </>}>
    <div className="modal-content">
      {notice}
      {!invocable ? <p role="status">{t.userSkills.renameHint}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {copyResult.error ? <p role="alert">{copyResult.error}</p> : null}
      {copyResult.copied ? <p role="status">{t.common.copied}</p> : null}
      {info ? <Card><section className="skill-detail-info" aria-label={t.skillModal.info}>
        <h3>{t.skillModal.info}</h3>
        <dl>
          <dt>{t.skillModal.technicalName}</dt><dd className="mono">{skill.name}</dd>
          <dt>{t.skillModal.category}</dt><dd>{typeDisplay.label(skill.type)}</dd>
          <dt>{t.skillModal.origin}</dt><dd>{sourceLabel}</dd>
          <dt>{t.skillModal.location}</dt><dd className="mono">{skill.location}</dd>
        </dl>
      </section></Card> : null}
      {files.length > 1 ? <Select className="skill-file-select" aria-label={t.userSkills.files}
        value={selectedFile} onChange={event => onSelectFile(event.target.value)}>
        {files.map(path => <option key={path} value={path}>{path}</option>)}
      </Select> : null}
      {loading ? <LoadingState>{t.skillModal.loadingContent}</LoadingState> : binary ? <p>{t.userSkills.binary}</p>
        : content !== undefined ? <div className="skill-detail-body">
          {source || !/\.md$/iu.test(selectedFile) ? <pre className="skill-content-pre">{content}</pre>
            : <div className="message-markdown skill-markdown"><ReactMarkdown components={markdownComponents}
              remarkPlugins={selectedFile === "SKILL.md" ? skillPreviewRemarkPlugins : markdownRemarkPlugins} rehypePlugins={markdownRehypePlugins}>
              {selectedFile === "SKILL.md" ? markdownWithoutFrontMatter(content) : content}
            </ReactMarkdown></div>}
        </div> : null}
      {truncated ? <p role="status">{t.userSkills.truncated}</p> : null}
    </div>
  </Dialog>;
}
