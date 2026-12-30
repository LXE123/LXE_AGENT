import { expect, test } from "bun:test";
import type { JsonObject } from "@lxe/protocol";
import { groupSenderNames } from "../../../src/channels/feishu/sender-name";

const first = { message_id: "om_first", sender_open_id: "ou_1", chat_id: "oc_1" };
const item = {
  message_id: first.message_id, chat_id: first.chat_id,
  sender: { id_type: "open_id", id: first.sender_open_id, sender_type: "user", sender_name: "林小雨" },
};
const ok = (...items: JsonObject[]): JsonObject => ({ code: 0, data: { items } });

test("only the matching message, group and user can supply a display name", async () => {
  for (const bad of [
    { ...item, message_id: "om_other" }, { ...item, chat_id: "oc_other" },
    ...[{ id: "ou_other" }, { id_type: "union_id" }, { sender_type: "app" },
      { sender_name: " " }, { sender_name: 123 }].map(change => ({ ...item, sender: { ...item.sender, ...change } })),
    { ...item, sender: { id: first.sender_open_id, id_type: "open_id", sender_type: "user" } },
  ]) {
    const lookup = groupSenderNames({ request: async () => ok(bad) });
    expect(await lookup(first)).toBe("");
  }
  const lookup = groupSenderNames({ request: async () => ok({ ...item, message_id: "om_other" }, {
    ...item, sender: { ...item.sender, sender_name: "  林] \n[晓\u202e雨  " },
  }) });
  expect(await lookup(first)).toBe("林 晓雨");
});

test("names are short lived and shared only within one bot, group and sender", async () => {
  let time = 0;
  let requests = 0;
  const api = { request: async () => { requests++; return ok(item); } };
  const lookup = groupSenderNames(api, 100, () => time);
  expect(await Promise.all([lookup(first), lookup({ ...first, message_id: "om_second" })])).toEqual(["林小雨", "林小雨"]);
  expect(await lookup(first)).toBe("林小雨");
  expect(requests).toBe(1);
  expect(await lookup({ ...first, chat_id: "oc_other" })).toBe("");
  expect(await lookup({ ...first, sender_open_id: "ou_other" })).toBe("");
  expect(await groupSenderNames(api)(first)).toBe("林小雨");
  expect(requests).toBe(4);
  time += 600_001;
  await lookup(first);
  expect(requests).toBe(5);
});

test("timeout and API errors fall back, coalesce misses, then allow the next message to retry", async () => {
  let time = 0;
  let attempts = 0;
  let aborted = false;
  const lookup = groupSenderNames({
    request: async (_method, _path, options) => {
      attempts++;
      if (attempts === 1) return new Promise<JsonObject>(() => {
        options?.signal?.addEventListener("abort", () => { aborted = true; });
      });
      if (attempts === 2) throw new Error("fixture offline");
      if (attempts === 3) return { code: 99991672, msg: "fixture permission denied" };
      return ok(item);
    },
  }, 10, () => time);
  expect(await lookup(first)).toBe("");
  expect(aborted).toBeTrue();
  expect(await lookup(first)).toBe("");
  expect(attempts).toBe(1);
  for (const name of ["", "", "林小雨"]) {
    time += 15_001;
    expect(await lookup(first)).toBe(name);
  }
});
