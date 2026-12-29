import { memo } from "react";
import { formatNumber } from "../format";
import { useUiText } from "../i18n";
import { Tooltip } from "./tooltip";
import "./usage-number.css";

export const UsageNumber = memo(function UsageNumber({ value }: { value: number | null }) {
  const { usage } = useUiText();
  if (value === null) return "—";
  const short = usage.formatCount(value);
  const exact = formatNumber(value);
  if (short === exact) return short;
  return <Tooltip content={exact}>
    <span className="usage-count" tabIndex={0}>{short}</span>
  </Tooltip>;
});
