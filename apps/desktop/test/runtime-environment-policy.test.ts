import { describe, expect, test } from "bun:test";
import { gatewayChildEnvironments, withoutRetiredAgentTraceEnvironment } from "../src/main/gateway/runtime-environment-policy";

describe("desktop runtime environment policy", () => {
  test.each(["device", "account:alice", "unattributed"])("keeps the %s usage owner independent of the bot", owner => {
    const source = {
      FEISHU_APP_ID: "cli_bot",
      feishu_app_secret: "fixture",
      FEISHU_TOOL_USE_MODE: "full",
      Lxe_Feishu_Gateway_Enabled: "1",
      LXE_GATEWAY_ID: "inherited",
      LXE_USAGE_OWNER: owner,
      LXE_CLOUD_PROXY_URL: "http://127.0.0.1:1234",
      PATH: "managed-bin",
    };
    const { agentEnvironment, lxeskillEnvironment } = gatewayChildEnvironments(source, "boot-one");
    const shared = {
      LXE_USAGE_OWNER: owner,
      LXE_CLOUD_PROXY_URL: source.LXE_CLOUD_PROXY_URL,
      PATH: source.PATH,
    };
    expect(agentEnvironment).toEqual({ ...shared, LXE_GATEWAY_ID: "boot-one" });
    agentEnvironment.AGENT_ONLY_TOKEN = "added-after-setup";
    expect(lxeskillEnvironment).toEqual(shared);
    expect(source.FEISHU_APP_ID).toBe("cli_bot");
    expect(source.feishu_app_secret).toBe("fixture");
    expect(gatewayChildEnvironments({ ...source, FEISHU_APP_ID: "cli_other" }, "boot-two").agentEnvironment.LXE_GATEWAY_ID).toBe("boot-two");
  });

  test("removes retired agent trace variables without changing unrelated settings", () => {
    const source = {
      AGENT_STREAM_TRACE_ENABLED: "1",
      AGENT_STREAM_TRACE_DIR: "/tmp/legacy-agent-traces",
      AGENT_SSE_WIRE_TRACE_ENABLED: "1",
      KEEP: "value",
    };

    expect(withoutRetiredAgentTraceEnvironment(source)).toEqual({
      AGENT_SSE_WIRE_TRACE_ENABLED: "1",
      KEEP: "value",
    });
    expect(source.AGENT_STREAM_TRACE_ENABLED).toBe("1");
  });
});
