import type { ModelStatsPayload, SkillStatPayload, StatsOverviewPayload, ToolStatPayload } from "@lxe/desktop-protocol";
import { FailureCount } from "../../shared/components";
import { formatDate, formatDurationMs, formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import { Table } from "../../shared/ui/table";
import { Tooltip } from "../../shared/ui/tooltip";

export function DaysTable({ rows }: { rows: StatsOverviewPayload["daily"] }) {
  const { usage: t } = useUiText();
  return <Table label={t.dailyDetails} minWidth={480} stickyHeader maxHeight={360}>
    <thead><tr>
      <th scope="col">{t.dates}</th>
      <th scope="col" data-numeric>{t.totalsTurns}</th>
      <th scope="col" data-numeric>{t.totalsErrorTurns}</th>
      <th scope="col" data-numeric>{t.totalsToolCalls}</th>
    </tr></thead>
    <tbody>{[...rows].reverse().map(row => <tr key={row.day}>
      <td>{row.day}</td>
      <td data-numeric>{formatNumber(row.turns)}</td>
      <td data-numeric><FailureCount value={row.error_turns} /></td>
      <td data-numeric>{formatNumber(row.tool_calls)}</td>
    </tr>)}</tbody>
  </Table>;
}

export function ModelsTable({ rows }: { rows: ModelStatsPayload["items"] }) {
  const { usage: t, stats } = useUiText();
  return <Table label={t.modelsTable} minWidth={760} stickyHeader maxHeight={360}>
    <thead><tr>
      <th scope="col">{t.model}</th>
      <th scope="col" data-numeric>{stats.apiCalls}</th>
      <th scope="col" data-numeric>{t.totalsTokens}</th>
      <th scope="col" data-numeric>{t.nonCached}</th>
      <th scope="col" data-numeric>{t.output}</th>
      <th scope="col" data-numeric>{t.cacheRead}</th>
      <th scope="col" data-numeric>{t.cacheWrite}</th>
    </tr></thead>
    <tbody>{rows.map(row => <tr key={JSON.stringify([row.provider, row.model])}>
      <td><Tooltip content={row.provider || undefined}>
        <span className="usage-model" tabIndex={0}>
          <ProviderBrandMark provider={row.provider} size={ICON.md} />{row.model || "—"}
        </span>
      </Tooltip></td>
      <td data-numeric>{formatNumber(row.llm_calls)}</td>
      <td data-numeric>{formatNumber(row.total_tokens)}</td>
      <td data-numeric>{formatNumber(row.input_tokens)}</td>
      <td data-numeric>{formatNumber(row.output_tokens)}</td>
      <td data-numeric>{formatNumber(row.cache_read_input_tokens)}</td>
      <td data-numeric>{formatNumber(row.cache_creation_input_tokens)}</td>
    </tr>)}</tbody>
  </Table>;
}

export function ToolsTable({ rows }: { rows: ToolStatPayload[] }) {
  const { usage: t } = useUiText();
  return <Table label={t.toolsTable} minWidth={680} stickyHeader maxHeight={360}>
    <thead><tr>
      <th scope="col">{t.columnName}</th>
      <th scope="col" data-numeric>{t.columnCalls}</th>
      <th scope="col" data-numeric>{t.columnErrors}</th>
      <th scope="col" data-numeric>{t.columnTurns}</th>
      <th scope="col" data-numeric>{t.columnAvgDuration}</th>
      <th scope="col">{t.columnLastUsed}</th>
    </tr></thead>
    <tbody>{rows.map(tool => <tr key={tool.name}>
      <td>{tool.name}</td>
      <td data-numeric>{formatNumber(tool.calls)}</td>
      <td data-numeric><FailureCount value={tool.errors} /></td>
      <td data-numeric>{formatNumber(tool.turns)}</td>
      <td data-numeric>{tool.calls ? formatDurationMs(tool.duration_ms / tool.calls) : "—"}</td>
      <td>{formatDate(tool.last_used_at)}</td>
    </tr>)}</tbody>
  </Table>;
}

export function SkillsTable({ rows }: { rows: SkillStatPayload[] }) {
  const { usage: t, skillDisplayName } = useUiText();
  return <Table label={t.skillsTable} minWidth={500} stickyHeader maxHeight={360}>
    <thead><tr>
      <th scope="col">{t.columnName}</th>
      <th scope="col" data-numeric>{t.uses}</th>
      <th scope="col" data-numeric>{t.totalsReads}</th>
      <th scope="col">{t.lastActivity}</th>
    </tr></thead>
    <tbody>{rows.map(skill => <tr key={skill.name}>
      <td title={skill.name}>{skillDisplayName(skill.name, skill.name_zh)}</td>
      <td data-numeric>{formatNumber(skill.uses)}</td>
      <td data-numeric>{formatNumber(skill.activations)}</td>
      <td>{formatDate(skill.last_used_at)}</td>
    </tr>)}</tbody>
  </Table>;
}
