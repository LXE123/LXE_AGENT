import { useId } from "react";
import type { SkillTaskDateRange, SkillTaskField } from "@lxe/desktop-protocol";
import { useUiText, type UiText } from "../../shared/i18n";
import { Button } from "../../shared/ui/button";
import { CheckboxChip, Switch } from "../../shared/ui/choice";
import { DateField } from "../../shared/ui/date-field";
import { Field, Input, Textarea } from "../../shared/ui/field";
import { TaskChoice } from "./skill-task-choice";
import { taskTextInput, dateProblem, resolvedDateBounds, type SkillTaskFormValue, type SkillTaskProblem } from "./skill-task-run";

type Copy = UiText["skillTask"];
const toggled = <T,>(items: readonly T[], item: T) => items.includes(item) ? items.filter(value => value !== item) : [...items, item];

export function problemText(copy: Copy, problem: SkillTaskProblem): string {
  switch (problem.kind) {
    case "min": case "max": case "too_long": case "min_items": case "max_items": case "max_days": return copy.problems[problem.kind](problem.limit);
    case "date_min": case "date_max": return copy.problems[problem.kind](problem.limit);
    case "pattern": return copy.problems.pattern(problem.values);
    default: return copy.problems[problem.kind];
  }
}

/** One form control, chosen by the field's type. */
export function TaskField({ copy, field, today, value, problem, disabled, onChange }: {
  copy: Copy;
  today: string;
  field: Exclude<SkillTaskField, { type: "file" }>;
  value: SkillTaskFormValue;
  problem: SkillTaskProblem | undefined;
  disabled: boolean;
  onChange(value: SkillTaskFormValue): void;
}) {
  const t = useUiText();
  const descriptionId = useId();
  const error = problem ? problemText(copy, problem) : undefined;
  const optional = !field.required && field.type !== "switch";
  switch (field.type) {
    case "date":
    case "date-range": {
      const bounds = resolvedDateBounds(field, today);
      // Wrong values show while editing; missing ones wait for submit, like the other fields.
      const live = dateProblem(field, value, bounds);
      const issue = problem ?? (live && live.kind !== "required" && live.kind !== "partial_range" ? live : undefined);
      const message = issue && problemText(copy, issue);
      const picker = { min: bounds.min ?? "0001-01-01", max: bounds.max ?? "9999-12-31", copy: t.datePicker, disabled, clearable: optional };
      if (field.type === "date") return <Field label={field.label} optional={optional} error={message} hint={field.help}>
        <DateField {...picker} name={field.id} label={field.label} value={value as string} onChange={onChange}/>
      </Field>;
      const range = value as SkillTaskDateRange;
      const describedBy = [field.help && `${descriptionId}-help`, message && `${descriptionId}-error`].filter(Boolean).join(" ") || undefined;
      return <fieldset aria-describedby={describedBy} aria-invalid={issue ? true : undefined}>
        <legend>{field.label}{optional && <span className="skill-task-count">{t.common.optional}</span>}</legend>
        <div className="skill-task-range">
          {(["start", "end"] as const).map(end => {
            const label = end === "start" ? copy.rangeStart : copy.rangeEnd;
            return <Field key={end} label={label}>
              <DateField {...picker} name={`${field.id}.${end}`} label={`${field.label} ${label}`} value={range[end]}
                describedBy={describedBy} invalid={Boolean(issue)}
                min={end === "end" && range.start > picker.min ? range.start : picker.min}
                onChange={date => onChange({ ...range, [end]: date })}/>
            </Field>;
          })}
        </div>
        {field.help && <p className="skill-task-hint" id={`${descriptionId}-help`}>{field.help}</p>}
        {message && <p className="skill-task-error" role="alert" id={`${descriptionId}-error`}>{message}</p>}
      </fieldset>;
    }
    case "text": {
      const raw = value as string;
      const props = { value: raw, placeholder: field.placeholder, disabled };
      if (!field.multiple && !field.multiline) return <Field label={field.label} optional={optional} error={error} hint={field.help}>
        <Input {...props} maxLength={field.max_length} onChange={event => onChange(event.target.value)}/>
      </Field>;
      const { values, duplicates, invalid, problem: live } = taskTextInput(field, raw);
      // Counts update while typing. A partial token or an unfinished list can still become valid.
      const overLimit = live?.kind === "max_items" || live?.kind === "too_long";
      const message = error ?? (overLimit ? problemText(copy, live) : undefined);
      const hint = field.multiple ? [field.split ? copy.tokenHint : copy.oneLine, field.help].filter(Boolean).join(" ") : field.help;
      return <Field label={field.label} optional={optional} error={message} hint={hint}>
        <Textarea {...props} rows={4} data-grow onChange={event => onChange(event.target.value)}/>
        <div className="skill-task-text-meta">
          <span className="skill-task-count" aria-live="polite">{field.multiple
            ? copy.items(values.length - invalid.length, duplicates, invalid.length)
            : copy.characters([...raw.trim()].length, field.max_length)}</span>
          {duplicates > 0 && <Button variant="ghost" size="sm" className="skill-task-link workbench-action"
            disabled={disabled} onClick={() => onChange(values.join("\n"))}>{copy.tidy}</Button>}
        </div>
      </Field>;
    }
    case "number":
      return <Field label={field.label} optional={optional} error={error} hint={field.help}>
        <Input type="number" inputMode={field.integer ? "numeric" : "decimal"} value={value as string} min={field.min} max={field.max}
          step={field.integer ? 1 : "any"} disabled={disabled} onChange={event => onChange(event.target.value)} />
      </Field>;
    case "choice":
      return <TaskChoice field={field} value={value as string} disabled={disabled} error={error} onChange={onChange}/>;
    case "multi-choice": {
      const picked = value as string[];
      const all = picked.length === field.options.length;
      return <fieldset className="skill-task-choices" aria-invalid={error ? true : undefined}>
        <legend>
          {field.label}<span className="skill-task-count">{copy.selected(picked.length, field.options.length)}</span>
          <Button variant="ghost" size="sm" className="skill-task-link workbench-action" disabled={disabled}
            onClick={() => onChange(all ? [] : field.options.map(option => option.value))}>{all ? copy.clear : copy.selectAll}</Button>
        </legend>
        <div className="skill-task-chips">
          {field.options.map(option => <CheckboxChip key={option.value} checked={picked.includes(option.value)} disabled={disabled}
            detail={option.label !== option.value ? option.label : undefined} onChange={() => onChange(toggled(picked, option.value))}>
            {option.value}
          </CheckboxChip>)}
        </div>
        {field.help ? <p className="skill-task-hint">{field.help}</p> : null}
        {error ? <p className="skill-task-error" role="alert">{error}</p> : null}
      </fieldset>;
    }
    case "switch":
      return <div className="skill-task-access">
        <Switch className="skill-task-switch" checked={value === true} disabled={disabled} onChange={event => onChange(event.target.checked)}>{field.label}</Switch>
        {field.help ? <p className="skill-task-hint">{field.help}</p> : null}
      </div>;
  }
}
