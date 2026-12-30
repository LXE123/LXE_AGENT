import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FeishuMediaApi } from "./media";
import { FeishuApiResponseError, parseFeishuEnvelope, safeFeishuMessage } from "./response";

interface Group { chat_id: string; name: string }

function group(value: unknown): Group {
  if (!value || typeof value !== "object" || !("chat_id" in value)
    || typeof value.chat_id !== "string" || !value.chat_id.trim()) {
    throw new Error("Invalid Feishu group: missing chat_id");
  }
  return { chat_id: value.chat_id.trim(), name: "name" in value && typeof value.name === "string" ? value.name : "" };
}

/** Discover groups as the configured bot. Never request a member directory. */
export async function joinedGroups(api: FeishuMediaApi): Promise<Map<string, Group>> {
  const groups = new Map<string, Group>();
  const seen = new Set<string>();
  let token = "";
  for (;;) {
    const result = await api.request("GET", "/im/v1/chats", {
      query: { page_size: "100", ...(token ? { page_token: token } : {}) },
    });
    const { code, msg, data, logId } = parseFeishuEnvelope(result, "list_chats");
    if (code !== 0) throw new FeishuApiResponseError({
      apiCode: code, logId, operation: "list_chats", message: `Feishu list_chats (${code}): ${msg}`,
    });
    if (data.trigger_security_conf_limit === true) throw new Error("Feishu list_chats: trigger_security_conf_limit=true");
    if (!Array.isArray(data.items) || typeof data.has_more !== "boolean") {
      throw new Error("Malformed Feishu list_chats: expected items and has_more");
    }
    for (const item of data.items) {
      if (item && typeof item === "object" && !Array.isArray(item)
        && (item.chat_mode === "p2p" || (item.chat_status && item.chat_status !== "normal"))) continue;
      const chat = group(item);
      groups.set(chat.chat_id, chat);
    }
    if (!data.has_more) return groups;
    token = typeof data.page_token === "string" ? data.page_token.trim() : "";
    if (!token || seen.has(token)) throw new Error("Invalid Feishu list_chats page_token");
    seen.add(token);
  }
}

/** Only explicit grants persist. A directory failure must never prevent revocation. */
export class FeishuGroups {
  constructor(
    private readonly path: string,
    private readonly discover: () => Promise<Map<string, Group>>,
    private readonly onRevoked?: (chatId: string) => void,
  ) {}

  private grants(): Map<string, Group> {
    let raw: string;
    try {
      raw = readFileSync(this.path, "utf8");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return new Map();
      throw error;
    }
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) throw new Error("Invalid Feishu group grants");
    return new Map(entries.map(group).map(item => [item.chat_id, item]));
  }

  granted(chatId: string): Group | undefined {
    return chatId ? this.grants().get(chatId) : undefined;
  }

  allows(chatId: string): boolean {
    return this.granted(chatId) !== undefined;
  }

  async list() {
    let joined = new Map<string, Group>();
    let error = "";
    try {
      joined = await this.discover();
    } catch (cause) {
      error = safeFeishuMessage(cause instanceof Error ? cause.message : cause);
    }
    const saved = this.grants();
    // Reconcile names only for grants that still exist after the network call.
    let renamed = false;
    for (const [id, grant] of saved) {
      const current = joined.get(id);
      if (current && current.name !== grant.name) {
        grant.name = current.name;
        renamed = true;
      }
    }
    if (renamed) {
      try {
        this.save(saved);
      } catch (cause) {
        error = safeFeishuMessage(cause instanceof Error ? cause.message : cause);
      }
    }
    const groups = [...new Map([...saved, ...joined]).values()].map(item => ({
      ...item, enabled: saved.has(item.chat_id), joined: joined.has(item.chat_id),
    }));
    return { groups, error };
  }

  async update(chatId: string, enabled: boolean): Promise<void> {
    const item = enabled ? (await this.discover()).get(chatId) : undefined;
    if (enabled && !item) throw new Error("团队助手不在该群，请刷新群列表");
    // Read after the network call so concurrent changes to other groups are preserved.
    const saved = this.grants();
    if (item) saved.set(chatId, item);
    else saved.delete(chatId);
    this.save(saved);
    if (!enabled) this.onRevoked?.(chatId);
  }

  private save(saved: Map<string, Group>): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const temporary = this.path + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(temporary, JSON.stringify([...saved.values()]) + "\n", { mode: 0o600 });
      renameSync(temporary, this.path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
