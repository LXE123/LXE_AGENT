import type { ModelStatsPayload, SkillStatPayload } from "@lxe/desktop-protocol";
import { formatDate } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import { Table } from "../../shared/ui/table";
import { Tooltip } from "../../shared/ui/tooltip";
import { UsageNumber } from "../../shared/ui/usage-number";
import { formatCacheHitRate, sumTokenCounts, tokenFields, type TokenCounts } from "../../shared/token-usage";

function TokenCells({ counts }: { counts: TokenCounts }) {
  return <>
    {tokenFields.map(field => <td key={field} data-numeric><UsageNumber value={counts[field]} /></td>)}
    <td data-numeric>{formatCacheHitRate(counts)}</td>
  </>;
}

export function ModelsTable({ rows }: { rows: ModelStatsPayload["items"] }) {
  const { usage: t } = useUiText();
  return <Table label={t.modelsTable} minWidth={750} stickyHeader maxHeight={360}>
    <thead><tr>
      <th scope="col">{t.model}</th>
      <th scope="col" data-numeric>{t.totalsTokens}</th>
      <th scope="col" data-numeric>{t.nonCached}</th>
      <th scope="col" data-numeric>{t.output}</th>
      <th scope="col" data-numeric>{t.cacheRead}</th>
      <th scope="col" data-numeric>{t.cacheWrite}</th>
      <th scope="col" data-numeric>
        <Tooltip content={t.cacheHitHint}><span className="usage-token-detail" tabIndex={0}>{t.cacheHitRate}</span></Tooltip>
      </th>
    </tr></thead>
    <tbody>{rows.map(row => <tr key={JSON.stringify([row.provider, row.model])}>
      <td><Tooltip content={row.provider || undefined}>
        <span className="usage-model" tabIndex={0}>
          <ProviderBrandMark provider={row.provider} size={ICON.md} />{row.model || "—"}
        </span>
      </Tooltip></td>
      <TokenCells counts={row} />
    </tr>)}</tbody>
    {rows.length > 1 && <tfoot><tr>
      <td>{t.total}</td>
      <TokenCells counts={sumTokenCounts(rows)} />
    </tr></tfoot>}
  </Table>;
}

export function SkillsTable({ rows }: { rows: SkillStatPayload[] }) {
  const { usage: t, skillDisplayName } = useUiText();
  return <Table label={t.skillsTable} minWidth={380} stickyHeader maxHeight={360}>
    <thead><tr>
      <th scope="col">{t.skillName}</th>
      <th scope="col" data-numeric>{t.uses}</th>
      <th scope="col">{t.columnLastUsed}</th>
    </tr></thead>
    <tbody>{rows.map(skill => <tr key={skill.name}>
      <td title={skill.name}>{skillDisplayName(skill.name, skill.name_zh)}</td>
      <td data-numeric><UsageNumber value={skill.uses} /></td>
      <td>{formatDate(skill.last_used_at)}</td>
    </tr>)}</tbody>
  </Table>;
}
