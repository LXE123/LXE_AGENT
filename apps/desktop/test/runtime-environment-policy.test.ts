import { describe, expect, test } from "bun:test";
import { agentRuntimeEnvironment, withoutRetiredAgentTraceEnvironment } from "../src/main/gateway/runtime-environment-policy";

describe("desktop runtime environment policy", () => {
  test.each(["device", "account:alice", "unattributed"])("keeps the %s usage owner independent of the bot", owner => {
    const source = {
      FEISHU_APP_ID: "cli_bot",
      feishu_app_secret: "fixture",
      FEISHU_TOOL_USE_MODE: "full",
      LXE_FEISHU_GATEWAY_ENABLED: "1",
      LXE_GATEWAY_ID: "inherited",
      LXE_USAGE_OWNER: owner,
      LXE_CLOUD_PROXY_URL: "http://127.0.0.1:1234",
    };
    expect(agentRuntimeEnvironment(source, "boot-one")).toEqual({
      LXE_GATEWAY_ID: "boot-one",
      LXE_USAGE_OWNER: owner,
      LXE_CLOUD_PROXY_URL: source.LXE_CLOUD_PROXY_URL,
    });
    expect(source.FEISHU_APP_ID).toBe("cli_bot");
    expect(agentRuntimeEnvironment({ ...source, FEISHU_APP_ID: "cli_other" }, "boot-two").LXE_GATEWAY_ID).toBe("boot-two");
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
