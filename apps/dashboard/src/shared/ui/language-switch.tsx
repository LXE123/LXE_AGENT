import { SegmentedControl } from "./choice";
import type { Language } from "../i18n";
import { useUiText } from "../i18n";

export function LanguageSwitch({
  language,
  onLanguageChange
}: {
  language: Language;
  onLanguageChange: (language: Language) => void;
}) {
  const t = useUiText();
  return (
    <SegmentedControl className="language-switch" label={t.language.label} value={language}
      options={[{ value: "zh", label: t.language.zh }, { value: "en", label: t.language.en }]}
      onChange={onLanguageChange} />
  );
}
