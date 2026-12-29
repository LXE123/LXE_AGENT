import { Notice } from "../../shared/ui/notice";
import { LoadingState } from "../../shared/ui/feedback";
import { Button } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/dialog";
import { useEffect, useState } from "react";
import type { CliCommandPayload, SkillPayload, UserSkillPayload } from "@lxe/desktop-protocol";
import { queryError, useUserSkillsQuery, useUserSkillContentQuery, useUserSkillMutation } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { SkillDetailDialog } from "../../shared/ui/skill-detail-dialog";
import type { DetailTarget } from "../../shared/ui/detail-target";
import { SkillsView } from "./view";

export type SkillConversationAction = "create" | "use";

function UserSkillPreview({ skill, close, onUse }: {
  skill: UserSkillPayload;
  close: () => void;
  onUse: (skill: SkillPayload) => void;
}) {
  const t = useUiText();
  const [path, setPath] = useState("SKILL.md");
  const manifestQuery = useUserSkillContentQuery(skill.id, "SKILL.md");
  const query = useUserSkillContentQuery(skill.id, path);
  const data = query.data;
  // Keep the version shown when confirmation opened, even if the catalog refreshes.
  const [deleting, setDeleting] = useState<UserSkillPayload | null>(null);
  const mutation = useUserSkillMutation(close);
  return <>
    <SkillDetailDialog themeClassName="capabilities-theme" skill={skill} title={skill.name} close={close}
      files={(data?.files ?? manifestQuery.data?.files)?.map(file => file.path) ?? ["SKILL.md"]} selectedFile={path} onSelectFile={setPath}
      content={data?.content} binary={data?.binary} truncated={data?.truncated}
      loading={query.isPending} error={queryError(query.error)}
      notice={<>
        {!skill.available ? <p role="status">{!skill.enabled ? t.userSkills.disabled : t.userSkills.unavailable}</p> : null}
        {skill.unavailable_reason && skill.unavailable_reason !== "disabled" ? <p className="user-skill-error">{
          skill.unavailable_reason === "permission" ? t.userSkills.permission : skill.unavailable_reason
        }</p> : null}
        {mutation.isError ? <Notice tone="danger">{queryError(mutation.error)}</Notice> : null}
      </>}
      onUse={onUse} useDisabled={!skill.available || mutation.isPending}
      managementAction={<Button variant="danger-soft" size="lg" className="skill-delete-button" disabled={mutation.isPending}
        onClick={() => setDeleting(skill)}>{t.userSkills.delete}</Button>} />
    {deleting && <ConfirmDialog className="skill-delete-confirm capabilities-theme" tone="danger"
      title={t.userSkills.deleteTitle(deleting.name)} description={t.userSkills.deleteWarning}
      cancelLabel={t.userSkills.cancel} confirmLabel={t.userSkills.deleteConfirm} pending={mutation.isPending}
      onCancel={() => setDeleting(null)}
      onConfirm={() => mutation.mutate(deleting, { onError: () => setDeleting(null) })} />}
  </>;
}

export function SkillsCatalogView({ skills, commands, onOpen, onConversation }: {
  skills: SkillPayload[];
  commands: CliCommandPayload[];
  onOpen: (target: DetailTarget) => void;
  onConversation: (action: SkillConversationAction, skill?: SkillPayload) => void;
}) {
  const t = useUiText();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const query = useUserSkillsQuery();
  const selected = query.data?.items.find(skill => skill.id === selectedId);
  useEffect(() => {
    if (query.data && !selected) setSelectedId(null);
  }, [query.data, selected]);
  return <>
    {query.isError ? <Notice tone="danger">{queryError(query.error)}</Notice> : null}
    {query.isPending ? <LoadingState>{t.skillModal.loadingContent}</LoadingState> : null}
    <SkillsView skills={skills} commands={commands} userSkills={query.data?.items ?? []} onOpen={onOpen}
      onOpenUser={skill => setSelectedId(skill.id)} />
    {selected ? <UserSkillPreview key={selected.id} skill={selected} close={() => setSelectedId(null)}
      onUse={skill => onConversation("use", skill)} /> : null}
  </>;
}
