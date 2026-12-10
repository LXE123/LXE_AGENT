import { useUiText } from "../../shared/i18n";
import { CheckboxChip } from "../../shared/ui/choice";
import { Input, Select } from "../../shared/ui/field";
import { Button } from "../../shared/ui/button";
import { DateField } from "../../shared/ui/date-field";
import { ChoiceField, TimeField } from "./SchedulePickers";
import { Temporal } from "@js-temporal/polyfill";
import { calendarFrequency, changeScheduleMode, newScheduleDraft, weekdays } from "./form";
import type { Frequency, ScheduleDraft, ScheduleMode } from "./form";

export function ScheduleFields({ value, zone, onChange }: {
  value: ScheduleDraft; zone: string; onChange(value: ScheduleDraft): void;
}) {
  const copy = useUiText().automations.schedule;
  const update = (patch: Partial<ScheduleDraft>) => onChange({ ...value, ...patch });
  const calendar = !["once", "interval", "preserved"].includes(value.mode);
  const frequency = calendar ? calendarFrequency(value) : "daily";
  const maxDay = frequency === "yearly" ? Temporal.PlainDate.from({ year: 2000, month: value.month, day: 1 }).daysInMonth : 31;
  return <fieldset className="automation-schedule">
    <legend className="automation-sr-only">{copy.title}</legend>
    {value.mode === "preserved" ? <div className="automation-preserved-schedule">
      <p>{copy.keepSchedule}</p>
      <small>{copy.preservedHint}</small>
      <span className="automation-muted">{copy.inTimezone(zone)}</span>
      <Button size="lg" onClick={() => onChange(newScheduleDraft(zone))}>{copy.reset}</Button>
    </div> : <>
      <div className="automation-schedule-row"><span>{copy.repeat}</span><ChoiceField name="schedule" label={copy.repeat} value={value.mode} options={Object.entries(copy.modes)} onChange={mode => onChange(changeScheduleMode(value, mode as ScheduleMode, zone))}/></div>
      {value.mode === "custom" && <>
        <label className="automation-schedule-row"><span>{copy.frequency}</span><Select name="frequency" value={value.frequency} onChange={event => update({ frequency: event.target.value as Frequency })}>
          {Object.entries(copy.frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select></label>
        <label className="automation-schedule-row"><span>{copy.every}</span><span className="automation-schedule-interval"><Input name="every" type="number" min={1} max={999} step={1} required value={value.every || ""} onChange={event => update({ every: Number(event.target.value) })}/><span>{copy.unit(value.frequency, value.every)}</span></span></label>
      </>}
      {value.mode === "interval" && <label className="automation-schedule-row"><span>{copy.every}</span><span className="automation-schedule-interval"><Input name="minutes" type="number" min={1} max={525600} step={1} required value={value.minutes || ""} onChange={event => update({ minutes: Number(event.target.value) })}/><span>{copy.unit("minutes", value.minutes)}</span></span></label>}
      {calendar && frequency === "weekly" && value.mode !== "weekdays" && <fieldset className="automation-weekdays">
        <legend>{copy.runDays}</legend><div>{weekdays.map((day, index) => <CheckboxChip key={day}
          name="weekdays" value={day} checked={value.weekdays.includes(day)} required={index === 0 && value.weekdays.length === 0}
          onChange={event => update({ weekdays: event.target.checked ? [...value.weekdays, day] : value.weekdays.filter(item => item !== day) })}>
          {copy.weekdays[day]}
        </CheckboxChip>)}</div>
      </fieldset>}
      {calendar && frequency === "yearly" && <label className="automation-schedule-row"><span>{copy.month}</span><Select name="month" value={value.month} onChange={event => update({ month: Number(event.target.value) })}>
        {Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{copy.monthOption(index + 1)}</option>)}
      </Select></label>}
      {calendar && ["monthly", "yearly"].includes(frequency) && <label className="automation-schedule-row"><span>{copy.date}</span><span className="automation-schedule-interval"><Input name="monthDay" type="number" min={1} max={maxDay} step={1} required value={value.monthDay || ""} onChange={event => update({ monthDay: Number(event.target.value) })}/><span>{copy.day}</span></span></label>}
      {value.mode === "once" && <>
        <div className="automation-schedule-row"><span>{copy.date}</span><DateField name="onceDate" label={copy.runDate} value={value.onceAt.split("T")[0]} onChange={date => update({ onceAt: `${date}T${value.onceAt.split("T")[1] || "09:00"}` })}/></div>
        <div className="automation-schedule-row"><span>{copy.time}</span><TimeField name="onceTime" label={copy.runTime} value={value.onceAt.split("T")[1] || "09:00"} onChange={time => update({ onceAt: `${value.onceAt.split("T")[0]}T${time}` })}/></div>
      </>}
      {calendar && <>
        <div className="automation-schedule-row"><span>{copy.time}</span><TimeField name="time" label={copy.runTime} value={value.time} onChange={time => update({ time })}/></div>

      </>}
      {calendar && frequency === "monthly" && value.monthDay > 28 && <small>{copy.skipMonth}</small>}
      {calendar && frequency === "yearly" && value.month === 2 && value.monthDay === 29 && <small>{copy.leapYears}</small>}

    </>}
  </fieldset>;
}

export function ScheduleAdvanced({ value, zone, onChange, onZoneChange }: {
  value: ScheduleDraft; zone: string; onChange(value: ScheduleDraft): void; onZoneChange(zone: string): void;
}) {
  const copy = useUiText().automations.schedule;
  if (value.mode === "preserved") return null;
  return <>
    {!["once", "interval"].includes(value.mode) && <div className="automation-schedule-row"><span>{copy.startDate}</span><DateField name="startDate" label={copy.startDate} value={value.startDate} onChange={startDate => onChange({ ...value, startDate })}/></div>}
    <label className="automation-schedule-row"><span>{copy.timezone}</span><Input name="timezone" required value={zone} onChange={event => onZoneChange(event.target.value)} placeholder="Asia/Shanghai"/></label>
  </>;
}
