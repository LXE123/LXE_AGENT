import { describe, expect, test } from "bun:test";
import {
  conversationFileDialogOptions,
  validateDraftImagePreviewVariant,
  validateCloudActivationInput,
  validateCloudDestination,
  validateDashboardRpcCall,
  validateDesktopAppearance,
  validateEnrollmentId,
  validateLocalModelCredentialInput,
  validateModelProvider,
  validateSetupInput,
  validateSyntheticPerformerId,
  validateSyntheticPerformerSourceKind,
  validateSyntheticPerformerTaskInput,
} from "../src/main/ipc-validation";

describe("desktop IPC validation", () => {
  test("applies field restrictions to the native file picker and preserves the chat defaults", () => {
    const multi = { properties: ["openFile", "multiSelections"] };
    expect(conversationFileDialogOptions()).toEqual(multi);
    expect(conversationFileDialogOptions({ multiple: true, extensions: [] })).toEqual(multi);
    expect(conversationFileDialogOptions({ multiple: false, extensions: ["xlsx"] })).toEqual({
      properties: ["openFile"], filters: [{ name: "支持的文件", extensions: ["xlsx"] }],
    });
    const extensions = Array.from({ length: 20 }, (_, i) => `ext${i}`);
    expect(conversationFileDialogOptions({ extensions })).toEqual({
      ...multi, filters: [{ name: "支持的文件", extensions }],
    });
  });

  test("rejects malformed file picker options before opening the dialog", () => {
    for (const invalid of [null, [], false, "xlsx", new Date(), { filters: [] }, { multiple: "false" },
      { multiple: undefined }, { extensions: "xlsx" }, { extensions: Array(21).fill("txt") }]) {
      expect(() => conversationFileDialogOptions(invalid)).toThrow();
    }
    for (const extension of ["", ".xlsx", "XLSX", "*", "a/b", "a b", 42, null]) {
      expect(() => conversationFileDialogOptions({ extensions: ["csv", extension] })).toThrow("extension");
    }
    expect(() => conversationFileDialogOptions({ extensions: Array(1) })).toThrow("extension");
  });

  test("validates custom MCP services before forwarding to the agent", () => {
    const parse = (input: unknown) => validateDashboardRpcCall({ operation: "mcp.servers.add", input });
    const local = { name: "docs", transport: "stdio", command: "node", args: ["with spaces", ""], env: { KEY: " a " } };
    expect(parse(local).input).toEqual(local);
    const remote = { name: "remote", transport: "streamable-http", url: "https://example.com/mcp", bearer_token_env_var: "TOKEN" };
    expect(parse(remote).input).toEqual(remote);
    for (const invalid of [{ ...local, args: [3] }, { ...local, url: remote.url }, { ...local, name: "../docs" },
      { ...remote, url: "file:///tmp/test" }, { ...remote, env_headers: { Authorization: "BAD" } },
      { ...remote, headers: { Foo: "one\r\ntwo" } }, { ...remote, env_headers: { A: "bad name" } }]) {
      expect(() => parse(invalid)).toThrow();
    }
    expect(() => validateDashboardRpcCall({ operation: "mcp.servers.login", input: { name: "remote" } }))
      .toThrow("unsupported Dashboard RPC operation: mcp.servers.login");
  });

  test("accepts system, light and dark desktop appearances", () => {
    expect(validateDesktopAppearance("light")).toBe("light");
    expect(validateDesktopAppearance("dark")).toBe("dark");
    expect(validateDesktopAppearance("system")).toBe("system");
    expect(() => validateDesktopAppearance({ theme: "dark" })).toThrow("unsupported");
  });

  test("accepts only the fixed cloud destinations", () => {
    expect(validateCloudDestination("agent_dashboard")).toBe("agent_dashboard");
    expect(validateCloudDestination("erp_dashboard")).toBe("erp_dashboard");
    expect(validateCloudDestination("admin_dashboard")).toBe("admin_dashboard");
    expect(() => validateCloudDestination("https://attacker.example")).toThrow("unsupported");
    expect(() => validateCloudDestination("docs")).toThrow("unsupported");
    expect(() => validateCloudDestination({ destination: "erp_dashboard" })).toThrow("unsupported");
  });

  test("validates the synthetic performer task boundary", () => {
    expect(validateSyntheticPerformerSourceKind("files")).toBe("files");
    expect(validateSyntheticPerformerSourceKind("folder")).toBe("folder");
    expect(() => validateSyntheticPerformerSourceKind("path")).toThrow("unsupported");
    expect(validateSyntheticPerformerId("task-123")).toBe("task-123");
    expect(() => validateSyntheticPerformerId("../task")).toThrow("invalid");
    expect(validateSyntheticPerformerTaskInput({
      action: "scan",
      selection_id: "selection-1",
      recursive: false,
    })).toEqual({ action: "scan", selection_id: "selection-1", recursive: false });
    expect(validateSyntheticPerformerTaskInput({
      action: "apply",
      selection_id: "selection-1",
      output_id: "output-1",
      recursive: true,
    })).toEqual({
      action: "apply",
      selection_id: "selection-1",
      output_id: "output-1",
      recursive: true,
    });
    expect(() => validateSyntheticPerformerTaskInput({
      action: "apply",
      selection_id: "selection-1",
      recursive: true,
    })).toThrow("identifier");
  });
  test("accepts only opaque enrollment ids and bounded passwords", () => {
    expect(validateCloudActivationInput({
      enrollment_id: "enroll-123",
      password: " ABCD-EFGH-JKLM-NPQR ",
    })).toEqual({ enrollment_id: "enroll-123", password: "ABCD-EFGH-JKLM-NPQR" });
    expect(() => validateCloudActivationInput({ enrollment_id: "../bad", password: "A".repeat(20) }))
      .toThrow("invalid");
    expect(() => validateCloudActivationInput({ enrollment_id: "valid", password: "short" }))
      .toThrow("invalid");
  });
  test("accepts only opaque bounded enrollment ids", () => {
    expect(validateEnrollmentId(" 39b01a67-1835-48d4-b83f-74e9400c203b "))
      .toBe("39b01a67-1835-48d4-b83f-74e9400c203b");
    expect(() => validateEnrollmentId("../desktop.json")).toThrow("invalid");
    expect(() => validateEnrollmentId(42)).toThrow("must be a string");
    expect(() => validateEnrollmentId("a".repeat(129))).toThrow("too long");
  });

  test("allows and normalizes the typed Dashboard RPC surface", () => {
    expect(validateDashboardRpcCall({
      operation: "sessions.list",
      input: { query: " order ", limit: 6 },
    })).toEqual({
      operation: "sessions.list",
      input: { query: "order", limit: 6, offset: 0 },
    });
    expect(validateDashboardRpcCall({
      operation: "models.thinking.update",
      input: { level: "high" },
    })).toEqual({ operation: "models.thinking.update", input: { level: "high" } });
    expect(validateDashboardRpcCall({
      operation: "sessions.workspace.reload",
      input: { session_id: "session-one" },
    })).toEqual({ operation: "sessions.workspace.reload", input: { session_id: "session-one" } });
  });

  test("rejects unknown operations and malformed inputs", () => {
    expect(() => validateDashboardRpcCall({ operation: "sessions.search", input: {} }))
      .toThrow("unsupported Dashboard RPC operation");
    expect(() => validateDashboardRpcCall({ operation: "models.update", input: [] }))
      .toThrow("input must be an object");
    expect(() => validateDashboardRpcCall({ operation: "models.update", input: { provider: 42 } }))
      .toThrow("provider must be a string");
    expect(() => validateDashboardRpcCall({ operation: "mcp.servers.update", input: { name: "inventory" } }))
      .toThrow("enabled must be a boolean");
  });

  test("accepts only bounded setup fields", () => {
    for (const webdriver_path of [undefined, "", "   "]) {
      expect(validateSetupInput({
        workspace_root: "C:\\workspace",
        ziniao: { action: "save", app_version: "v6", webdriver_path },
      }).ziniao).toMatchObject({ webdriver_path: "" });
    }
    expect(validateSetupInput({
      workspace_root: " C:\\workspace ",
      ziniao: {
        action: "save",
        company: " LXE ",
        username: " user ",
        password: " password ",
        app_version: "v6",
        app_path: " C:\\Ziniao.exe ",
        webdriver_path: " C:\\drivers ",
      },
      logging: { profile: "standard", retention_days: 7 },
    })).toEqual({
      workspace_root: "C:\\workspace",
      ziniao: {
        action: "save",
        company: "LXE",
        username: "user",
        password: "password",
        app_version: "v6",
        app_path: "C:\\Ziniao.exe",
        webdriver_path: "C:\\drivers",
      },
      logging: { profile: "standard", retention_days: 7 },
    });
    expect(() => validateSetupInput({ workspace_root: "" }))
      .toThrow("Workspace is required");
    expect(() => validateSetupInput({
      workspace_root: "C:\\workspace",
      ziniao: { action: "save", app_version: "v7" },
    })).toThrow("Ziniao app version is unsupported");
    expect(() => validateSetupInput({
      workspace_root: "C:\\workspace",
      logging: { profile: "verbose", retention_days: 7 },
    })).toThrow("Log profile is unsupported");
  });

  test("validates local model credentials independently from setup", () => {
    expect(validateModelProvider("kimi_coding")).toBe("kimi_coding");
    expect(validateModelProvider("glm")).toBe("glm");
    expect(validateModelProvider("other")).toBe("other");
    expect(() => validateModelProvider("not a provider")).toThrow("Model provider is invalid");
    expect(validateLocalModelCredentialInput({ provider: "deepseek", api_key: " key " }))
      .toEqual({ provider: "deepseek", api_key: "key" });
    expect(() => validateLocalModelCredentialInput({ provider: "deepseek", api_key: "" }))
      .toThrow("required");
  });
});


