import type { BadgeTone } from "../../shared/ui/badge";
import { Notice } from "../../shared/ui/notice";

export const integrationStatusTone = (managed: boolean, configured: boolean): BadgeTone =>
  configured ? "success" : managed ? "warning" : "neutral";

export function IntegrationIssues({ issues }: { issues: string[] }) {
  if (issues.length === 0) return null;
  return (
    <Notice tone="warning">
      <ul>{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
    </Notice>
  );
}
