import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { MessageBoxOptions } from "electron";
import { createLogger, loadLlmProviderCatalog } from "@lxe/core";
import { parseSecrets } from "./model";
import {
  decryptDesktopSecretsBuffer, DesktopConfigRepository, DesktopSettingsLockedError, PENDING_SECRETS_RESET_FILE, requireSafeStorage,
  type DesktopConfigFileIo, type SafeStoragePort,
} from "./repository";
import {
  collectSecretsRecoveryDiagnostic, persistSecretsDiagnostic, recoveryErrorMessage,
  type DiagnosticOptions, type SecretsDiagnostic,
} from "./secrets-diagnostic";

export { collectSecretsRecoveryDiagnostic } from "./secrets-diagnostic";

const logger = createLogger("desktop.secrets");
type ProbeStage = "safe_storage_unavailable" | "read_file" | "decrypt" | "parse_json" | "parse_schema";
export type SecretsProbeFailure = { ok: false; stage: ProbeStage; error: unknown; redactedMessage?: string };
type SecretsProbe = SecretsProbeFailure | { ok: true; status: "missing" | "readable" };

export function probeDesktopSecrets(dataRoot: string, storage: SafeStoragePort): SecretsProbe {
  const path = join(dataRoot, "config", "secrets.bin");
  let stage: ProbeStage = "read_file";
  let encrypted: Buffer | undefined;
  try {
    statSync(path);
    stage = "safe_storage_unavailable";
    requireSafeStorage(storage);
    stage = "read_file";
    encrypted = readFileSync(path);
    stage = "decrypt";
    const plaintext = decryptDesktopSecretsBuffer(storage, encrypted);
    stage = "parse_json";
    const parsed: unknown = JSON.parse(plaintext);
    stage = "parse_schema";
    parseSecrets(parsed);
    return { ok: true, status: "readable" };
  } catch (error) {
    if (stage === "read_file" && (error as NodeJS.ErrnoException)?.code === "ENOENT") return { ok: true, status: "missing" };
    if (stage === "decrypt") {
      const redactedMessage = recoveryErrorMessage(error, encrypted);
      if (!(error instanceof Error) || redactedMessage !== error.message) return { ok: false, stage, error, redactedMessage };
    }
    return { ok: false, stage, error };
  }
}

interface RecoveryOptions extends DiagnosticOptions {
  llmConfigRoot: string;
  fileIo?: DesktopConfigFileIo;
  showMessageBox(options: MessageBoxOptions): Promise<{ response: number }>;
  openDiagnostic(path: string): Promise<void>;
}

function recoveryRepository(options: RecoveryOptions) {
  return new DesktopConfigRepository(options.dataRoot, options.safeStorage, options.platform,
    loadLlmProviderCatalog(options.llmConfigRoot), options.fileIo);
}

function accountsDetail({ settings_summary: settings }: SecretsDiagnostic) {
  if (!settings.readable) return `无法读取受影响的账号清单。\n${settings.error}`;
  return settings.affected_accounts.length
    ? `需要重新授权的账号或设备：\n${settings.affected_accounts.join("\n")}`
    : "当前设置中没有已配置的受管账号。";
}

function resetSelfTestError(storage: SafeStoragePort): string | undefined {
  let encrypted: Buffer | undefined;
  try {
    requireSafeStorage(storage);
    const probe = randomUUID();
    encrypted = storage.encryptString(probe);
    if (storage.decryptString(encrypted) !== probe) throw new Error("safeStorage round-trip decrypted a different value");
  } catch (error) {
    return recoveryErrorMessage(error, encrypted);
  }
}

async function message(options: RecoveryOptions, type: "error" | "info", title: string, body: string, detail: string, button = "确定") {
  await options.showMessageBox({ type, title, message: body, detail, buttons: [button], noLink: true });
}

async function confirmReset(options: RecoveryOptions, accounts: string): Promise<boolean> {
  const { response } = await options.showMessageBox({
    type: "warning", title: "确认重置本地凭据", message: "确认备份并重置无法读取的本地凭据？",
    detail: [
      "将保留：历史聊天、本地数据库、默认工作区文件、个人本地模型 Key（auth.json）、普通设置及已安装的本机 WireGuard 隧道。",
      "将备份并重置：config/secrets.bin 将改名备份为 .bak 文件。设置可读取时，公司设备绑定状态将复位。",
      accounts, "公司托管模型与权限缓存将在连上公司网后自动重新领取。",
    ].join("\n\n"),
    buttons: ["取消", "确认备份并重置"], defaultId: 0, cancelId: 0, noLink: true,
  });
  return response === 1;
}

