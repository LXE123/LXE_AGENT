import type { UsageSyncServiceOptions } from "./types";
import type { BatchSource } from "./batch";

export function media({ store }: UsageSyncServiceOptions): BatchSource {
  return {
    stream: "media", field: "events",
    load(cutoff, limit, owner) {
      const rows = store.exportMediaUsageBatch(cutoff, limit + 1, owner);
      return { rows: rows.slice(0, limit), more: rows.length > limit };
    },
    prepare: () => ({ envelope: JSON.stringify({ protocol_version: 1 }) }),
  };
}
