import type { ToolDisplayBlock } from "../../../api/payloads";
import { isRecord, splitContentBlocks } from "../../../shared/content";
import { useUiText } from "../../../shared/i18n";
import { CodeBlock, languageForPath } from "../../../shared/ui/code-block";
import { toolOperationPresentation, type DisplayToolStep } from "../conversation";
import { questionAnswerSummary, UserQuestionSummary } from "../user-question-summary";
import { ProcessCard } from "./ProcessCard";
import { ImageViewThumbnail } from "../image-views";
import type { ImageSelection } from "../image-view-groups";

function ToolResultBlock({ block, language = "" }: { block: ToolDisplayBlock; language?: string }) {
  const t = useUiText();
  let code = block.content;
  let syntax = block.language === "json" ? "json" : language;
  let residual = "";
  // A bounded JSON preview may contain text blocks mixed with structured output.
  if (block.language === "json") {
    try {
      const value: unknown = JSON.parse(code);
      if (Array.isArray(value)) {
        const parts = splitContentBlocks(value);
        if (parts.text) {
          code = parts.text;
          syntax = language;
          if (parts.residual.length) residual = JSON.stringify(parts.residual, null, 2);
        }
      }
    } catch { /* Truncated previews carry their marker in the display text. */ }
  }
  return code && <>
    <CodeBlock className="tool-result-full" code={code} language={syntax}
      copyLabel={t.message.copyResult} copyText={residual ? code + "\n" + residual : undefined} />
    {residual && <pre className="message-json tool-result-residual">{residual}</pre>}
  </>;
}

const COMPACT_TOOL_ARGUMENT_MAX_CHARS = 80;

/**
 * `timeout: 120` deserves a chip, not three lines of JSON. Long strings and
 * structured values stay in the detail flow so a pill never stretches around
 * a paragraph-sized payload.
 */
function ToolCallRest({ rest }: { rest: Record<string, unknown> }) {
  const t = useUiText();
  const entries = Object.entries(rest);
  const scalars = entries.filter(([, value]) =>
    value === null || ["string", "number", "boolean"].includes(typeof value));
  const compactScalars = scalars.filter(([, value]) =>
    typeof value !== "string" || value.length <= COMPACT_TOOL_ARGUMENT_MAX_CHARS);
  const longScalars = scalars.filter(([, value]) =>
    typeof value === "string" && value.length > COMPACT_TOOL_ARGUMENT_MAX_CHARS);
  const structured = Object.fromEntries(entries.filter(([key]) =>
    !scalars.some(([scalarKey]) => scalarKey === key)));
  const hasStructured = Object.keys(structured).length > 0;
  return (
    <div className="tool-call-rest">
      {compactScalars.length ? (
        <div className="tool-call-chips">
          {compactScalars.map(([key, value]) => (
            <span className="tool-call-chip" key={key}>
              <span className="tool-call-chip-key">{key}</span>
              <span className="tool-call-chip-value">{String(value)}</span>
            </span>
          ))}
        </div>
      ) : null}
      {longScalars.length ? (
        <div className="tool-call-long-values">
          {longScalars.map(([key, value]) => (
            <div className="tool-call-long-value" key={key}>
              <span className="tool-call-rest-label">{key}</span>
              <pre className="message-json">{String(value)}</pre>
            </div>
          ))}
        </div>
      ) : null}
      {hasStructured ? (
        <>
          <span className="tool-call-rest-label">{t.message.toolOtherArguments}</span>
          <pre className="message-json">{JSON.stringify(structured, null, 2)}</pre>
        </>
      ) : null}
    </div>
  );
}

function ToolCallArguments({ step, standalone }: { step: DisplayToolStep; standalone: boolean }) {
  const t = useUiText();
  const block = step.input_block;
  if (!block) {
    // Older calls may only have a display detail. Keep it accessible when
    // the compact summary omits the command, query or full path.
    if (!standalone || !step.detail) return null;
    return <CodeBlock code={step.detail} language={step.name === "exec" ? "bash" : ""} copyLabel={t.message.copyCode} />;
  }
  if (step.name === "exec" && block.language === "json") {
    try {
      const input: unknown = JSON.parse(block.content);
      if (isRecord(input) && typeof input.command === "string") {
        const { command, ...rest } = input;
        return <div className="tool-call-args">
          {(standalone || command !== step.detail || /[\r\n]/.test(command) || command.length > COMPACT_TOOL_ARGUMENT_MAX_CHARS) &&
            <CodeBlock code={command} language="bash" copyLabel={t.message.copyCode} />}
          {Object.keys(rest).length > 0 && <ToolCallRest rest={rest} />}
        </div>;
      }
    } catch { /* Preserve incomplete display JSON verbatim. */ }
  }
  const language = block.language === "json" ? "json" : step.name === "codemode" ? "javascript" : "";
  return <CodeBlock code={block.content} language={language} copyLabel={t.message.copyCode} />;
}

function ToolExecutionBody({ step, standalone }: { step: DisplayToolStep; standalone: boolean }) {
  const t = useUiText();
  if (standalone && !step.input_block && !step.detail && !step.result_block && !step.error_block) {
    return <span className="tool-call-rest-label">{t.message.toolStatuses[step.status]}</span>;
  }
  return <>
    <ToolCallArguments step={step} standalone={standalone} />
    {step.result_block && <ToolResultBlock block={step.result_block} language={step.name === "read" ? languageForPath(step.detail) : ""} />}
    {step.error_block && <ToolResultBlock block={step.error_block} />}
  </>;
}

export function ToolCallRow({ step, standalone = false, expanded, onToggle, image }: {
  step: DisplayToolStep;
  image?: ImageSelection;
  standalone?: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useUiText();
  const answers = step.status !== "unconfirmed" && questionAnswerSummary(step);
  if (answers) return <UserQuestionSummary items={answers} />;
  const summary = standalone && step.status !== "running";
  const { action, target } = toolOperationPresentation(step, summary);
  const label = summary && !target && !image ? t.message.toolBatchCounts[action](1) : t.message.toolActions[action];
  return <ProcessCard kind="tool" standalone={standalone} label={label} status={step.status}
    preview={image?.views[image.index]?.name ?? target} previewTitle={action === "tool" ? target : step.detail}
    trailing={image && <ImageViewThumbnail selection={image} />}
    expanded={expanded} onToggle={onToggle}>
    <ToolExecutionBody step={step} standalone={standalone || !!image} />
  </ProcessCard>;
}
