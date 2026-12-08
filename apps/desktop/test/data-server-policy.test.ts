import { describe, expect, test } from "bun:test";
import {
  resolveDataServerRuntimeEnvironment,
  withoutDataServerEnvironment,
} from "../src/main/cloud/data-server-policy";

describe("desktop data server policy", () => {
  test("uses only scoped desktop configuration in source development and Preview", () => {
    const sourceEnvironment = {
      LXE_DATA_SERVER_ENABLED: "1",
      LXE_DATA_SERVER_URL: "http://127.0.0.1:18000",
      LXE_DATA_SERVER_API_KEY: "source-secret",
      LXE_ERP_API_KEY: "source-erp-secret",
      LXE_DATA_SERVER_LOCAL_FALLBACK_ENABLED: "1",
      LXE_DATA_SERVER_FALLBACK_URL: "http://127.0.0.1:18001",
      LXE_DATA_SERVER_FALLBACK_API_KEY: "fallback-secret",
    };
    const environment = resolveDataServerRuntimeEnvironment({
      packaged: false,
      sourceEnvironment,
      managedEnvironment: {
        LXE_DATA_SERVER_ENABLED: "0",
        LXE_DATA_SERVER_URL: "",
        LXE_DATA_SERVER_API_KEY: "managed-secret",
        LXE_ERP_API_KEY: "managed-erp-secret",
      },
    });

    expect(environment).toEqual({
      LXE_DATA_SERVER_ENABLED: "0", LXE_DATA_SERVER_URL: "",
    });
    expect(JSON.stringify(environment)).not.toContain("source-secret");
  });

  test("uses only managed data server values for packaged builds", () => {
    const environment = resolveDataServerRuntimeEnvironment({
      packaged: true,
      sourceEnvironment: {
        LXE_DATA_SERVER_ENABLED: "1",
        LXE_DATA_SERVER_URL: "http://source.example",
        LXE_DATA_SERVER_API_KEY: "source-secret",
        LXE_ERP_API_KEY: "source-erp-secret",

        LXE_DATA_SERVER_LOCAL_FALLBACK_ENABLED: "1",
        LXE_DATA_SERVER_FALLBACK_URL: "http://127.0.0.1:8000",
        LXE_DATA_SERVER_FALLBACK_API_KEY: "fallback-secret",
      },
      managedEnvironment: {
        LXE_DATA_SERVER_ENABLED: "1",
        LXE_DATA_SERVER_URL: "http://10.88.0.1:8000",
        LXE_DATA_SERVER_API_KEY: "managed-secret",
        LXE_ERP_API_KEY: "managed-erp-secret",
      },
    });

    expect(environment).toEqual({
      LXE_DATA_SERVER_ENABLED: "1",
      LXE_DATA_SERVER_URL: "http://10.88.0.1:8000",
    });
    expect(JSON.stringify(environment)).not.toContain("source-secret");
    expect(JSON.stringify(environment)).not.toContain("source-erp-secret");
    expect(JSON.stringify(environment)).not.toContain("fallback-secret");
  });

  test("removes every inherited data server key before mode-specific values are applied", () => {
    expect(withoutDataServerEnvironment({
      AGENT_LLM_PROVIDER: "kimi_coding",
      LXE_DATA_SERVER_ENABLED: "1",
      LXE_DATA_SERVER_FUTURE_SECRET: "must-not-pass-through",
      LXE_DATA_SERVER_MACHINE_ID_PATH: "/untrusted/machine.json",
      LXE_ERP_API_KEY: "untrusted-erp-secret",
    })).toEqual({ AGENT_LLM_PROVIDER: "kimi_coding" });
  });
});

test("only the desktop-provided loopback proxy environment reaches runtime children", () => {
  const proxy = {LXE_CLOUD_PROXY_URL:"http://127.0.0.1:1111",LXE_CLOUD_PROXY_TOKEN:"fixture",LXE_CLOUD_PROXY_UPSTREAM:"https://company.test",LXE_USAGE_OWNER:"account:first"};
  expect(withoutDataServerEnvironment({...proxy,LXE_CLOUD_PROXY_FUTURE:"unused",lxe_cloud_proxy_token:"old",LANG:"en"})).toEqual({LANG:"en"});
  expect(resolveDataServerRuntimeEnvironment({packaged:true,sourceEnvironment:proxy,managedEnvironment:{}})).toEqual({});
  expect(resolveDataServerRuntimeEnvironment({packaged:true,sourceEnvironment:{},managedEnvironment:proxy})).toEqual(proxy);
});
