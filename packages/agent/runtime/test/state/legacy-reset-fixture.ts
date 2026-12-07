import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { parseTranscriptText } from "../../src/state/transcript";

/** Append the on-disk format written by older runtimes to an existing transcript. */
export function appendLegacyResetPatch(path: string, kind: "context_reset" | "memory_clear", deleteCount: number) {
  const previous = parseTranscriptText(readFileSync(path, "utf8")).at(-1);
  const patch = {
    id: randomUUID(), parent_id: previous?.id ?? null, ts: Date.now() / 1_000,
    kind: "context_patch", patch_kind: kind, start: 0, delete_count: deleteCount, insert_messages: [],
  };
  appendFileSync(path, JSON.stringify(patch) + "\n", "utf8");
}
