import type { ImageStatPayload } from "@lxe/desktop-protocol";
import { formatDurationMs, formatNumber } from "../../shared/format";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import { Table } from "../../shared/ui/table";
import { Tooltip } from "../../shared/ui/tooltip";

const tokens = (value: number | null) => value === null ? "—" : formatNumber(value);

const modelLabels: Record<string, string> = {
  "gpt-image-2.6-flare": "GPT Image 2.6 Flare",
  "gpt-image-2.6-sunburst": "GPT Image 2.6 Sunburst",
  "doubao-seedream-5-5-261028": "Seedream 5.5",
};

export function ImageUsageTable({ rows, total }: { rows: ImageStatPayload[]; total: number }) {
  const { usage: t } = useUiText();
  const details = (text: number | null, image: number | null) =>
    text === null && image === null ? null : <><br />{t.tokenDetails(tokens(text), tokens(image))}</>;
  return (
    <details className="usage-section usage-breakdown usage-images">
      <summary>
        <span>{t.imagesTitle}</span>
        <small>{t.imageCount(formatNumber(total))}</small>
      </summary>
      <Table label={t.imagesTitle} minWidth={800} stickyHeader maxHeight={360}>
        <thead>
          <tr>
            <th scope="col">{t.model}</th>
            <th scope="col">{t.source}</th>
            <th scope="col" data-numeric>{t.columnCalls}</th>
            <th scope="col" data-numeric>{t.inputImages}</th>
            <th scope="col" data-numeric>{t.outputImages}</th>
            <th scope="col" data-numeric>{t.imageTokens}</th>
            <th scope="col" data-numeric>{t.columnAvgDuration}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={JSON.stringify([row.provider, row.model, row.credential_source])}>
              <td>
                <Tooltip content={`${row.provider} · ${row.model}`}>
                  <span className="usage-image-model" tabIndex={0}>
                    <ProviderBrandMark provider={row.provider} size={ICON.md} />
                    {Object.hasOwn(modelLabels, row.model) ? modelLabels[row.model] : row.model}
                  </span>
                </Tooltip>
              </td>
              <td>{t[row.credential_source]}</td>
              <td data-numeric>{formatNumber(row.calls)}</td>
              <td data-numeric>{formatNumber(row.input_images)}</td>
              <td data-numeric>{formatNumber(row.generated_images)}</td>
              <td data-numeric>
                <Tooltip content={<>
                  {t.inputTokens} {tokens(row.input_tokens)}
                  {details(row.input_text_tokens, row.input_image_tokens)}
                  <br />{t.outputTokens} {tokens(row.output_tokens)}
                  {details(row.output_text_tokens, row.output_image_tokens)}
                </>}>
                  <span className="usage-token-detail" tabIndex={0}>{tokens(row.total_tokens)}</span>
                </Tooltip>
              </td>
              <td data-numeric>{formatDurationMs(row.duration_ms / row.calls)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </details>
  );
}
