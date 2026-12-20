import { BAILIAN_CREDENTIAL_METHOD, VIDEO_CREDENTIAL_PIPE, VIDEO_CREDENTIAL_TOKEN } from "@lxe/desktop-protocol";
import { pipeRecord, requestDesktopPipe } from "@lxe/desktop-protocol/local-pipe";

export async function videoCredentials(signal: AbortSignal, resume?: string | null) {
  const path = process.env[VIDEO_CREDENTIAL_PIPE];
  const token = process.env[VIDEO_CREDENTIAL_TOKEN];
  if (!path && !token) return { apiKey: process.env.DASHSCOPE_API_KEY ?? "", workspaceId: process.env.DASHSCOPE_WORKSPACE_ID ?? "" };
  if (!path || !token) throw new Error("Incomplete video credential pipe configuration.");
  const result = pipeRecord(await requestDesktopPipe(path, token, BAILIAN_CREDENTIAL_METHOD, { resume }, signal));
  if (typeof result.apiKey !== "string" || typeof result.workspaceId !== "string") throw new Error("Invalid Bailian credential response.");
  return { apiKey: result.apiKey, workspaceId: result.workspaceId,
    ...(typeof result.binding === "string" ? { binding: result.binding } : {}) };
}
