import { describe, expect, test } from "bun:test";
import { resolveCloudDestinationUrl } from "../src/main/cloud/cloud-destinations";

const connectedInput = {
  configured: true,
  connection: "connected" as const,
  dataServerUrl: "http://10.88.0.1:8000",
  desktopFeatures: ["erp_dashboard"],
  isAdmin: true,
};

describe("cloud destination URLs", () => {
  test("maps every destination onto the configured server origin", () => {
    expect(resolveCloudDestinationUrl({
      ...connectedInput,
      destination: "agent_dashboard",
    })).toBe("http://10.88.0.1:8000/workbench?open=statistics");
    expect(resolveCloudDestinationUrl({
      ...connectedInput,
      dataServerUrl: "https://cloud.example/old/path/?source=settings#section",
      destination: "erp_dashboard",
    })).toBe("https://cloud.example/workbench?open=erp");
    expect(resolveCloudDestinationUrl({
      ...connectedInput,
      dataServerUrl: "https://admin:secret@cloud.example:9443/base",
      destination: "admin_dashboard",
    })).toBe("https://cloud.example:9443/workbench?open=admin");
  });

  test("requires a configured and connected cloud", () => {
    expect(() => resolveCloudDestinationUrl({
      ...connectedInput,
      configured: false,
      destination: "agent_dashboard",
    })).toThrow("尚未配置");
    expect(() => resolveCloudDestinationUrl({
      ...connectedInput,
      connection: "offline",
      destination: "erp_dashboard",
    })).toThrow("当前未连接");
  });

  test.each([
    ["agent_dashboard", "/workbench?open=statistics"], ["erp_dashboard", "/workbench?open=erp"], ["admin_dashboard", "/workbench?open=admin"],
  ] as const)("%s must be listed when the server supplies web destinations", (destination, path) => {
    const input = { ...connectedInput, desktopFeatures: ["*"], destination };
    expect(() => resolveCloudDestinationUrl({ ...input, allowedDestinations: [] }))
      .toThrow("该网页当前未在公网开放或当前账号没有访问权限");
    expect(resolveCloudDestinationUrl({ ...input, allowedDestinations: [destination] })).toBe(input.dataServerUrl + path);
    expect(resolveCloudDestinationUrl({ ...input, allowedDestinations: undefined })).toBe(input.dataServerUrl + path);
  });

  test("uses the server-granted desktop feature for ERP access", () => {
    expect(resolveCloudDestinationUrl({
      ...connectedInput,
      destination: "erp_dashboard",
    })).toBe("http://10.88.0.1:8000/workbench?open=erp");
    expect(() => resolveCloudDestinationUrl({
      ...connectedInput,
      desktopFeatures: [],
      destination: "erp_dashboard",
      allowedDestinations: ["erp_dashboard"],
    })).toThrow("没有 FBA ERP 访问权限");
    expect(resolveCloudDestinationUrl({
      ...connectedInput,
      desktopFeatures: ["*"],
      destination: "erp_dashboard",
    })).toBe("http://10.88.0.1:8000/workbench?open=erp");
  });

  test.each([
    ["agent_dashboard", "/workbench?open=statistics", "只有管理员可以打开 Agent 数据看板"],
    ["admin_dashboard", "/workbench?open=admin", "只有管理员可以打开云端管理后台"],
  ] as const)("%s keeps the admin requirement without explicit account destinations", (destination, path, error) => {
    for (const dataServerUrl of [connectedInput.dataServerUrl, "https://www.leixiuer.com"]) {
      const input = { ...connectedInput, dataServerUrl, destination };
      const wildcard = { configured: true, connection: input.connection, dataServerUrl, destination, desktopFeatures: ["*"] };
      expect(() => resolveCloudDestinationUrl(wildcard)).toThrow(error);
      const member = { ...wildcard, isAdmin: false, allowedDestinations: [destination] };
      if (destination === "agent_dashboard") {
        expect(resolveCloudDestinationUrl(member)).toBe(dataServerUrl + path);
      } else {
        expect(() => resolveCloudDestinationUrl(member)).toThrow(error);
      }
      expect(resolveCloudDestinationUrl({ ...input, desktopFeatures: [] })).toBe(dataServerUrl + path);
    }
  });

  test("opens the public ERP page for a member without forwarding URL credentials", () => {
    expect(resolveCloudDestinationUrl({ ...connectedInput, destination: "erp_dashboard", isAdmin: false,
      dataServerUrl: "https://user:password@www.leixiuer.com/old?token=secret#handoff=secret" }))
      .toBe("https://www.leixiuer.com/workbench?open=erp");
  });

  test("rejects malformed and non-web server addresses", () => {
    expect(() => resolveCloudDestinationUrl({
      ...connectedInput,
      dataServerUrl: "not a url",
      destination: "agent_dashboard",
    })).toThrow("地址无效");
    expect(() => resolveCloudDestinationUrl({
      ...connectedInput,
      dataServerUrl: "file:///etc/passwd",
      destination: "admin_dashboard",
    })).toThrow("协议不受支持");
  });
});
