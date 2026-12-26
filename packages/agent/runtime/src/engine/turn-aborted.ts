import type { RuntimeConversationMessage } from "./types";

const TURN_ABORTED_CONTENT = "<turn_aborted>\nThe user interrupted the previous turn. A tool or command may have run partially. Check its current state before continuing.\n</turn_aborted>";

/** Runtime-owned context; its transcript reason keeps it out of desktop conversation rows. */
export function turnAbortedMessage(): RuntimeConversationMessage {
  return {
    role: "user",
    runtimeContextKind: "turn_aborted",
    content: TURN_ABORTED_CONTENT,
  };
}
