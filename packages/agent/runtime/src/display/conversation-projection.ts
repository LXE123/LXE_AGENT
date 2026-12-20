import type {
  ConversationItem, ConversationTurnMeta, DesktopInputAttachmentPayload, JsonObject, JsonValue, ToolStep,
} from "@lxe/protocol";
import { basename, isAbsolute } from "node:path";
import { omitImageData } from "../messages/image-content";
import type { RuntimeAttachmentRecord } from "../engine/types";
import { buildToolDisplayStep, type ToolDisplayOutput } from "../tooling/tool-display";
import { parseObject, text } from "../state/sql";
import type { ExecCompletion } from "../state/exec-completions";

export const transcriptAttachment = (value: unknown): RuntimeAttachmentRecord | undefined => {
  const block = parseObject(value);
  if (text(block.type) !== "local_file") return undefined;
  const attachment: RuntimeAttachmentRecord = {
    attachment_id: text(block.attachment_id),
    turn_id: text(block.turn_id),
    path: text(block.path),
    name: basename(text(block.path)),
    size_bytes: Math.max(0, Math.trunc(Number(block.size_bytes ?? 0))),
    media_type: text(block.media_type),
    ts: Number(block.ts ?? 0),
  };
  if (!attachment.attachment_id || !attachment.turn_id || !attachment.path || !attachment.name
    || !isAbsolute(attachment.path) || !attachment.media_type
    || !Number.isFinite(attachment.ts) || attachment.ts < 0) return undefined;
  return attachment;
};

const publicAttachment = (attachment: RuntimeAttachmentRecord): JsonObject => ({
  attachment_id: attachment.attachment_id,
  name: attachment.name,
  size_bytes: attachment.size_bytes,
  media_type: attachment.media_type,
});

export const publicMessage = (value: JsonObject): JsonObject => {
  // Attached images already have a preview reference; do not add a visible placeholder.
  const hasAttachments = Array.isArray(value.content) && value.content.some((block) => transcriptAttachment(block));
  const message = omitImageData(hasAttachments ? {
    ...value,
    content: (value.content as JsonValue[]).filter((block) => parseObject(block).type !== "image"),
  } : value) as JsonObject;
  delete message.promptState;
  delete message.image_views;
  delete message.tool_display;
  delete message.turn;
  delete message.artifacts;
  delete message.attachments;
  delete message.context_marker; // Only persisted context events can create timeline markers.
  if (!Array.isArray(message.content)) return message;
  const attachments: JsonObject[] = [];
  const content: JsonValue[] = [];
  for (const block of message.content) {
    const attachment = transcriptAttachment(block);
    if (attachment) attachments.push(publicAttachment(attachment));
    else content.push(block);
  }
  message.content = content;
  if (attachments.length > 0) message.attachments = attachments;
  return message;
};

type ItemOrigin = Pick<ConversationItem, "id" | "display_group_id" | "turn_id" | "created_at" | "revision">;

export function conversationUserItem(message: JsonObject, origin: ItemOrigin, steering: boolean): ConversationItem {
  const clientId = text(message.client_message_id);
  const messageId = text(message.message_id);
  return { ...origin, id: `user:${clientId || messageId || origin.id}`, kind: "user",
    ...(clientId ? { client_message_id: clientId } : {}), ...(messageId ? { message_id: messageId } : {}),
    ...(steering ? { steering: true } : {}),
    text: blocksOf(message).filter(block => block.type === "text").map(block => block.text).join("\n"),
    ...(Array.isArray(message.attachments) ? { attachments: message.attachments as DesktopInputAttachmentPayload[] } : {}),
  };
}

export function textPresentation(value: string, lastGeneration: boolean, hasCalls: boolean,
  stopReason?: unknown, turnStatus?: unknown): "final" | "process" {
  return lastGeneration && !!value.trim() && !hasCalls && stopReason !== "error" && stopReason !== "aborted"
    && turnStatus !== "error" && turnStatus !== "cancelled" ? "final" : "process";
}

export const conversationToolId = (owner: string, callId: string) =>
  `tool:${encodeURIComponent(owner)}:${encodeURIComponent(callId)}`;

export function conversationToolStep(callId: string, name: string, input: JsonObject,
  status: ToolStep["status"], duration: number, output?: ToolDisplayOutput): ToolStep {
  return buildToolDisplayStep(callId, name, input, status, duration, { ...output, showInput: true, showResultDetails: true });
}

const isCall = (block: JsonObject) => block.type === "tool_call" || block.type === "tool_use";
const blocksOf = (message: JsonObject): JsonObject[] => {
  const blocks = Array.isArray(message.content) ? message.content.map(parseObject)
    : message.content == null ? [] : [{ type: "text", text: String(message.content) }];
  if (message.role === "tool" && !blocks.some(b => b.type === "tool_result")) {
    return [{ ...message, type: "tool_result" }];
  }
  if (!message.tool_calls || blocks.some(isCall)) return blocks;
  const legacy = Array.isArray(message.tool_calls) ? message.tool_calls : [message.tool_calls];
  return blocks.concat(legacy.map(value => {
    const call = parseObject(value);
    const fn = parseObject(call.function);
    return { ...call, type: "tool_call", name: call.name ?? fn.name ?? "tool", arguments: call.arguments ?? fn.arguments ?? call.input ?? {} };
  }));
};

