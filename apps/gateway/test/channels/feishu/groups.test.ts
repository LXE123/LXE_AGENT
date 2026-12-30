import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { JsonObject } from "@lxe/protocol";
import { FeishuGroups, joinedGroups } from "../../../src/channels/feishu/groups";

function directory(response: JsonObject) {
  return joinedGroups({ request: async () => response, upload: async () => { throw new Error("unused"); } });
}

test("a broken or incomplete group list cannot authorize a group", async () => {
  for (const data of [
    { has_more: false }, { items: [{}], has_more: false }, { items: [], has_more: true },
    { items: [], has_more: true, page_token: "same" }, { items: [], has_more: false, trigger_security_conf_limit: true },
  ]) await expect(directory({ code: 0, data })).rejects.toThrow();
});

test("a group list refresh persists new names without granting chats or undoing a concurrent revocation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lxe-grants-"));
  try {
    const path = join(dir, "groups.json");
    const groups = new FeishuGroups(path, () => directory({ code: 0, data: {
      items: [{ chat_id: "oc_1" }, { chat_id: "oc_2", name: "Old" }], has_more: false,
    } }));
    await groups.update("oc_1", true);
    await groups.update("oc_2", true);
    expect(groups.granted("oc_1")?.name).toBe("");
    const refresh = new FeishuGroups(path, async () => {
      await groups.update("oc_2", false);
      return directory({ code: 0, data: {
        items: ["oc_1", "oc_2", "oc_3"].map(chat_id => ({ chat_id, name: "New" })), has_more: false,
      } });
    });
    expect((await refresh.list()).error).toBe("");
    expect(groups.granted("oc_1")?.name).toBe("New");
    expect(groups.allows("oc_2")).toBeFalse();
    expect(groups.allows("oc_3")).toBeFalse();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unavailable group directory preserves revocation and reports the actual sanitized API error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lxe-grants-"));
  try {
    const path = join(dir, "groups.json");
    const groups = new FeishuGroups(path, () => directory({ code: 0, data: {
      items: [{ chat_id: "oc_1", name: "Ops" }, { chat_id: "oc_2", chat_mode: "p2p" },
        { chat_id: "oc_3", chat_status: "dissolved" }], has_more: false,
    } }));
    expect((await groups.list()).groups).toHaveLength(1);
    await groups.update("oc_1", true);
    const offline = new FeishuGroups(path, () => directory({ code: 99991672, msg: "denied token=test-value" }));
    const result = await offline.list();
    expect(offline.granted("oc_1")?.name).toBe("Ops");
    expect(result.groups).toEqual([{ chat_id: "oc_1", name: "Ops", enabled: true, joined: false }]);
    expect(result.error).toContain("99991672");
    expect(result.error).toContain("denied");
    expect(result.error).not.toContain("test-value");
    await expect(offline.update("oc_new", true)).rejects.toThrow("denied");
    await offline.update("oc_1", false);
    expect(groups.allows("oc_1")).toBeFalse();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
