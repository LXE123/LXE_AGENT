import { useEffect, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { Check, Copy as CopyIcon, Download, File, Folder, Share2 } from "lucide-react";
import { TEAM_SKILLS_URL, type TeamCatalogItem, type TeamSkillDetail, type TeamSkillFile } from "@lxe/desktop-protocol/team-skills";
import { copyTextToClipboard } from "../../shared/content";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { markdownWithoutFrontMatter } from "../../shared/markdown";
import { markdownComponents, markdownRemarkPlugins } from "../../shared/ui/markdown";
import { Button, IconButton } from "../../shared/ui/button";
import { Dialog } from "../../shared/ui/dialog";
import { LoadingState } from "../../shared/ui/feedback";
import { Notice } from "../../shared/ui/notice";
import { Tabs } from "../../shared/ui/tabs";

type Copy = ReturnType<typeof useUiText>["teamSkills"]["catalog"];

export function catalogMessage(error: unknown, copy: Copy, local = false) {
  const reason = error instanceof Error ? error.message : String(error);
  if (reason.includes("Team catalog ZIP extension required")) return copy.zipExtension;
  if (reason.includes("Team catalog archive failed")) return copy.downloadFailed;
  const status = reason.match(/Team catalog HTTP (\d+)/)?.[1];
  switch (status) {
    case "401": return copy.expired;
    case "403": return copy.forbidden;
    case "404": case "409": return copy.stale;
    case "429": return copy.busy;
    case "502": case "504": return copy.upstream;
    case "503": return copy.unavailable;
    default: return local && !reason.includes("Team catalog") ? copy.failed + " · " + reason : copy.error;
  }
}

export function useTeamDetail(epoch: number, item: TeamCatalogItem | undefined) {
  const copy = useUiText().teamSkills.catalog;
  const [state, set] = useState<{ key: string; data?: TeamSkillDetail; error?: string }>();
  const id = item?.id, version = item?.version;
  const key = [epoch, id, version].join("/");
  useEffect(() => {
    if (!id || !version) { set(undefined); return; }
    let live = true;
    void window.lxe!.desktop.teamCatalogDetail(epoch, id, version).then(data => {
      if (live) set({ key, data });
    }).catch(error => { if (live) set({ key, error: catalogMessage(error, copy) }); });
    return () => { live = false; };
  }, [epoch, id, version, key, copy]);
  return state?.key === key ? state : { key };
}

function CopyButton({ value, label, share }: { value: string; label: string; share?: boolean }) {
  const text = useUiText();
  const [state, set] = useState<"ok" | "error">();
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => set(undefined), 2200);
    return () => clearTimeout(timer);
  }, [state]);
  return <Button size="sm" icon={state === "ok" ? Check : share ? Share2 : CopyIcon}
    onClick={() => void copyTextToClipboard(value).then(() => set("ok"), () => set("error"))}>
    {state === "ok" ? text.common.copied : state === "error" ? text.teamSkills.catalog.copyFailed : label}
  </Button>;
}

function Source({ path, content }: { path: string; content: string }) {
  const copy = useUiText().teamSkills.catalog;
  const markdown = /\.md$/i.test(path);
  const [raw, toggle] = useState(false);
  const body = /(^|\/)SKILL\.md$/i.test(path) ? markdownWithoutFrontMatter(content) : content;
  return <>
    <div className="team-file-tools">
      <span className="mono">{path}</span>
      {markdown && <Button variant="ghost" size="sm" onClick={() => toggle(!raw)}>{raw ? copy.preview : copy.source}</Button>}
      <CopyButton value={content} label={copy.copy} />
    </div>
    {!markdown || raw ? <pre className="team-code">{content}</pre> :
      <div className="message-markdown team-readme"><ReactMarkdown
        skipHtml remarkPlugins={markdownRemarkPlugins}
        components={{ ...markdownComponents, img: ({ alt }) => <span>{alt}</span> }}>
        {body || content}
      </ReactMarkdown></div>}
  </>;
}

function FilePreview({ path, epoch, detail }: { path: string; epoch: number; detail: TeamSkillDetail }) {
  const copy = useUiText().teamSkills.catalog;
  const [file, setFile] = useState<TeamSkillFile>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const readme = /(^|\/)SKILL\.md$/.test(path);
  useEffect(() => {
    if (readme) return;
    let active = true;
    setError("");
    void window.lxe!.desktop.teamCatalogFile(epoch, detail.id, detail.version, path).then(data => {
      if (active) setFile(data);
    }).catch(cause => { if (active) setError(catalogMessage(cause, copy)); });
    return () => { active = false; };
  }, [epoch, detail, path, readme, attempt, copy]);
  if (readme) return <Source path={path} content={detail.readme} />;
  if (error) return <Notice tone="danger" action={<Button onClick={() => retry(attempt + 1)}>{copy.retry}</Button>}>{error}</Notice>;
  if (!file) return <LoadingState />;
  if (file.kind === "text") return <Source path={path} content={file.content} />;
  if (file.kind === "image") return <img className="team-file-image" alt={path} src={"data:" + file.mediaType + ";base64," + file.dataBase64} />;
  return <p>{file.kind === "binary" ? copy.binary : copy.tooLarge}</p>;
}

