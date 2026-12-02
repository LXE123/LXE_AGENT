import { Field, Input } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { Button } from "../../shared/ui/button";
import { useCallback, useEffect, useState } from "react";
import { Download, FileSpreadsheet, Upload, Save, LoaderCircle } from "lucide-react";
import type { DesktopVietnamParameters, DesktopVietnamSettingsState } from "@lxe/desktop-protocol";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { WorkbenchPageHeader } from "./page-header";
import "./vietnam-settings.css";

const days = [7, 15, 30] as const;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
type ValidationText = Pick<ReturnType<typeof useUiText>["vietnamSettings"], "weightNonNegative" | "weightOutOfRange" | "weightTotal">;

// Shift decimal text without rounding valid stored weights through a JS number.
function shiftDecimal(value: string, places: number, copy: ValidationText): string {
  const match = /^\+?(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/.exec(value.trim());
  if (!match) throw new Error(copy.weightNonNegative);
  const [integer = "", fraction = ""] = match[1]!.split(".");
  const digits = integer + fraction;
  const position = integer.length + Number(match[2] || 0) + places;
  if (!Number.isSafeInteger(position) || Math.abs(position) > 400) throw new Error(copy.weightOutOfRange);
  const shifted = position <= 0 ? "0." + "0".repeat(-position) + digits
    : position >= digits.length ? digits + "0".repeat(position - digits.length)
      : digits.slice(0, position) + "." + digits.slice(position);
  return shifted.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

export function vietnamParameterForm(parameters: DesktopVietnamParameters, copy: ValidationText): DesktopVietnamParameters {
  const form = { ...parameters };
  for (const day of days) form[`sales_weight_${day}d`] = shiftDecimal(parameters[`sales_weight_${day}d`], 2, copy);
  return form;
}

export function vietnamParameterInput(form: DesktopVietnamParameters, copy: ValidationText): DesktopVietnamParameters {
  const result = { ...form };
  for (const day of days) result[`sales_weight_${day}d`] = shiftDecimal(form[`sales_weight_${day}d`], -2, copy);
  const total = days.reduce((sum, day) => sum + Number(result[`sales_weight_${day}d`]), 0);
  if (!Number.isFinite(total) || Math.abs(total - 1) > 1e-12) {
    throw new Error(copy.weightTotal);
  }
  return result;
}

export function VietnamSettingsWorkbench({ onBack }: { onBack: () => void }) {
  const t = useUiText();
  const copy = t.vietnamSettings;
  const [state, setState] = useState<DesktopVietnamSettingsState | null>(null);
  const [form, setForm] = useState<DesktopVietnamParameters | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const desktop = window.lxe?.desktop;
      if (!desktop) throw new Error(copy.unavailable);
      const next = await desktop.getVietnamSettings();
      setState(next);
      setForm(next.parameters ? vietnamParameterForm(next.parameters, copy) : {
        sales_weight_7d: "", sales_weight_15d: "", sales_weight_30d: "",
        day_adjustment_7d: "", day_adjustment_15d: "", day_adjustment_30d: "", exchange_rate: "",
      });
    } catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  }, [copy]);
  useEffect(() => { void load(); }, [load]);

  const update = (key: keyof DesktopVietnamParameters, value: string) => setForm(current => current ? { ...current, [key]: value } : null);
  const upload = async () => {
    const desktop = window.lxe?.desktop;
    if (!desktop || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await desktop.uploadVietnamTemplate();
      if (next) { setState(next); setNotice(copy.uploaded); }
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  };
  const save = async () => {
    const desktop = window.lxe?.desktop;
    if (!desktop || !form || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await desktop.saveVietnamParameters(vietnamParameterInput(form, copy));
      setState(next);
      if (next.parameters) setForm(vietnamParameterForm(next.parameters, copy));
      setNotice(copy.saved);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  };
  const exportTemplate = async () => {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const desktop = window.lxe?.desktop;
      if (!desktop) throw new Error(copy.unavailable);
      const result = await desktop.exportVietnamTemplate();
      if (result) setNotice(copy.exported(result.path));
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  };

  return <section className="workbench-tool-view workbench-detail vietnam-settings-view" aria-labelledby="vietnam-settings-title">
    <WorkbenchPageHeader title={copy.title} titleId="vietnam-settings-title" description={copy.subtitle} onBack={onBack} />
    {error ? <Notice tone="danger" className="workbench-detail-notice">{error}</Notice> : null}
    {notice ? <Notice tone="success" className="workbench-detail-notice">{notice}</Notice> : null}
    {loading ? <p className="workbench-loading" role="status"><LoaderCircle className="spin" size={ICON.md} />{copy.loading}</p> : null}
    {!loading && !state ? <Button size="lg" className="workbench-refresh workbench-action" onClick={() => void load()}>{copy.retry}</Button> : null}
    <article className="workbench-settings-card vietnam-settings-card vietnam-template-card">
      <header className="asset-slot-header"><h3>{copy.template}</h3>
        <div className="vietnam-template-actions">
          <Button size="lg" icon={Download} className="vietnam-template-export workbench-action" disabled={busy || !state?.template || !!state.template_error} onClick={() => void exportTemplate()}>{copy.exportCurrent}</Button>
          <Button size="lg" icon={Upload} className="vietnam-template-upload workbench-action" disabled={busy} onClick={() => void upload()}>{state?.template ? copy.replace : copy.upload}</Button>
        </div>
      </header>
      <p>{copy.templateHint}</p>
      {state?.template_error ? <Notice tone="danger">{state.template_error}</Notice> : null}
      {state?.template ? <div className="vietnam-file-status"><FileSpreadsheet size={ICON.md} aria-hidden />
        <span>{state.template.file_name}</span><span className="vietnam-file-updated">{copy.updated} {new Date(state.template.updated_at).toLocaleString()}</span>
      </div> : state && !state.template_error ? <p className="vietnam-file-status">{copy.noTemplate}</p> : null}
    </article>
    {state ? <>
      {state.parameters_error ? <Notice tone="danger" className="workbench-detail-notice">{state.parameters_error}</Notice> : null}
      {form ? <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy}>
          <div className="workbench-settings-card vietnam-settings-card vietnam-parameters-card">
            <section className="vietnam-setting-row">
              <div className="vietnam-setting-copy"><h3>{copy.weights}</h3><p>{copy.weightsHint}</p></div>
              <div className="vietnam-parameter-grid">{days.map(day => <Field key={day} label={`${copy.days(day)} (%)`}>
                <Input required inputMode="decimal" value={form[`sales_weight_${day}d`]} onChange={event => update(`sales_weight_${day}d`, event.target.value)} />
              </Field>)}</div>
            </section>
            <section className="vietnam-setting-row">
              <Field layout="row" className="vietnam-exchange-field" label={copy.exchange}>
                <div className="vietnam-exchange-units">{copy.cny}
                  <Input className="vietnam-exchange" required inputMode="decimal" value={form.exchange_rate} onChange={event => update("exchange_rate", event.target.value)} />
                  {copy.vnd}
                </div>
              </Field>
            </section>
            <section className="vietnam-setting-row">
              <div className="vietnam-setting-copy"><h3>{copy.adjustmentsTitle}</h3><p>{copy.adjustmentHint}</p></div>
              <div className="vietnam-parameter-grid">{days.map(day => <Field key={day} label={copy.adjustment(day)}>
                <Input required inputMode="decimal" value={form[`day_adjustment_${day}d`]} onChange={event => update(`day_adjustment_${day}d`, event.target.value)} />
              </Field>)}</div>
            </section>
          </div>
          <div className="workbench-settings-actions vietnam-save"><Button variant="primary" size="lg" icon={Save} loading={busy} className="desktop-primary-button workbench-action" type="submit">{busy ? copy.saving : copy.save}</Button><span>{copy.appliesNextRun}</span></div>
        </fieldset>
      </form> : null}
    </> : null}
  </section>;
}
