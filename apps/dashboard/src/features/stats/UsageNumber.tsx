import { formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { Tooltip } from "../../shared/ui/tooltip";

export function UsageNumber({ value }: { value: number }) {
  const { usage } = useUiText();
  const short = usage.formatCount(value);
  const exact = formatNumber(value);
  if (short === exact) return short;
  return <Tooltip content={exact}>
    <span className="usage-count" tabIndex={0}>{short}</span>
  </Tooltip>;
}