function Tree({ files, select, selected, prefix = "" }: {
  files: string[]; select(path: string): void; selected: string; prefix?: string;
}) {
  const children = files.filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length));
  const folders = [...new Set(children.filter(name => name.includes("/")).map(name => name.split("/")[0]!))];
  return <ul className="team-tree">
    {folders.map(folder => <li key={folder}>
      <details open><summary><Folder size={ICON.sm} /> {folder}</summary>
        <Tree files={files} select={select} selected={selected} prefix={prefix + folder + "/"} />
      </details>
    </li>)}
    {children.filter(name => !name.includes("/")).map(name =>
      <li key={name}><Button variant="ghost" size="sm" icon={File} aria-pressed={prefix + name === selected}
        onClick={() => select(prefix + name)}><span className="team-file-name">{name}</span></Button></li>)}
  </ul>;
}

function FileBrowser({ epoch, detail }: { epoch: number; detail: TeamSkillDetail }) {
  const [path, select] = useState(() => detail.files.find(p => /(^|\/)SKILL\.md$/.test(p)) ?? detail.files[0]);
  if (!path) return null;
  return <div className="team-files">
    <Tree files={detail.files} select={select} selected={path} />
    <div key={path}><FilePreview path={path} epoch={epoch} detail={detail} /></div>
  </div>;
}

export function ReleaseNotes({ detail, installed, download, busy }: {
  detail: TeamSkillDetail; installed?: string; download?(version: string): void; busy?: boolean;
}) {
  const copy = useUiText().teamSkills.catalog;
  const entries = detail.history.filter(row => download || (row.releaseNotes && installed &&
    installed.localeCompare(row.version, "en", { numeric: true }) < 0 &&
    detail.version.localeCompare(row.version, "en", { numeric: true }) >= 0)).reverse();
  return <div className="team-history">{entries.map(row => <article key={row.version}>
    <div>
      <strong>v{row.version}</strong>
      {installed === row.version && <span className="team-installed">{copy.installed}</span>}
      <time>{new Date(row.publishedAt).toLocaleDateString()}</time>
      {download && <IconButton icon={Download} label={copy.downloadVersion(row.version)} disabled={busy}
        onClick={() => download(row.version)} />}
    </div>
    {row.releaseNotes && <p>{row.releaseNotes}</p>}
  </article>)}</div>;
}

export function TeamDetails({ epoch, item, info, installed, busy, footer, notice, onClose, onTag, onDownload, onRetry }: {
  epoch: number; item: TeamCatalogItem; info: ReturnType<typeof useTeamDetail>; installed?: string; busy: boolean;
  footer: ReactNode; notice: ReactNode; onClose(): void; onTag(tag: string): void; onDownload(version: string): void; onRetry(): void;
}) {
  const copy = useUiText().teamSkills.catalog;
  const [tab, setTab] = useState<"readme" | "files" | "history" | "info">("readme");
  const title = item.displayName || item.name;
  const summary = Array.from(item.description.trim().replace(/\s+/gu, " "));
  const share = [title + " v" + item.version, summary.slice(0, 120).join("") + (summary.length > 120 ? "…" : ""),
    copy.view + "\n" + TEAM_SKILLS_URL + "/contributions/" + item.id].join("\n\n");
  const data = info.data;
  return <Dialog title={title + " · v" + item.version} size="lg"
    description={item.displayName ? item.name : undefined} busy={busy} onClose={onClose}
    headerActions={<CopyButton label={copy.share} value={share} share />}
    footerStart={<Button icon={Download} disabled={busy || !data} onClick={() => onDownload(item.version)}>{copy.zip}</Button>}
    footer={footer}>
    <div className="team-modal">
    {notice}
    {info.error ? <Notice tone="danger" action={<Button onClick={onRetry}>{copy.retry}</Button>}>{info.error}</Notice>
      : !data ? <LoadingState /> :
      <Tabs<typeof tab> label={copy.detail} value={tab} onValueChange={setTab} items={[
        { id: "readme", label: copy.readme }, { id: "files", label: copy.files }, { id: "history", label: copy.history }, { id: "info", label: copy.info },
      ]}>
        {tab === "readme" ? <Source path="SKILL.md" content={data.readme} /> :
          tab === "files" ? <FileBrowser epoch={epoch} detail={data} /> :
          tab === "history" ? <ReleaseNotes detail={data} installed={installed} download={onDownload} busy={busy} /> :
          <div className="team-detail">
            <p>{item.description}</p>
            <div className="team-tags">{item.tags.map(tag => <Button key={tag} size="sm" disabled={busy} onClick={() => onTag(tag)}>{tag}</Button>)}</div>
            <dl>
              <dt>{copy.version}</dt><dd>v{item.version}</dd>
              {installed && <><dt>{copy.local}</dt><dd>v{installed}</dd></>}
              <dt>{copy.date}</dt><dd>{new Date(item.updatedAt).toLocaleDateString()}</dd>
              <dt>{copy.size}</dt><dd>{(item.size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB</dd>
              {item.departments.length > 0 && <><dt>{copy.applicable}</dt><dd>{item.departments.map(d => d.name).join(" · ")}</dd></>}
            </dl>
          </div>}
      </Tabs>}
    </div>
  </Dialog>;
}
