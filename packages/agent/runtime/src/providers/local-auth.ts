import { readFileSync } from "node:fs";

const readObject = (path: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`JSON object required: ${path}`);
  }
  return value as Record<string, unknown>;
};

export function readLocalApiKey(path: string, provider: string): string {
  try {
    const credential = readObject(path)[provider];
    if (credential && typeof credential === "object" && "type" in credential
      && credential.type === "api_key" && "key" in credential) return String(credential.key ?? "").trim();
    return "";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}