function internal(message: JsonObject): boolean {
  return ["skill_invocation", "turn_aborted", "environment_context"].includes(text(message.source_reason))
    || (message.role === "user" && (!!message.environmentContext || message.runtimeContextKind === "skill_invocation" || message.runtimeContextKind === "turn_aborted"));
}

export function affectsFinalGeneration(message: JsonObject, reason = ""): boolean {
  if (reason === "steering" && message.role === "user") return true;
  if (message.role === "tool") return true;
  return message.role === "assistant" && blocksOf(message).some(b => isCall(b) || b.type === "text" && !!text(b.text));
}

// exec and wait write control fields before the output body. Never treat lines
// printed by the command itself as a status or as the identity of another task.
function commandObservation(result: JsonObject) {
  const header = blocksOf({ content: result.content ?? "" }).map(b => b.text ?? "").join("\n")
    .split(/^(?:output|new_output):\s*$/m, 1)[0]!;
  const id = /^exec_id: (\S+)$/m.exec(header)?.[1];
  const status = /^status: (running|completed|failed|killed)$/m.exec(header)?.[1];
  if (!id || !status) return;
  const durationMs = Math.trunc(Number(/^duration_sec: (\d+(?:\.\d+)?)$/m.exec(header)?.[1]) * 1000);
  return { id, status: status === "running" ? "running" : status === "completed" ? "success" : "error",
    durationMs: Number.isSafeInteger(durationMs) ? durationMs : undefined } as const;
}

function resultStatus(result: JsonObject | undefined, commandStatus?: ToolStep["status"], turn?: ConversationTurnMeta,
  view?: ToolStep["image_view"]): ToolStep["status"] {
  if (!result) {
    if (view) return "success";
    return turn?.status === "running" || turn?.status === "queued" || turn?.status === "stopping" ? "running" : "error";
  }
  if (result.display_status === "running" || result.display_status === "success" || result.display_status === "error") return result.display_status;
  if (result.is_error) return "error";
  return commandStatus ?? "success";
}

export type ConversationImageView = NonNullable<ToolStep["image_view"]> & { turn_id: string; tool_call_id: string };

