import { expect, test } from "bun:test";
import { sessionHandlers } from "../src/main/gateway/dashboard-handlers/sessions";
import type { DashboardHandlerContext } from "../src/main/gateway/dashboard-handlers/context";

test("a personal chat with a deleted key stops before admission even if the default is cloud", async () => {
  const sent: string[] = [];
  let source: "local" | "cloud" = "cloud";
  const context = {
    runtime: {
      dashboardCall: async (call: { operation: string; input: { session_id?: string } }) => {
        expect(call.operation).toBe("models.current");
        if (call.input.session_id === "personal" || (!call.input.session_id && source === "local")) {
          return { credential_source: "local", configured: false, disabled_reason: "missing API key" };
        }
        return { credential_source: "cloud", configured: true };
      },
    },
    parts: { conversations: { send: async (input: { text: string }) => { sent.push(input.text); return { state: "queued" }; } } },
  } as unknown as DashboardHandlerContext;
  const send = (text: string, session_id?: string) => sessionHandlers["sessions.send"]!({
    operation: "sessions.send", input: { text, ...(session_id ? { session_id } : {}) },
  }, context);
  await expect(send("blocked", "personal")).rejects.toThrow("个人密钥已删除或未配置");
  source = "local";
  await expect(send("new chat")).rejects.toThrow("模型设置中重新添加");
  await send("cloud session", "company");
  expect(sent).toEqual(["cloud session"]);
});
