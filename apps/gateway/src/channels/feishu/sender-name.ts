import { createLogger } from "@lxe/core";
import type { JsonObject } from "@lxe/protocol";
import type { FeishuMessageSnapshot } from "./inbound";
import type { FeishuMediaApi } from "./media";
import { feishuErrorFields, FeishuApiResponseError, parseFeishuEnvelope } from "./response";

const logger = createLogger("gateway.feishu");
const CACHE_LIMIT = 512;
const NAME_TTL_MS = 10 * 60_000;
const MISS_TTL_MS = 15_000;

type Sender = Pick<FeishuMessageSnapshot, "message_id" | "chat_id" | "sender_open_id">;

function displayName(data: JsonObject, snapshot: Sender): string {
  if (!Array.isArray(data.items)) return "";
  for (const item of data.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)
      || item.message_id !== snapshot.message_id || item.chat_id !== snapshot.chat_id) continue;
    const sender = item.sender;
    if (!sender || typeof sender !== "object" || Array.isArray(sender)
      || sender.sender_type !== "user" || sender.id_type !== "open_id"
      || sender.id !== snapshot.sender_open_id || typeof sender.sender_name !== "string") continue;
    // Keep untrusted display text on one line inside the source label.
    const name = sender.sender_name.replace(/[\u202a-\u202e\u2066-\u2069]/gu, "")
      .replace(/[\p{Cc}\s\[\]]+/gu, " ").trim();
    return Array.from(name).slice(0, 80).join("");
  }
  return "";
}

/** One resolver per bot connection. No directory lookup or persistent member list. */
export function groupSenderNames(api: Pick<FeishuMediaApi, "request">, timeoutMs = 1_500, now = Date.now) {
  const cache = new Map<string, { value: Promise<string>; expires: number }>();

  async function lookup(snapshot: Sender): Promise<string> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        api.request("GET", `/im/v1/messages/${encodeURIComponent(snapshot.message_id)}`, {
          query: { user_id_type: "open_id", with_sender_name: true }, signal: controller.signal,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Feishu sender name lookup timed out after ${timeoutMs}ms`));
            controller.abort();
          }, timeoutMs);
        }),
      ]);
      const { code, data, msg, logId } = parseFeishuEnvelope(response, "get_message_sender");
      if (code !== 0) throw new FeishuApiResponseError({
        apiCode: code, logId, operation: "get_message_sender", message: `Feishu get_message_sender (${code}): ${msg}`,
      });
      return displayName(data, snapshot);
    } catch (cause) {
      logger.warn("feishu_sender_name_lookup_failed", feishuErrorFields(cause));
      return "";
    } finally {
      clearTimeout(timer);
    }
  }

  return (snapshot: Sender): Promise<string> => {
    if (!snapshot.message_id || !snapshot.chat_id || !snapshot.sender_open_id) return Promise.resolve("");
    const key = JSON.stringify([snapshot.chat_id, snapshot.sender_open_id]);
    const cached = cache.get(key);
    if (cached && cached.expires > now()) return cached.value;
    cache.delete(key);
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    const entry = { value: lookup(snapshot), expires: Infinity };
    cache.set(key, entry);
    void entry.value.then(name => { entry.expires = now() + (name ? NAME_TTL_MS : MISS_TTL_MS); });
    return entry.value;
  };
}