/** Unpaired operations can have their other half in a different display page of the same turn. */
export function projectConversation(messages: readonly JsonObject[], turns: ConversationTurnMeta[],
  imageViews: readonly ConversationImageView[] = [], completions: readonly ExecCompletion[] = []) {
  const byTurn = new Map(turns.map(t => [t.turn_id, t]));
  const finished = new Map(completions.map(c => [`${conversationToolId(c.turn_id, c.tool_call_id)}:${c.exec_id}`, c]));
  const latest = new Map<string, JsonObject>();
  const views = new Map<string, NonNullable<ToolStep["image_view"]>>();
  for (const { turn_id, tool_call_id, ...view } of imageViews) views.set(conversationToolId(turn_id, tool_call_id), view);
  const operations = new Map<string, { call?: JsonObject; result?: JsonObject; display?: JsonObject }>();
  const anonymousCalls = new Map<string, string[]>();
  const unpairedToolTurns = new Set<string>();
  const records = messages.filter(message => !internal(message)).map(message => {
    const group = text(message.display_group_id);
    const turnId = text(message.turn_id);
    const owner = turnId || group;
    const messageId = text(message.id) || text(message.display_id) || group;
    const blocks = blocksOf(message);
    const ids = new Map<number, string>();
    if (affectsFinalGeneration(message, text(message.source_reason))) latest.set(owner, message);
    for (const [index, b] of blocks.entries()) {
      if (!isCall(b) && b.type !== "tool_result") continue;
      const explicitId = text(b.tool_call_id || b.tool_use_id || (isCall(b) ? b.id : ""));
      let id = explicitId || `${messageId}:${index}`;
      if (!explicitId && isCall(b)) {
        const pending = anonymousCalls.get(owner) ?? [];
        pending.push(id);
        anonymousCalls.set(owner, pending);
      } else if (b.type === "tool_result" && !operations.has(conversationToolId(owner, id))) {
        id = anonymousCalls.get(owner)?.shift() ?? id;
      }
      ids.set(index, id);
      const key = conversationToolId(owner, id);
      const operation = operations.get(key) ?? {};
      if (isCall(b)) operation.call = b;
      else {
        operation.result = b;
        const display = parseObject(message.tool_display);
        if (display.id === id) operation.display = display;
      }
      operations.set(key, operation);
    }
    return { message, group, turnId, owner, messageId, blocks, ids };
  });

  const items: ConversationItem[] = [];
  const pendingExecs = new Map<string, ToolStep>();
  for (const { message, group, turnId, owner, messageId, blocks, ids } of records) {
    const turn = byTurn.get(turnId);
    const base = { display_group_id: group, ...(turnId ? { turn_id: turnId } : {}),
      created_at: Math.round(Number(message.created_at ?? 0) * 1000), revision: turn?.revision ?? Number(message.projection_revision ?? 1) };
    const displayId = text(message.display_id) || group;
    const marker = parseObject(message.context_marker);
    if (marker.kind === "compaction") {
      items.push({ ...base, id: `compaction:${displayId}`, kind: "compaction",
        ...(typeof marker.compacted_count === "number" ? { compacted_count: marker.compacted_count } : {}) });
      continue;
    }
    if (message.source_reason === "turn_error") {
      items.push({ ...base, id: `error:${displayId}`, kind: "error", message: text(blocks[0]?.text) });
      continue;
    }
    if (message.role === "user" && !blocks.some(b => b.type === "tool_result")) {
      items.push(conversationUserItem(message, { ...base, id: displayId }, message.source_reason === "steering"));
      continue;
    }
    const status = message.stopReason === "error" || message.stopReason === "aborted" ? "error" : "completed";
    const hasCalls = blocks.some(isCall);
    for (const [index, block] of blocks.entries()) {
      const partIndex = message.source_reason === "assistant_partial" && typeof block.contentIndex === "number" ? block.contentIndex : index;
      const id = `${messageId}:${partIndex}`;
      if (isCall(block) || block.type === "tool_result") {
        const call = ids.get(index)!;
        const key = conversationToolId(owner, call);
        const operation = operations.get(key);
        if (!operation) continue;
        if (turnId && (!operation.call || !operation.result)) unpairedToolTurns.add(turnId);
        operations.delete(key);
        const result = operation.result;
        const name = text(operation.call?.name || result?.tool_name) || "tool";
        const view = views.get(key);
        const display = operation.display;
        const input = parseObject(operation.call?.arguments ?? operation.call?.input);
        const execId = name === "exec" && display?.status === "running" ? text(display.exec_id) : "";
        const completion = execId ? finished.get(`${key}:${execId}`) : undefined;
        const trackCommand = name === "wait" || (name === "exec" && !execId && (!display || display.status === "running"));
        const observation = trackCommand && result && !result.is_error ? commandObservation(result) : undefined;
        // Legacy transcripts may only have a later wait to confirm the process exit.
        const pending = name === "wait" && observation && text(input.exec_id) === observation.id
          ? pendingExecs.get(observation.id) : undefined;
        if (pending && observation && observation.status !== "running") {
          pending.status = observation.status;
          pending.duration_ms = observation.durationMs ?? pending.duration_ms;
          pendingExecs.delete(observation.id);
        }
        // A successful poll is complete even if the process is still running.
        // On older pages with no corresponding exec, retain failures on wait.
        const commandStatus = name === "exec" || (!pending && observation?.status === "error") ? observation?.status : undefined;
        const status = display?.status ?? resultStatus(result, commandStatus, turn, view);
        const tool = conversationToolStep(call, name, input,
          status === "error" || status === "running" ? status : "success", Number(display?.duration_ms ?? result?.duration_ms ?? 0),
          { content: display ? undefined : result?.content, ...(view ? { image_view: view } : {}) });
        // New events retain the bounded display output before model-context trimming.
        // Legacy events reconstruct it above from the original call and result.
        for (const key of ["result_block", "error_block"] as const) {
          const block = parseObject(display?.[key]);
          if ((block.language === "json" || block.language === "text") && typeof block.content === "string") {
            tool[key] = { language: block.language, content: block.content };
          }
        }
        if (name === "exec" && tool.status === "running") {
          if (completion) {
            tool.status = completion.status === "completed" ? "success" : "error";
            tool.duration_ms = completion.duration_ms;
            if (tool.status === "error" && !tool.error_block) {
              const exit = completion.exit_code === null ? "" : `\nexit_code: ${completion.exit_code}`;
              tool.error_block = { language: "text", content: `status: ${completion.status}${exit}` };
            }
          } else {
            const pendingId = execId || (observation?.status === "running" ? observation.id : undefined);
            if (pendingId) pendingExecs.set(pendingId, tool);
          }
        }
        items.push({ ...base, id: key, kind: "tool", call_id: call, tool });
      } else if (block.type === "thinking" || block.type === "redacted_thinking") {
        items.push({ ...base, id, kind: "thinking", text: String(block.thinking ?? ""),
          redacted_count: block.redacted || block.type === "redacted_thinking" ? 1 : 0, status });
      } else if (block.type === "text") {
        const value = String(block.text ?? "");
        items.push({ ...base, id, kind: "text", text: value, status,
          presentation: textPresentation(value, latest.get(owner) === message && !message.later_generation, hasCalls, message.stopReason, turn?.status) });
      }
    }
  }
  return { items, unpairedToolTurns };
}
