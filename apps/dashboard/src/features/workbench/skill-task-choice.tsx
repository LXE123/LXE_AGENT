import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import type { SkillTaskChoiceField, SkillTaskOption } from "@lxe/desktop-protocol/skill-tasks";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { SegmentedControl } from "../../shared/ui/choice";
import { Field, Input, Select } from "../../shared/ui/field";
import { Picker } from "../../shared/ui/picker";

export function TaskChoice({ field, value, disabled, error, onChange }: {
  field: SkillTaskChoiceField; value: string; disabled: boolean; error?: string; onChange(value: string): void;
}) {
  const { common, skillTask: copy } = useUiText();
  const id = useId();
  const options = field.default === undefined ? [{ value: "", label: copy.choose }, ...field.options] : field.options;
  // Preserve the empty choice when the author hasn't specified a default.
  const segments = !field.required && field.default === undefined
    ? [{ value: "", label: copy.unset }, ...field.options] : field.options;
  if (field.options.length >= 2 && segments.length <= 3 && segments.every(option => [...option.label].length <= 6)) {
    const describedBy = [field.help && id + "-hint", error && id + "-error"].filter(Boolean).join(" ") || undefined;
    return <fieldset aria-describedby={describedBy} aria-invalid={error ? true : undefined}>
      <legend>{field.label}{!field.required && <span className="skill-task-count">{common.optional}</span>}</legend>
      <SegmentedControl label={field.label} options={segments} disabled={disabled} value={value} onChange={onChange}/>
      {field.help && <p id={id + "-hint"} className="skill-task-hint">{field.help}</p>}
      {error && <p id={id + "-error"} className="skill-task-error" role="alert">{error}</p>}
    </fieldset>;
  }
  return <Field label={field.label} optional={!field.required} error={error} hint={field.help}>
    {field.options.length >= 10
      ? <Picker name={field.id} label={field.label} value={field.options.find(option => option.value === value)?.label ?? ""}
          placeholder={copy.choose} disabled={disabled}>
          {close => <SearchOptions options={options} label={field.label} selected={value} disabled={disabled} close={close}
            onSelect={onChange}/>}
        </Picker>
      : <Select value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>}
  </Field>;
}

/** The search text is local to one opening. Only selecting an option edits the form. */
function SearchOptions({ label, selected, options, disabled, close, onSelect }: {
  label: string; selected: string; options: SkillTaskOption[]; disabled: boolean; close(): void; onSelect(value: string): void;
}) {
  const copy = useUiText().skillTask;
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(() => Math.max(0, options.findIndex(option => option.value === selected)));
  const search = query.trim().toLowerCase();
  const matches = options.filter(({ label, value }) => !search || (value && (label + " " + value).toLowerCase().includes(search)));
  const choose = (value: string) => { if (!disabled) { onSelect(value); close(); } };
  const current = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { current.current?.scrollIntoView({ block: "nearest" }); }, [active, query]);
  return <div className="skill-task-search">
    <Input id={id + "-query"} tabIndex={0} role="combobox" aria-label={label} aria-autocomplete="list"
      aria-expanded aria-controls={id} aria-activedescendant={matches[active] ? id + active : undefined}
      placeholder={copy.searchOptions} value={query} disabled={disabled}
      onChange={event => { setQuery(event.target.value); setActive(0); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Tab") { close(); return; }
        if (!matches.length) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setActive((active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
        } else if (event.key === "Enter" && matches[active]) {
          event.preventDefault();
          choose(matches[active].value);
        }
      }}/>
    <div id={id} role="listbox" aria-label={label}>
      {matches.map((option, index) => <div key={option.value} id={id + index} ref={index === active ? current : undefined}
        role="option" aria-selected={option.value === selected} data-active={index === active || undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(option.value)}>
        <span>{option.label}</span>{option.value === selected && <Check size={ICON.sm} aria-hidden/>}
      </div>)}
    </div>
    {!matches.length && <p role="status">{copy.noOptions}</p>}
  </div>;
}
