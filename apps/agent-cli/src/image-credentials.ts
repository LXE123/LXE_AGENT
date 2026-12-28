import { IMAGE_CREDENTIAL_METHOD, IMAGE_CREDENTIAL_PIPE, IMAGE_CREDENTIAL_TOKEN } from "@lxe/desktop-protocol";
import { pipeRecord, requestDesktopPipe } from "@lxe/desktop-protocol/local-pipe";

export function desktopImageResolver() {
  const path = process.env[IMAGE_CREDENTIAL_PIPE];
  const token = process.env[IMAGE_CREDENTIAL_TOKEN];
  if (!path && !token) return undefined; // Standalone CLI keeps its personal auth store.
  if (!path || !token) throw new Error("Incomplete image credential pipe configuration.");
  return async (provider: string, model: string, signal: AbortSignal) => {
    const value = pipeRecord(await requestDesktopPipe(path, token, IMAGE_CREDENTIAL_METHOD, { provider, model }, signal));
    if (typeof value.apiKey !== "string" || !value.apiKey) throw new Error("Invalid image credential response.");
    if (value.source !== "local" && value.source !== "cloud") throw new Error("Invalid image credential source");
    return { apiKey: value.apiKey, credential_source: value.source === "cloud" ? "company" : "personal" } as const;
  };
}
