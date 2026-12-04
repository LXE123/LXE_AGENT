import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "@lxe/core";
import type { DesktopLoggingSinkStatus } from "@lxe/desktop-protocol";
import { DesktopLoggingManager } from "../src/main/logging";
import { DesktopConfigStore, readDesktopLoggingEnvironment } from "../src/main/config-store";
import { ensureStartupSecretsReady } from "../src/main/config-store/secrets-recovery";

const roots: string[] = [];
const managers: DesktopLoggingManager[] = [];

afterEach(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.close()));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("DesktopLoggingManager", () => {
  test("standalone preferences use only plaintext settings, including the legacy fallback", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-early-logging-"));
    roots.push(root);
    const directory = join(root, "config");
    mkdirSync(join(directory, "secrets.bin"), { recursive: true });
    const settings = join(directory, "settings.json");
    const read = () => readDesktopLoggingEnvironment(root);
    const standard = {
      LOCAL_LOGS_ENABLED: "1", LOCAL_LOG_RETENTION_DAYS: "7", LOG_LEVEL: "INFO", LOG_LEVELS: "",
      RUNTIME_LOG_LEVEL: "INFO", AGENT_SSE_WIRE_TRACE_ENABLED: "0", ZINIAO_DIAGNOSTIC_TRACE_ENABLED: "0", FEISHU_RAW_EVENT_DUMP_ENABLED: "0",
    };
    expect(read()).toEqual(standard);
    writeFileSync(join(directory, "desktop.json"), JSON.stringify({ logging: { profile: "off", retention_days: 3 } }));
    expect(read()).toEqual({ ...standard, LOCAL_LOGS_ENABLED: "0", LOCAL_LOG_RETENTION_DAYS: "3" });
    writeFileSync(settings, JSON.stringify({ logging: { profile: "diagnostic", retention_days: 14 } }));
    expect(read()).toEqual({ ...standard, LOCAL_LOG_RETENTION_DAYS: "14", LOG_LEVEL: "DEBUG", RUNTIME_LOG_LEVEL: "DEBUG",
      AGENT_SSE_WIRE_TRACE_ENABLED: "1", ZINIAO_DIAGNOSTIC_TRACE_ENABLED: "1", FEISHU_RAW_EVENT_DUMP_ENABLED: "1" });
    writeFileSync(settings, JSON.stringify({ logging: { profile: "standard", retention_days: 7 } }));
    const reads = spyOn(fs, "readFileSync");
    try {
      expect(read()).toEqual(standard);
      expect(reads.mock.calls.map(([path]) => path)).toEqual([settings]);
    } finally {
      reads.mockRestore();
    }
    writeFileSync(settings, "{");
    expect(read()).toEqual(standard);
    rmSync(settings);
    mkdirSync(settings);
    expect(read()).toEqual(standard);
  });

  test("a live store refreshes its logging profile without decrypting credentials", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-live-logging-"));
    roots.push(root);
    const storage = { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (buffer: Buffer) => buffer.toString() };
    const store = new DesktopConfigStore(root, join(root, "workspace"), storage);
    storage.decryptString = () => { throw new Error("Unexpected decryption"); };
    const path = join(root, "config/settings.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.logging = { profile: "diagnostic", retention_days: 30 };
    writeFileSync(path, JSON.stringify(config));
    expect(store.loggingEnvironment()).toEqual(readDesktopLoggingEnvironment(root));
    expect(store.loggingEnvironment().RUNTIME_LOG_LEVEL).toBe("DEBUG");
  });

  test("early logging captures preflight and startup failures with unreadable credentials", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-early-logging-"));
    roots.push(root);
    mkdirSync(join(root, "config/secrets.bin"), { recursive: true });
    const manager = new DesktopLoggingManager({ dataRoot: root, environment: () => readDesktopLoggingEnvironment(root) });
    managers.push(manager);
    const path = manager.configure().file_path;
    const logger = createLogger("desktop.main");
    const storage = { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (buffer: Buffer) => buffer.toString() };
    expect(await ensureStartupSecretsReady({
      dataRoot: root, safeStorage: storage, platform: "darwin", appVersion: "test", electronVersion: "test", packaged: false,
      llmConfigRoot: join(process.cwd(), "config/llm"), showMessageBox: async () => ({ response: 3 }),
      openDiagnostic: async () => { throw new Error("Unexpected diagnostic request"); },
    })).toEqual({ action: "exit" });
    expect(() => {
      try { new DesktopConfigStore(root, join(root, "workspace"), storage); }
      catch (error) {
        logger.error("desktop_startup_failed", { error });
        throw error;
      }
    }).toThrow();
    const content = readFileSync(path, "utf8");
    expect(content).toContain("desktop_secrets_preflight_failed");
    expect(content).toContain("desktop_startup_failed");
    expect(content).toContain("EISDIR");
  });

  test("uses an isolated desktop log and applies logging profile changes", () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-desktop-logging-"));
    roots.push(root);
    const statuses: DesktopLoggingSinkStatus[] = [];
    let profile: "standard" | "diagnostic" | "off" = "standard";
    const manager = new DesktopLoggingManager({
      dataRoot: root,
      environment: () => ({
        LOCAL_LOGS_ENABLED: profile === "off" ? "0" : "1",
        LOG_LEVEL: "ERROR",
        RUNTIME_LOG_LEVEL: profile === "diagnostic" ? "DEBUG" : "INFO",
      }),
      onStatusChange: (status) => statuses.push(status),
    });
    managers.push(manager);

    const active = manager.configure();
    expect(active).toMatchObject({
      local_file_enabled: true,
      console_level: "error",
      file_level: "info",
    });
    expect(active.file_path).toMatch(/logs[\\/]runtime[\\/]\d{8}[\\/]desktop\.log$/u);
    expect(active.file_path).not.toMatch(/var[\\/]var[\\/]/u);
    createLogger("gateway.desktop_test").debug("standard_filtered_record");
    createLogger("gateway.desktop_test").info("desktop_test_record");
    const activeContent = readFileSync(active.file_path, "utf8");
    expect(activeContent).toContain('"message":"logging_configured"');
    expect(activeContent).toContain('"message":"desktop_test_record"');
    expect(activeContent).not.toContain("standard_filtered_record");

    profile = "diagnostic";
    const diagnostic = manager.configure();
    expect(diagnostic.file_level).toBe("debug");
    createLogger("gateway.desktop_test").debug("diagnostic_record");
    const diagnosticContent = readFileSync(active.file_path, "utf8");
    expect(diagnosticContent).toContain('"message":"diagnostic_record"');

    profile = "off";
    const disabled = manager.configure();
    expect(disabled).toMatchObject({
      local_file_enabled: false,
      disabled_reason: "disabled_by_config",
    });
    createLogger("gateway.desktop_test").info("disabled_record");
    expect(readFileSync(active.file_path, "utf8")).toBe(diagnosticContent);
    expect(statuses.at(-1)).toEqual(disabled);
  });
});
