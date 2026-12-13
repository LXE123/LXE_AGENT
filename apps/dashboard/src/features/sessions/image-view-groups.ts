import { toolImageView, turnKey } from "./conversation";
import type { ConversationRow } from "./presentation";

export function rowImageView(row: ConversationRow) {
  return row.kind === "tool" && row.item?.kind === "tool" ? toolImageView(row.item.tool) : undefined;
}

/** Group only adjacent successful reads after live/history reconciliation. */
export function groupImageViewRows(rows: readonly ConversationRow[]): ConversationRow[] {
  const result: ConversationRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const view = rowImageView(row);
    if (!view) { result.push(row); continue; }
    const owner = turnKey(row);
    const identity = JSON.stringify([owner, view.view_id]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const previous = result.at(-1);
    if (previous?.kind === "image_views" && turnKey(previous) === owner) {
      previous.imageRows!.push(row);
    } else {
      // Keep the first read's key when it finishes, so an open row or batch stays open.
      result.push({ ...row, kind: "image_views", imageRows: [row] });
    }
  }
  return result;
}
