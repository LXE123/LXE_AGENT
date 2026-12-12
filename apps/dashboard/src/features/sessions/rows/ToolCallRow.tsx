import { useState } from "react";
import { Check, CircleAlert } from "lucide-react";
import type { ToolDisplayBlock, ToolStep } from "../../../api/payloads";
import { isRecord, splitContentBlocks } from "../../../shared/content";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { CodeBlock, languageForPath } from "../../../shared/ui/code-block";
import { Spinner } from "../../../shared/ui/spinner";
import { Tooltip } from "../../../shared/ui/tooltip";
import { toolOperationPresentation } from "../conversation";
import { questionAnswerSummary, UserQuestionSummary } from "../user-question-summary";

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

function ToolCallArguments({ step }: { step: ToolStep }) {
  const t = useUiText();
  const block = step.input_block;
  if (!block) return null;
  if (step.name === "exec" && block.language === "json") {
    try {
      const input: unknown = JSON.parse(block.content);
      if (isRecord(input) && typeof input.command === "string") {
        const { command, ...rest } = input;
        return <div className="tool-call-args">
          {(command !== step.detail || /[\r\n]/.test(command) || command.length > COMPACT_TOOL_ARGUMENT_MAX_CHARS) &&
            <CodeBlock code={command} language="bash" copyLabel={t.message.copyCode} />}
          {Object.keys(rest).length > 0 && <ToolCallRest rest={rest} />}
        </div>;
      }
    } catch { /* Preserve incomplete display JSON verbatim. */ }
  }
  const language = block.language === "json" ? "json" : step.name === "codemode" ? "javascript" : "";
  return <CodeBlock code={block.content} language={language} copyLabel={t.message.copyCode} />;
}

function ToolExecutionBody({ step }: { step: ToolStep }) {
  return <>
    <ToolCallArguments step={step} />
    {step.result_block && <ToolResultBlock block={step.result_block} language={step.name === "read" ? languageForPath(step.detail) : ""} />}
    {step.error_block && <ToolResultBlock block={step.error_block} />}
  </>;
}

function ToolStatus({ status }: { status: ToolStep["status"] }) {
  const label = useUiText().message.toolStatuses[status];
  // Virtual rows remount on scroll. Only reveal a result if this call was running here.
  const [startedRunning] = useState(status === "running");
  const StatusIcon = { running: null, success: Check, error: CircleAlert }[status];
  return <Tooltip content={label}>
    <span className="tool-status-icon" role="img" aria-label={label} data-tool-status={status}
      data-reveal={(startedRunning && status !== "running") || undefined}>
      {StatusIcon ? <StatusIcon aria-hidden="true" size={ICON.sm} /> : <Spinner size="sm" />}
    </span>
  </Tooltip>;
}

export function ToolCallRow({ step, expanded, onToggle }: {
  step: ToolStep;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useUiText();
  const { action, target } = toolOperationPresentation(step);
  const answers = questionAnswerSummary(step);
  if (answers) return <UserQuestionSummary items={answers} />;
  return <section className="tool-turn-group conversation-chrome-theme"><ul className="tool-op-list"><li className={`tool-op state-${step.status}`}>
    <button className="tool-op-summary" type="button" aria-expanded={expanded} onClick={onToggle}>
      <span className="tool-op-name">{t.message.toolActions[action]}</span>
      <span className="tool-op-argument" title={action === "tool" ? target : step.detail}>{target}</span>
      <ToolStatus key={step.id} status={step.status} />
    </button>
    {expanded ? <div className="tool-op-body"><ToolExecutionBody step={step} /></div> : null}
  </li></ul></section>;
}
