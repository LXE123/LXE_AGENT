import { toolImageView, turnKey } from "./conversation";
import type { ConversationRow } from "./presentation";

export type ImageView = NonNullable<ReturnType<typeof toolImageView>>;
export type ImageSelection = { views: readonly ImageView[]; index: number };

export function rowImageView(row: ConversationRow) {
  return row.kind === "tool" && row.item?.kind === "tool" ? toolImageView(row.item.tool) : undefined;
}

/** Live and saved copies share a view ID. Different reads can have identical filenames. */
export function deduplicateImageReads(rows: readonly ConversationRow[]) {
  const seen = new Set<string>();
  return rows.filter(row => {
    const view = rowImageView(row);
    if (!view) return true;
    const identity = JSON.stringify([turnKey(row), view.view_id]);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}