async function confirmAndReset(options: RecoveryOptions, path: string, diagnostic: SecretsDiagnostic): Promise<boolean> {
  const accounts = accountsDetail(diagnostic);
  if (!await confirmReset(options, accounts)) return false;
  const selfTestError = resetSelfTestError(options.safeStorage);
  if (selfTestError !== undefined) {
    diagnostic.reset_self_test_error = selfTestError;
    logger.error("desktop_secrets_reset_blocked_by_self_test", { error: selfTestError });
    persistSecretsDiagnostic(path, diagnostic);
    await message(options, "error", "无法重置本地凭据", "当前系统加密环境不可用，已阻止重置",
      selfTestError + "\n\n未修改 Local State，也未删除或覆盖现有凭据。请先查看诊断，或退出后检查当前 Windows 账号与系统加密服务。");
    return false;
  }

  let result;
  try {
    result = recoveryRepository(options).backupAndResetCloudBinding(() => {
      const current = probeDesktopSecrets(options.dataRoot, options.safeStorage);
      if (!current.ok && current.stage === "safe_storage_unavailable") throw current.error;
      return !current.ok;
    });
  } catch (error) {
    const detail = recoveryErrorMessage(error);
    logger.error("desktop_secrets_reset_failed", { error: detail });
    await message(options, "error", "无法重置本地凭据", "本地凭据重置失败", detail);
    return false;
  }
  // Another writer or a restored key may have made the credentials readable while the dialog was open.
  if (!result) {
    logger.info("desktop_secrets_preflight_recovered_on_retry");
    return true;
  }
  const { backupPath, cloudStateReset, settingsError } = result;
  const binding = cloudStateReset ? "公司设备绑定状态已复位。" : settingsError
    ? `设置无法读取，已保留原文件。\n${recoveryErrorMessage(settingsError)}` : "未找到 settings.json，已跳过公司设备绑定复位。";
  logger.info("desktop_secrets_reset_completed", { backup_path: backupPath, cloud_state_reset: cloudStateReset,
    ...(settingsError !== undefined && { settings_error: recoveryErrorMessage(settingsError) }) });
  await message(options, "info", "本地凭据已重置", "旧凭据已备份", [backupPath, binding, accounts].join("\n\n"), "继续启动");
  return true;
}

async function reportProbeFailure(options: RecoveryOptions, failure: SecretsProbeFailure, path: string) {
  const diagnostic = await collectSecretsRecoveryDiagnostic(options, failure);
  persistSecretsDiagnostic(path, diagnostic);
  logger.error("desktop_secrets_preflight_failed", { diagnostic });
  return diagnostic;
}

async function finishInterruptedReset(options: RecoveryOptions) {
  const repository = recoveryRepository(options);
  let result;
  try {
    result = repository.recoverInterruptedReset();
  } catch (error) {
    if (!(error instanceof DesktopSettingsLockedError)) throw error;
    // The interrupted process can leave a fresh settings.lock alongside the marker.
    await delay(error.retryAfterMs);
    result = repository.recoverInterruptedReset();
  }
  if (result?.completed) {
    logger.info("desktop_secrets_interrupted_reset_completed", {
      cloud_state_reset: result.cloudStateReset,
      ...(result.settingsError !== undefined && { settings_error: recoveryErrorMessage(result.settingsError) }),
    });
  }
}

export async function ensureStartupSecretsReady(options: RecoveryOptions): Promise<{ action: "continue" | "exit" }> {
  const pendingPath = join(options.dataRoot, "config", PENDING_SECRETS_RESET_FILE);
  if (existsSync(pendingPath)) await finishInterruptedReset(options);
  const initial = probeDesktopSecrets(options.dataRoot, options.safeStorage);
  if (initial.ok) return { action: "continue" };
  const path = join(options.dataRoot, "logs", "secrets-recovery-diagnostic.json");
  let diagnostic = await reportProbeFailure(options, initial, path);
  recoveryDialog: for (;;) {
    const { response } = await options.showMessageBox({
      type: "error", title: "无法读取本地凭据", message: "无法读取这台电脑上保存的 LXE Agent 凭据",
      detail: [
        "系统无法读取原有凭据。可以重试、查看诊断，或备份旧凭据后重新授权。",
        `${diagnostic.error_stage}：${diagnostic.error_message}`, `诊断文件：${path}`, accountsDetail(diagnostic),
        "历史聊天、本地数据库和工作区文件均会保留。",
      ].join("\n\n"),
      buttons: ["重试", "查看诊断", "重置本地凭据", "退出"], defaultId: 0, cancelId: 3, noLink: true,
    });
    switch (response) {
      case 0: {
        const retry = probeDesktopSecrets(options.dataRoot, options.safeStorage);
        if (retry.ok) {
          logger.info("desktop_secrets_preflight_recovered_on_retry");
          break recoveryDialog;
        }
        diagnostic = await reportProbeFailure(options, retry, path);
        break;
      }
      case 1:
        try { await options.openDiagnostic(path); } catch (error) {
          await message(options, "error", "无法打开诊断", "打开诊断文件失败", recoveryErrorMessage(error));
        }
        break;
      case 2:
        if (await confirmAndReset(options, path, diagnostic)) break recoveryDialog;
        break;
      default:
        logger.info("desktop_secrets_preflight_exited_by_user");
        return { action: "exit" };
    }
  }
  // A retry can find missing credentials after a previous reset failed to roll back.
  if (existsSync(pendingPath)) await finishInterruptedReset(options);
  return { action: "continue" };
}
