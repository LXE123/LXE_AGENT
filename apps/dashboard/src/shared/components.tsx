import { formatNumber } from "./format";

export function FailureCount({ value }: { value: number }) {
  if (value <= 0) {
    return <span className="usage-num-zero">0</span>;
  }
  return <span className="usage-num-danger">{formatNumber(value)}</span>;
}
