import { EXPRESSIONS, PIGMENTS, SHAPES, useChangeCompanion, useCompanions } from "../shared/companions";
import { useUiText } from "../shared/i18n";
import { BrandMark, EyeSample, Greeting, pigments } from "../shared/ui/brand-mark";
import { SegmentedControl, Switch, VisualChoice } from "../shared/ui/choice";

export function CompanionSettings() {
  const { selected, looks, mode, motion } = useCompanions();
  const change = useChangeCompanion();
  const t = useUiText().desktop.companion;
  const { eyes, color } = looks[selected];
  return (
    <div className="desktop-companions" data-setting="companion" tabIndex={-1}>
      <div className="companion-heading desktop-setting-copy">
        <div>
          <strong>{t.title}</strong>
          <p>{t.shapes[selected]} · {t.expressions[eyes]} · {t.pigments[color]}</p>
        </div>
        <SegmentedControl label={t.mode} value={mode} options={[
          { value: "fixed", label: t.fixed }, { value: "rotate", label: t.rotate },
        ]} onChange={mode => change({ type: "mode", mode })} />
      </div>
      <VisualChoice label={t.shape} value={selected} onChange={shape => change({ type: "choose", shape })}
        options={SHAPES.map(shape => ({
          value: shape, label: t.shapes[shape],
          sample: <span className="companion-option">
            <BrandMark shape={shape} look={looks[shape]} />{t.shapes[shape]}
          </span>,
        }))} />
      <div className="companion-outfit">
        <div className="companion-sample">
          <Greeting />
        </div>
        <div className="companion-traits">
          <span>{t.eyes}</span>
          <VisualChoice label={t.eyes} value={eyes} onChange={eyes => change({ type: "style", look: { eyes } })}
            options={EXPRESSIONS.map(value => ({
              value, label: t.expressions[value], sample: <EyeSample eyes={value} />,
            }))} />
          <span>{t.color}</span>
          <VisualChoice label={t.color} value={color} onChange={color => change({ type: "style", look: { color } })}
            options={PIGMENTS.map(value => ({
              value, label: t.pigments[value], sample: <span className="companion-pigment" style={{ background: pigments[value] }} />,
            }))} />
        </div>
      </div>
      <div className="companion-heading desktop-setting-copy">
        <strong>{t.motion}</strong>
        <Switch aria-label={t.motion} checked={motion} onChange={event => change({ type: "motion", enabled: event.target.checked })} />
      </div>
    </div>
  );
}