test("draft image previews default to expanded and reject unsupported variants", () => {
  expect(validateDraftImagePreviewVariant(undefined)).toBe("expanded");
  expect(validateDraftImagePreviewVariant("thumbnail")).toBe("thumbnail");
  expect(validateDraftImagePreviewVariant("expanded")).toBe("expanded");
  for (const invalid of [null, "original", { path: "/tmp/image.png" }]) {
    expect(() => validateDraftImagePreviewVariant(invalid)).toThrow("variant must be");
  }
});

test("Shangman IPC accepts credentials without a production switch and bounds secrets", () => {
  const input = { workspace_root: "/workspace", shangman: { action: "save", tenant_id: "tenant", username: "user", password: "secret" } };
  expect(validateSetupInput(input).shangman).toEqual(input.shangman);
  expect(() => validateSetupInput({ ...input, shangman: { ...input.shangman, password: "x".repeat(16385) } })).toThrow();
  expect(validateSetupInput({ workspace_root: "/workspace", shangman: { action: "clear" } }).shangman).toEqual({ action: "clear" });
});

test("Yacang IPC accepts only public account setup and bounds passwords", () => {
  const input = { workspace_root: "/workspace", yacang: { action: "save", mobile: "phone", password: "secret" } };
  expect(validateSetupInput(input).yacang).toEqual(input.yacang);
  expect(() => validateSetupInput({ ...input, yacang: { ...input.yacang, password: "x".repeat(16385) } })).toThrow();
  expect(validateSetupInput({ workspace_root: "/workspace", yacang: { action: "clear" } }).yacang).toEqual({ action: "clear" });
});

test("Mabang TMS IPC accepts only public account setup and bounds passwords", () => {
  const input = { workspace_root: "/workspace", mabangTms: { action: "save", account: "phone", password: "secret" } };
  expect(validateSetupInput(input).mabangTms).toEqual(input.mabangTms);
  expect(() => validateSetupInput({ ...input, mabangTms: { ...input.mabangTms, password: "x".repeat(16385) } })).toThrow();
  expect(validateSetupInput({ workspace_root: "/workspace", mabangTms: { action: "clear" } }).mabangTms).toEqual({ action: "clear" });
});
