import React from "react";
import { isRecord } from "../../shared/content";
import { useUiText } from "../../shared/i18n";
import type { ToolStep } from "../../api/payloads";

interface QuestionAnswerSummary {
  id: string;
  question: string;
  answers: string[];
}

function readJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return undefined; }
}

/** Read existing records without imposing the current tool's option/count limits.
 * Incomplete or unfamiliar records keep the generic view with their actual payload. */
export function questionAnswerSummary(step: ToolStep): QuestionAnswerSummary[] | undefined {
  if (step.name !== "ask_user_question" || step.status !== "success" || step.error_block) return;
  const input = readJson(step.input_block?.content);
  if (!isRecord(input) || !Array.isArray(input.questions) || !input.questions.length) return;
  const output = readJson(step.result_block?.content);
  if (!isRecord(output) || !Array.isArray(output.answers) || output.answers.length !== input.questions.length) return;
  const answers = new Map<string, string[]>();
  for (const answer of output.answers) {
    if (!isRecord(answer) || typeof answer.id !== "string" || answers.has(answer.id)
      || !Array.isArray(answer.selected) || !answer.selected.every(value => typeof value === "string")
      || (answer.custom !== undefined && typeof answer.custom !== "string")) return;
    answers.set(answer.id, [...answer.selected, ...(typeof answer.custom === "string" && answer.custom.trim() ? [answer.custom] : [])]);
  }
  const summaries: QuestionAnswerSummary[] = [];
  for (const question of input.questions) {
    if (!isRecord(question) || typeof question.id !== "string" || typeof question.question !== "string"
      || !question.question.trim()) return;
    const answer = answers.get(question.id);
    if (!answer) return;
    summaries.push({ id: question.id, question: question.question, answers: answer });
    answers.delete(question.id);
  }
  return summaries;
}

export function UserQuestionSummary({ items }: { items: QuestionAnswerSummary[] }) {
  const t = useUiText().userQuestions;
  return <dl className="user-question-summary" aria-label={t.received} data-tool-status="success">
    {items.map(item => <div className="user-question-summary-item" key={item.id}>
      <dt>{item.question}</dt>
      <dd>{item.answers.length ? item.answers.map((answer, index) => <div key={index}>{answer}</div>)
        : <span className="user-question-summary-skipped">{t.skipped}</span>}</dd>
    </div>)}
  </dl>;
}
