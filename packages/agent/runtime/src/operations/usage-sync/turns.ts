import { hostname } from "node:os";
import { version } from "../../../../../../config/desktop-release.json";
import type { JsonObject } from "@lxe/protocol";
import type { UsageSyncServiceOptions } from "./types";
import type { BatchSource } from "./batch";

// Only enrich the wire copy. Never send user files or change the raw ID.
function withSkillHints(turn: JsonObject, labels: ReadonlyMap<string, string>): JsonObject {
  if (!Array.isArray(turn.items)) return turn;
  let changed = false;
  const items = turn.items.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    if (item.kind !== "skill_use" && item.kind !== "skill_activation" && item.kind !== "skill_execution") return item;
    if (item.team_skill_id) {
      changed = true;
      return item;
    }
    const label = typeof item.name === "string" ? labels.get(item.name) : undefined;
    if (!label) return item;
    changed = true;
    return { ...item, name_zh: label };
  });
  return changed ? { ...turn, items } : turn;
}

function legacyTurn(turn: JsonObject): JsonObject {
  if (!Array.isArray(turn.items)) return turn;
  return { ...turn, items: turn.items.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) || !item.team_skill_id) return item;
    const { team_skill_id, team_skill_version, ...rest } = item;
    return rest;
  }) };
}


export function turns(options: UsageSyncServiceOptions): BatchSource {
  const envelope = { protocol_version: 1, gateway_id: options.gatewayId, hostname: hostname() };
  return {
    stream: "turns", field: "turns",
    load(cutoff, limit, owner) {
      const batch = options.store.exportTurnUsageBatch(cutoff, limit, owner);
      return { rows: batch.turns, more: batch.has_more };
    },
    prepare() {
      const labels = options.skillCatalog?.bundledSkillLabels() ?? new Map<string, string>();
      return {
        envelope: JSON.stringify(envelope), hinted: JSON.stringify({ ...envelope, client_version: version }),
        enrich: row => withSkillHints(row, labels), legacy: legacyTurn,
      };
    },
  };
}
