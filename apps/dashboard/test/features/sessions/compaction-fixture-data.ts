import type { ConversationItem } from "../../../src/api/payloads";
import { answer, user, liveTurn, stream } from "./conversation-fixture";

export const contentMessage = (id: string, text: string, at = 1) => {
  const fields = { display_group_id: "g:" + id, created_at: at * 1000 };
  return id === "user" ? user(id, text, fields) : answer(id + ":0", text, { ...fields, presentation: id === "a" ? "process" : "final" });
};
export const compactionMessage = (id = "compact", compacted_count = 255): Extract<ConversationItem, {kind: "compaction"}> => ({
  id: "compaction:" + id, kind: "compaction", display_group_id: "g:" + id, created_at: 2000, revision: 1, compacted_count,
});
export const turnCompaction = (id = "compact") => ({ ...compactionMessage(id), turn_id: "turn" });
export const compactionHistory = () => [contentMessage("user", "继续整理当前任务"), contentMessage("a", "内容 A：已完成前半部分检查。"), turnCompaction()];
export const compactionLive = (seq = 1) => {
  const items = [contentMessage("a", "内容 A：已完成前半部分检查。"),
    answer("b:0", `内容 B：压缩后继续生成，已完成 ${seq} 项检查。`, { status: "streaming", revision: seq + 1 })];
  return liveTurn(items, { text: "继续整理当前任务", stream: stream(items, { seq }) });
};
