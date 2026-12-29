import { Card } from "../../shared/ui/surface";
import { Tooltip } from "../../shared/ui/tooltip";
import { EmptyState } from "../../shared/ui/feedback";
import { useState } from "react";
import { queryError, useSkillContentQuery, useSkillReferenceQuery } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import type { SkillPayload } from "../../api/payloads";
import type { DetailTarget } from "../../shared/ui/detail-target";
import { Badge } from "../../shared/ui/badge";
import { Dialog } from "../../shared/ui/dialog";
import { SkillDetailDialog } from "../../shared/ui/skill-detail-dialog";

function SkillDetail({ enabled, skill, close, onUse, themeClassName }: {
  enabled: boolean; skill: SkillPayload; close: () => void; onUse: (skill: SkillPayload) => void; themeClassName?: string;
}) {
  const t = useUiText();
  const [file, setFile] = useState("SKILL.md");
  const contentQuery = useSkillContentQuery(skill.name, enabled);
  const referenceQuery = useSkillReferenceQuery(skill.name, file, enabled && file !== "SKILL.md");
  const selected = file === "SKILL.md" ? contentQuery : referenceQuery;
  const active = contentQuery.data ?? skill;
  return <SkillDetailDialog themeClassName={themeClassName} skill={active} title={t.skillDisplayName(active.name, active.name_zh)} close={close}
    onUse={onUse} useDisabled={!enabled || !contentQuery.isSuccess}
    files={["SKILL.md", ...active.references.map(reference => reference.path)]} selectedFile={file} onSelectFile={setFile}
    content={selected.data?.content} loading={selected.isPending} error={queryError(selected.error)} />;
}

function ToolParameters({ parameters }: { parameters: Record<string, unknown> }) {
  const t = useUiText();
  const properties =
    parameters.properties && typeof parameters.properties === "object" && !Array.isArray(parameters.properties)
      ? (parameters.properties as Record<string, unknown>)
      : {};
  const required = new Set(
    Array.isArray(parameters.required)
      ? parameters.required.filter((name): name is string => typeof name === "string")
      : []
  );
  const entries = Object.entries(properties);
  if (!entries.length) {
    return <EmptyState layout="inline">{t.detailModal.noParameters}</EmptyState>;
  }
  return (
    <div className="param-list">
      {entries.map(([name, schema]) => {
        const descriptor = schema && typeof schema === "object" ? (schema as Record<string, unknown>) : {};
        const type = Array.isArray(descriptor.type) ? descriptor.type.join(" | ") : descriptor.type;
        const description = typeof descriptor.description === "string" ? descriptor.description : "";
        const isRequired = required.has(name);
        return (
          <Card padding="sm" key={name}>
            <div className="param-heading">
              <span className="mono">{name}</span>
              <Badge tone={isRequired ? "accent" : "neutral"}>
                {isRequired ? t.detailModal.paramRequired : t.detailModal.paramOptional}
              </Badge>
              {type ? <span className="param-type mono">{String(type)}</span> : null}
            </div>
            {description ? <p className="param-description">{description}</p> : null}
          </Card>
        );
      })}
    </div>
  );
}

export function DetailModal({ enabled, target, onClose, onUseSkill, themeClassName }: {
  enabled: boolean; target: DetailTarget; onClose: () => void;
  onUseSkill: (skill: SkillPayload) => void;
  themeClassName?: string;
}) {
  if (!target) return null;
  return target.type === "skill"
    ? <SkillDetail key={target.item.location} enabled={enabled} skill={target.item} close={onClose} onUse={onUseSkill} themeClassName={themeClassName} />
    : <ToolDetail target={target} onClose={onClose} themeClassName={themeClassName} />;
}

function ToolDetail({ target, onClose, themeClassName = "" }: {
  target: Extract<NonNullable<DetailTarget>, { type: "tool" }>; onClose: () => void;
  themeClassName?: string;
}) {
  const t = useUiText();
  return <Dialog size="lg" dismissOnBackdrop className={`modal ${themeClassName}`} onClose={onClose}
    title={target.title} eyebrow={t.detailModal.tool}
    description={target.item.description && <div className="modal-subtitle">
      {target.item.description.length > 48 && !themeClassName.split(/\s+/).includes("capabilities-theme")
        ? <Tooltip content={target.item.description}><p tabIndex={0}>{target.item.description}</p></Tooltip>
        : <p>{target.item.description}</p>}
    </div>}>
    <div className="modal-content"><div className="schema-block">
      <div className="schema-title">{t.detailModal.inputSchema}</div>
      <ToolParameters parameters={target.item.parameters} />
    </div></div>
  </Dialog>;
}
