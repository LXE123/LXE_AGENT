import { useEffect, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { Check, ChevronDown, Copy as CopyIcon, Download, File, Folder, Share2 } from "lucide-react";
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
import { departmentName, SkillMark } from "./catalog-controls";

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
      {download && row.version === detail.version && <small>{copy.current}</small>}
      {installed === row.version && <span className="team-installed">{copy.installed}</span>}
      {download && <IconButton className="team-version-download" icon={Download} label={copy.downloadVersion(row.version)} disabled={busy}
        onClick={() => download(row.version)} />}
    </div>
    <div className="team-release-info">
      <time>{new Date(row.publishedAt).toLocaleDateString(document.documentElement.lang || undefined)}</time>
      {download && <span>{copy.downloadCount(row.downloads)}</span>}
    </div>
    {row.releaseNotes && <p>{row.releaseNotes}</p>}
  </article>)}</div>;
}

export function TeamDetails({ epoch, item, info, installed, visible, busy, actions, notice, onUninstall, onClose, onTag, onDepartment, onDownload, onRetry }: {
  epoch: number; item: TeamCatalogItem; info: ReturnType<typeof useTeamDetail>; installed?: string; visible: boolean; busy: boolean;
  actions: ReactNode; notice: ReactNode; onUninstall(): void; onClose(): void; onTag(tag: string): void; onDepartment(id: string): void;
  onDownload(version: string): void; onRetry(): void;
}) {
  const copy = useUiText().teamSkills.catalog;
  const [path, select] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const title = item.displayName || item.name;
  const summary = Array.from(item.description.trim().replace(/\s+/gu, " "));
  const share = [title + " v" + item.version, summary.slice(0, 120).join("") + (summary.length > 120 ? "…" : ""),
    copy.view + "\n" + TEAM_SKILLS_URL + "/contributions/" + item.id].join("\n\n");
  const data = info.data;
  const departments = item.departments.length ? item.departments.map(d =>
    <Button key={d.openId} className="team-dept-badge" size="sm" onClick={() => onDepartment(d.openId)}>
      <span>{departmentName(d.name)}</span>
    </Button>) : copy.unspecified;
  return <div className="team-scroll" onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented && !path && !busy) onClose();
  }}>
    <div className="team-directory">
      {notice}
      <article className="team-detail">
        <header>
          <div className="team-detail-heading">
            <SkillMark item={item} /><h1>{title}</h1><span>v{item.version}</span>
          </div>
          {item.displayName && <div className="team-identifier">{item.name}</div>}
          <p>{item.description}</p>
          <SourceNotes item={item} />
          <div className="team-actions team-detail-actions">
            {actions}
            <Button className="team-download" icon={Download} disabled={busy || !data} onClick={() => onDownload(item.version)}>{copy.zip}</Button>
            <CopyButton label={copy.share} value={share} share />
          </div>
        </header>
        <section className="team-properties">
          <h2>{copy.properties}</h2>
          <dl>
            <dt>{copy.labels}</dt><dd className="team-badges">{item.tags.length ? item.tags.map(tag =>
              <Button key={tag} className="team-dept-badge" size="sm" onClick={() => onTag(tag)}><span>{tag}</span></Button>) : copy.notTagged}</dd>
            <dt>{copy.applicable}</dt><dd className="team-badges">
              {item.departments.length > 3 ? <details className="team-department-details">
                <summary>{departmentName(item.departments[0]!.name)} · {item.departments.length}</summary>
                <div className="team-badges">{departments}</div>
              </details> : departments}
            </dd>
            <dt>{copy.date}</dt><dd>{new Date(item.updatedAt).toLocaleString(document.documentElement.lang || undefined, {
              dateStyle: "medium", timeStyle: "short",
            })}</dd>
            <dt>{copy.downloadLabel}</dt><dd>{copy.downloadUsers(item.downloadUsers)}</dd>
            {installed && <><dt>{copy.local}</dt><dd className="team-actions">
              v{installed}<Button size="sm" variant="danger-soft" disabled={busy || !data} onClick={onUninstall}>{copy.remove}</Button>
            </dd></>}
          </dl>
        </section>
        {info.error ? <Notice tone="danger" action={<Button onClick={onRetry}>{copy.retry}</Button>}>{info.error}</Notice>
          : !data ? <LoadingState /> : <>
            <section className="team-description">
              <h2>{copy.description}</h2>
              <Source path="SKILL.md" content={data.readme} />
            </section>
            {(data.files.length > 0 || data.history.length > 0) && <aside className="team-package" data-expanded={expanded}>
              <div className="team-package-toggle">
                <Button aria-expanded={expanded} trailingIcon={ChevronDown} onClick={() => setExpanded(!expanded)}>
                  {copy.packageAndHistory}
                </Button>
              </div>
              {data.files.length > 0 && <>
                <h2>{copy.packageFiles}</h2>
                <p className="team-package-summary">{copy.packageInfo(data.files.length,
                  (item.size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " KB")}</p>
                <Tree files={data.files} select={select} selected={path ?? ""} />
              </>}
              {data.history.length > 0 && <>
                <h2>{copy.releases}</h2>
                <ReleaseNotes detail={data} installed={installed} download={onDownload} busy={busy} />
              </>}
            </aside>}
          </>}
      </article>
      {visible && path && data && <Dialog size="lg" title={copy.packageFiles} onClose={() => select(undefined)}>
        <div className="team-files">
          <Tree files={data.files} select={select} selected={path} />
          <div key={path}><FilePreview path={path} epoch={epoch} detail={data} /></div>
        </div>
      </Dialog>}
    </div>
  </div>;
}

function SourceNotes({ item }: { item: TeamCatalogItem }) {
  const copy = useUiText().teamSkills.catalog;
  const notes = [...new Set(item.zones?.flatMap(z => z.path.map(n => n.note).filter(Boolean)))];
  return <>
    {item.zones?.map(source => <div className="team-source" key={source.path[0]!.id}>
      <strong>{source.path.map(n => n.name).join(" / ")}</strong>
      {source.sourceVersion && <small> {copy.original} v{source.sourceVersion}</small>}
      {source.usage && <div>{copy.usage} · {source.usage}</div>}
    </div>)}
    <div className="team-source">
      <strong>{copy.prerequisites}</strong>
      {notes.length ? notes.map(note => <div key={note}>{note}</div>) : <div>{copy.checkGuide}</div>}
    </div>
  </>;
}
