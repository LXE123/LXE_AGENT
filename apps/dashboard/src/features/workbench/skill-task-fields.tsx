import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { SkillTask, SkillTaskField } from "@lxe/desktop-protocol/skill-tasks";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { runScope, taskParams, type SkillTaskForm, type SkillTaskProblem } from "./skill-task-run";

/** Only group fields the author marked. Keep all controls mounted and submit in declaration order. */
export function TaskFields({ task, form, today, files, problems, children }: {
  task: SkillTask;
  form: SkillTaskForm;
  today: string;
  files?: Parameters<typeof taskParams>[2];
  problems: Record<string, SkillTaskProblem>;
  children(field: SkillTaskField): ReactNode;
}) {
  const copy = useUiText().skillTask;
  const details = useRef<HTMLDetailsElement>(null);
  const extra = task.fields.filter(field => field.advanced);
  const grouped = extra.length > 0 && extra.length < task.fields.length;
  const advanced = { ...task, fields: extra };
  const checked = grouped ? taskParams(advanced, form, files, today) : null;
  const invalid = checked && Object.keys(checked.problems).length > 0;
  // Also reveal a repeated submit after the user manually closed an invalid group.
  useLayoutEffect(() => {
    if (details.current && invalid) details.current.open = true;
  }, [invalid, problems]);
  if (!checked) return task.fields.map(children);
  const scope = runScope(advanced, checked.params, copy);
  const summary = scope.map(item => item.label + " " + item.value).join(" · ");
  return <>
    {task.fields.filter(field => !field.advanced).map(children)}
    <details className="skill-task-advanced" ref={details}>
      <summary>
        <ChevronRight size={ICON.sm} aria-hidden/>{copy.advanced}
        <span className="skill-task-count">{invalid ? copy.fixFields : summary || copy.advancedEmpty}</span>
      </summary>
      <div>{extra.map(children)}</div>
    </details>
  </>;
}
